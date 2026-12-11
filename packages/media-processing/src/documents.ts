import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Readable } from 'node:stream';
import { SaxesParser, type SaxesTagPlain } from 'saxes';

const nodeRequire = createRequire(__filename);

interface ZipEntry {
  fileName: string;
}

interface ZipFile {
  readEntry(): void;
  close(): void;
  on(event: 'entry', listener: (entry: ZipEntry) => void): void;
  on(event: 'end', listener: () => void): void;
  on(event: 'error', listener: (error: Error) => void): void;
  openReadStream(entry: ZipEntry, callback: (error: Error | null, stream: Readable | undefined) => void): void;
}

const yauzl = nodeRequire('yauzl') as {
  openPromise(file: string, options: { lazyEntries: boolean; autoClose: boolean }): Promise<ZipFile>;
};

export interface ExtractedSection {
  page: number | null;
  heading: string | null;
  text: string;
}

export interface DocumentExtract {
  kind: 'pdf' | 'text' | 'markdown' | 'docx' | 'pptx';
  textExtractable: boolean;
  warnings: string[];
  sections: ExtractedSection[];
}

const MAX_PLAIN_BYTES = 2_000_000;
const MAX_PDF_BYTES = 80_000_000;
const MAX_ENTRY_BYTES = 8_000_000;
const MAX_ZIP_BYTES = 20_000_000;
const MAX_PAGES = 80;
const MAX_SECTION_CHARS = 20_000;

/** Reads text out of a PDF, Office file, or plain text. Scanned pages are reported, not invented. */
export async function extractDocument(file: string): Promise<DocumentExtract> {
  const ext = path.extname(file).toLowerCase();
  if (ext === '.pdf') return extractPdf(file);
  if (ext === '.docx') return extractOffice(file, 'docx');
  if (ext === '.pptx') return extractOffice(file, 'pptx');
  if (ext === '.md' || ext === '.markdown') return extractPlain(file, 'markdown');
  if (ext === '.txt') return extractPlain(file, 'text');
  throw new Error(`"${ext || 'this file'}" is not a supported document.`);
}

async function extractPlain(file: string, kind: 'text' | 'markdown'): Promise<DocumentExtract> {
  const raw = await readFile(file);
  if (raw.byteLength > MAX_PLAIN_BYTES) throw new Error('The text file is too large to read.');
  const text = raw.toString('utf8').replace(/^\uFEFF/, '');
  const sections = kind === 'markdown' ? markdownSections(text) : paragraphSections(text);
  return finish(kind, sections, []);
}

interface PdfTextItem {
  str: string;
  x: number;
  y: number;
  width: number;
  fontSize: number;
  dir: string;
  hasEOL: boolean;
}

/** Joins positioned PDF runs, putting a space back where the glyphs were not touching. */
export function joinPdfTextItems(items: PdfTextItem[]): string {
  const lines: string[] = [];
  let line = '';
  let prev: PdfTextItem | null = null;
  const push = () => {
    const trimmed = line.replace(/[ \t]+/g, ' ').trim();
    if (trimmed) lines.push(trimmed);
    line = '';
    prev = null;
  };
  for (const item of items) {
    if (!item.str) continue;
    if (prev) {
      const size = Math.max(prev.fontSize, item.fontSize, 1);
      if (prev.hasEOL || Math.abs(item.y - prev.y) > size * 0.6) push();
      else if (pdfGapNeedsSpace(prev, item, size)) line += ' ';
    }
    line += item.str;
    prev = item;
  }
  push();
  return lines.join('\n');
}

function pdfGapNeedsSpace(prev: PdfTextItem, item: PdfTextItem, size: number): boolean {
  if (/\s$/.test(prev.str) || /^\s/.test(item.str)) return false;
  const rtl = item.dir === 'rtl' || prev.dir === 'rtl';
  const gap = rtl ? prev.x - (item.x + item.width) : item.x - (prev.x + prev.width);
  return gap > size * 0.12;
}

