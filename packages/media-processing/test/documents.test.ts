import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { crc32 } from 'node:zlib';
import { afterAll, describe, expect, it } from 'vitest';
import { extractDocument, joinPdfTextItems } from '../src/documents';

const root = await mkdtemp(path.join(tmpdir(), 'vf-docs-'));
afterAll(() => rm(root, { recursive: true, force: true }));

describe('extractDocument', () => {
  it('keeps Hebrew text from a plain file', async () => {
    const file = path.join(root, 'notes.txt');
    await writeFile(file, 'הלב מזרים דם.\n\nזהו הסבר לימודי, לא עצה רפואית.', 'utf8');
    const doc = await extractDocument(file);
    expect(doc.textExtractable).toBe(true);
    expect(doc.sections.map((section) => section.text).join('\n')).toContain('הלב מזרים דם');
    expect(doc.sections.map((section) => section.text).join('\n')).toContain('לא עצה רפואית');
  });

  it('splits markdown on headings', async () => {
    const file = path.join(root, 'notes.md');
    await writeFile(file, '# Circulation\n\nBlood leaves the heart.\n\n## Vessels\n\nArteries carry blood away.', 'utf8');
    const doc = await extractDocument(file);
    expect(doc.sections.map((section) => section.heading)).toEqual(['Circulation', 'Vessels']);
    expect(doc.sections[1]?.text).toContain('Arteries');
  });

  it('reads a one-page PDF', async () => {
    const file = path.join(root, 'page.pdf');
    await writeFile(file, minimalPdf('Blood circulation'));
    const doc = await extractDocument(file);
    expect(doc.kind).toBe('pdf');
    expect(doc.textExtractable).toBe(true);
    expect(doc.sections.some((section) => section.text.includes('Blood circulation'))).toBe(true);
  });

  it('reports a PDF with no text instead of inventing any', async () => {
    const file = path.join(root, 'blank.pdf');
    await writeFile(file, minimalPdf(''));
    const doc = await extractDocument(file);
    expect(doc.textExtractable).toBe(false);
    expect(doc.warnings.some((warning) => /OCR was not run/i.test(warning))).toBe(true);
  });

  it('restores spaces between separated PDF text runs', () => {
    const text = joinPdfTextItems([
      { str: 'הלב', x: 220, y: 400, width: 28, fontSize: 14, dir: 'rtl', hasEOL: false },
      { str: 'מזרים', x: 150, y: 402, width: 48, fontSize: 14, dir: 'rtl', hasEOL: true },
      { str: 'Blood', x: 72, y: 300, width: 40, fontSize: 14, dir: 'ltr', hasEOL: false },
      { str: 'flow', x: 118, y: 300, width: 28, fontSize: 14, dir: 'ltr', hasEOL: false },
    ]);
    expect(text).toContain('הלב מזרים');
    expect(text).toContain('Blood flow');
  });

  it('reads a docx paragraph', async () => {
    const file = path.join(root, 'note.docx');
    const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Muscle contraction</w:t></w:r></w:p></w:body></w:document>`;
    await writeFile(file, zip([{ name: 'word/document.xml', data: Buffer.from(xml) }]));
    const doc = await extractDocument(file);
    expect(doc.sections[0]?.text).toBe('Muscle contraction');
  });
});

function minimalPdf(text: string): Buffer {
  const safe = text.replace(/[()\\]/g, '');
  const content = safe ? `BT /F1 24 Tf 72 700 Td (${safe}) Tj ET` : 'BT ET';
  const objects = [
    '1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n',
    '2 0 obj<</Type/Pages/Count 1/Kids[3 0 R]>>endobj\n',
    '3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj\n',
    `4 0 obj<</Length ${Buffer.byteLength(content)}>>stream\n${content}\nendstream\nendobj\n`,
    '5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\n',
  ];
  let body = '%PDF-1.4\n';
  const offsets = [0];
  for (const object of objects) {
    offsets.push(body.length);
    body += object;
  }
  const xrefAt = body.length;
  let xref = 'xref\n0 6\n0000000000 65535 f \n';
  for (let index = 1; index <= 5; index++) xref += `${String(offsets[index]).padStart(10, '0')} 00000 n \n`;
  return Buffer.from(`${body}${xref}trailer<</Size 6/Root 1 0 R>>\nstartxref\n${xrefAt}\n%%EOF\n`, 'latin1');
}

function zip(files: { name: string; data: Buffer }[]): Buffer {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const file of files) {
    const name = Buffer.from(file.name);
    const crc = crc32(file.data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(file.data.length, 18);
    local.writeUInt32LE(file.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    parts.push(local, name, file.data);
    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0);
    cen.writeUInt16LE(20, 4);
    cen.writeUInt16LE(20, 6);
    cen.writeUInt32LE(crc, 16);
    cen.writeUInt32LE(file.data.length, 20);
    cen.writeUInt32LE(file.data.length, 24);
    cen.writeUInt16LE(name.length, 28);
    cen.writeUInt32LE(offset, 42);
    central.push(cen, name);
    offset += local.length + name.length + file.data.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, directory, end]);
}