async function extractPdf(file: string): Promise<DocumentExtract> {
  const raw = await readFile(file);
  if (raw.byteLength > MAX_PDF_BYTES) throw new Error('The PDF is too large to read.');
  const { extractTextItems } = await import('unpdf');
  const result = await extractTextItems(new Uint8Array(raw));
  const warnings: string[] = [];
  const pages = result.items.slice(0, MAX_PAGES);
  if (result.totalPages > MAX_PAGES) warnings.push(`Only the first ${MAX_PAGES} of ${result.totalPages} pages were read.`);
  const sections: ExtractedSection[] = [];
  let empty = 0;
  pages.forEach((items, index) => {
    const page = joinPdfTextItems(items);
    const cleaned = page.replace(/\s+/g, ' ').trim();
    if (!cleaned) {
      empty += 1;
      return;
    }
    const lines = page
      .split(/\n+/)
      .map((line) => line.replace(/\s+/g, ' ').trim())
      .filter(Boolean);
    const first = lines[0] ?? cleaned;
    const heading = first.length <= 80 && lines.length > 1 ? first : null;
    const body = heading ? lines.slice(1).join('\n') : lines.join('\n');
    sections.push({ page: index + 1, heading, text: (body || first).slice(0, MAX_SECTION_CHARS) });
  });
  if (!sections.length) {
    warnings.push('No text could be extracted. This PDF may be scanned. OCR was not run, so nothing was invented from the pages.');
  } else if (empty > 0) {
    warnings.push(`${empty} page${empty === 1 ? '' : 's'} had no extractable text.`);
  }
  return finish('pdf', sections, warnings);
}

async function extractOffice(file: string, kind: 'docx' | 'pptx'): Promise<DocumentExtract> {
  const accept =
    kind === 'docx'
      ? (name: string) => name === 'word/document.xml'
      : (name: string) => /^ppt\/slides\/slide\d+\.xml$/i.test(name);
  const entries = await readZipEntries(file, accept);
  if (kind === 'pptx') entries.sort((a, b) => slideNumber(a.name) - slideNumber(b.name));
  if (!entries.length) throw new Error(kind === 'docx' ? 'The document has no readable text.' : 'The presentation has no readable slides.');
  const sections: ExtractedSection[] = [];
  if (kind === 'docx') {
    const paragraphs = xmlParagraphs(entries[0]!.text, 'p', 't');
    let heading: string | null = null;
    let body: string[] = [];
    const flush = () => {
      const text = body.join('\n').trim();
      if (heading || text) sections.push({ page: null, heading, text: (text || heading || '').slice(0, MAX_SECTION_CHARS) });
      heading = null;
      body = [];
    };
    for (const paragraph of paragraphs) {
      if (paragraph.heading) {
        if (heading || body.length) flush();
        heading = paragraph.text.slice(0, 500);
      } else body.push(paragraph.text);
    }
    if (heading || body.length) flush();
  } else {
    entries.forEach((entry, index) => {
      const paragraphs = xmlParagraphs(entry.text, 'p', 't').map((p) => p.text);
      const text = paragraphs.join('\n').trim();
      if (!text) return;
      const heading = paragraphs[0] && paragraphs[0].length <= 80 && paragraphs.length > 1 ? paragraphs[0] : null;
      sections.push({
        page: index + 1,
        heading,
        text: (heading ? paragraphs.slice(1).join('\n') : text).slice(0, MAX_SECTION_CHARS) || text.slice(0, MAX_SECTION_CHARS),
      });
    });
  }
  return finish(kind, sections.filter((s) => s.text.trim()), []);
}

function finish(kind: DocumentExtract['kind'], sections: ExtractedSection[], warnings: string[]): DocumentExtract {
  const usable = sections.filter((s) => s.text.trim());
  return { kind, textExtractable: usable.length > 0, warnings, sections: usable };
}

function paragraphSections(text: string): ExtractedSection[] {
  return text
    .split(/\n\s*\n/)
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => ({ page: null, heading: null, text: part.slice(0, MAX_SECTION_CHARS) }));
}

function markdownSections(text: string): ExtractedSection[] {
  const sections: ExtractedSection[] = [];
  let heading: string | null = null;
  let body: string[] = [];
  const flush = () => {
    const joined = body.join('\n').trim();
    if (heading || joined) sections.push({ page: null, heading, text: (joined || heading || '').slice(0, MAX_SECTION_CHARS) });
    body = [];
  };
  for (const line of text.split('\n')) {
    const match = /^(#{1,3})\s+(.+)$/.exec(line.trim());
    if (match) {
      if (heading || body.length) flush();
      heading = match[2]!.trim().slice(0, 500);
    } else body.push(line);
  }
  if (heading || body.length) flush();
  return sections.filter((s) => s.text.trim());
}

interface XmlParagraph {
  text: string;
  heading: boolean;
}

function xmlParagraphs(xml: string, breakLocal: string, textLocal: string): XmlParagraph[] {
  const parser = new SaxesParser({ xmlns: false });
  const body = xml.replace(/^\uFEFF/, '').replace(/^\s*<\?xml[^?]*\?>/, '');
  const paragraphs: XmlParagraph[] = [];
  let buf = '';
  let capture = false;
  let heading = false;
  const local = (name: string) => (name.includes(':') ? name.slice(name.lastIndexOf(':') + 1) : name);
  parser.on('opentag', (tag: SaxesTagPlain) => {
    const name = local(tag.name);
    if (name === textLocal) capture = true;
    if (name === 'pStyle') {
      const style = String(tag.attributes['w:val'] ?? tag.attributes.val ?? '');
      if (/heading/i.test(style)) heading = true;
    }
  });
  parser.on('text', (value: string) => {
    if (capture) buf += value;
  });
  parser.on('closetag', (tag: SaxesTagPlain) => {
    const name = local(tag.name);
    if (name === textLocal) capture = false;
    if (name === breakLocal) {
      const text = buf.replace(/\s+/g, ' ').trim();
      if (text) paragraphs.push({ text, heading });
      buf = '';
      heading = false;
    }
  });
  parser.write(body);
  parser.close();
  return paragraphs;
}

function slideNumber(name: string): number {
  const match = /slide(\d+)\.xml$/i.exec(name);
  return match ? Number(match[1]) : 0;
}

async function readZipEntries(file: string, accept: (name: string) => boolean): Promise<{ name: string; text: string }[]> {
  const zip = await yauzl.openPromise(file, { lazyEntries: true, autoClose: false });
  const out: { name: string; text: string }[] = [];
  let total = 0;
  try {
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const fail = (error: Error) => {
        if (settled) return;
        settled = true;
        reject(error);
      };
      const done = () => {
        if (settled) return;
        settled = true;
        resolve();
      };
      zip.on('error', fail);
      zip.on('end', done);
      zip.on('entry', (entry) => {
        const name = entry.fileName.replace(/\\/g, '/');
        if (name.endsWith('/') || name.split('/').includes('..') || name.startsWith('/') || !accept(name)) {
          zip.readEntry();
          return;
        }
        zip.openReadStream(entry, (error, stream) => {
          if (error || !stream) {
            fail(error ?? new Error('Could not read the document.'));
            return;
          }
          const chunks: Buffer[] = [];
          let size = 0;
          stream.on('data', (chunk: Buffer) => {
            size += chunk.length;
            if (size > MAX_ENTRY_BYTES || total + size > MAX_ZIP_BYTES) {
              stream.destroy();
              fail(new Error('This document is too large to read.'));
            } else chunks.push(chunk);
          });
          stream.on('error', fail);
          stream.on('end', () => {
            if (settled) return;
            total += size;
            out.push({ name, text: Buffer.concat(chunks).toString('utf8') });
            if (out.length > 100) fail(new Error('This document has too many parts.'));
            else zip.readEntry();
          });
        });
      });
      zip.readEntry();
    });
  } finally {
    zip.close();
  }
  return out;
}
