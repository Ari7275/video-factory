import type { CorrectionRecord, TranscriptCorrection, TranscriptData, TranscriptSegment, TranscriptWord } from '@vf/contracts';

const SENTENCE_END = /[.!?…]["'”״)]*$/u;

function buildSegments(words: TranscriptWord[]): TranscriptSegment[] {
  const segments: TranscriptSegment[] = [];
  let startIdx = 0;
  for (let k = 0; k < words.length; k++) {
    const w = words[k];
    const next = words[k + 1];
    const gap = next ? next.start - w.end : Infinity;
    if (!next || SENTENCE_END.test(w.text) || gap > 0.8 || k - startIdx + 1 >= 16) {
      const slice = words.slice(startIdx, k + 1);
      segments.push({
        startWord: slice[0].i,
        endWord: w.i,
        start: slice[0].start,
        end: w.end,
        text: slice.map((x) => x.text).join(' '),
      });
      startIdx = k + 1;
    }
  }
  return segments;
}

export interface AppliedCorrections {
  transcript: TranscriptData;
  /** Highlight indices remapped onto the corrected word list. */
  highlightWords: number[];
  applied: number;
  uncertainWords: number[];
  records: CorrectionRecord[];
}

export interface CorrectionPolicy {
  fromScript?: boolean;
  /** Uncertain patches stay pending unless this is set. Default is to leave them unapplied. */
  applyUncertain?: boolean;
  source?: CorrectionRecord['source'];
}

function normalizeToken(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/[\u0591-\u05C7]/g, '')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '');
}

function similarity(a: string, b: string): number {
  const na = normalizeToken(a);
  const nb = normalizeToken(b);
  if (!na && !nb) return 1;
  const len = Math.max(na.length, nb.length);
  if (!len) return 0;
  const rows = Array.from({ length: na.length + 1 }, (_, i) => i);
  for (let j = 1; j <= nb.length; j++) {
    let prev = rows[0];
    rows[0] = j;
    for (let i = 1; i <= na.length; i++) {
      const cur = rows[i];
      rows[i] = Math.min(rows[i] + 1, rows[i - 1] + 1, prev + (na[i - 1] === nb[j - 1] ? 0 : 1));
      prev = cur;
    }
  }
  return 1 - rows[na.length] / len;
}

function spanText(words: TranscriptWord[]): string {
  return words.map((w) => w.text).join(' ');
}

function cloneWords(words: TranscriptWord[]): TranscriptWord[] {
  return words.map((w) => ({ ...w }));
}

function spansOverlap(a0: number, a1: number, b0: number, b1: number): boolean {
  return a0 <= b1 && b0 <= a1;
}

/** Later patches win when two spans overlap. Used so a model correction overrides a script guess. */
export function mergeCorrections(base: TranscriptCorrection[], override: TranscriptCorrection[]): TranscriptCorrection[] {
  const kept = base.filter((b) => !override.some((o) => spansOverlap(b.startWord, b.endWord, o.startWord, o.endWord)));
  return [...kept, ...override];
}

/** Drops patches that are empty, out of range, overlapping, or that would erase speech. */
export function usableCorrections(words: number, patches: TranscriptCorrection[]): TranscriptCorrection[] {
  const sorted = [...patches].sort((a, b) => a.startWord - b.startWord || a.endWord - b.endWord);
  const kept: TranscriptCorrection[] = [];
  let cursor = -1;
  for (const patch of sorted) {
    const start = patch.startWord;
    const end = patch.endWord;
    const text = patch.text.map((t) => t.trim()).filter(Boolean);
    if (!text.length || end < start || start < 0 || end >= words) continue;
    if (start <= cursor) continue;
    if (kept.some((k) => spansOverlap(k.startWord, k.endWord, start, end))) continue;
    kept.push({ ...patch, text });
    cursor = end;
  }
  return kept;
}

function splitSpan(start: number, end: number, parts: string[]): { text: string; start: number; end: number }[] {
  const weights = parts.map((t) => Math.max(1, t.length));
  const total = weights.reduce((a, b) => a + b, 0);
  const span = Math.max(0.08 * parts.length, end - start);
  let t = start;
  return parts.map((text, i) => {
    const dur = i === parts.length - 1 ? start + span - t : (span * weights[i]) / total;
    const piece = { text, start: round(t), end: round(t + Math.max(0.05, dur)) };
    t += Math.max(0.05, dur);
    return piece;
  });
}

const round = (n: number) => Math.round(n * 1000) / 1000;

/**
 * Applies correction patches to a copy of the raw transcript.
 * Timestamps of untouched words stay as recognized. A merged span keeps the first start and last end.
 * A split divides that span by character length. The raw array is not modified.
 */
function decision(patch: TranscriptCorrection, source: TranscriptWord[], opts: CorrectionPolicy): { status: CorrectionRecord['status']; detail: string } {
  const text = patch.text.map((t) => t.trim()).filter(Boolean);
  if (!text.length) return { status: 'rejected', detail: 'Empty replacement' };
  if (patch.endWord < patch.startWord || patch.startWord < 0 || patch.endWord >= source.length) {
    return { status: 'rejected', detail: 'Word indices are outside the raw transcript' };
  }
  const span = source.slice(patch.startWord, patch.endWord + 1);
  const original = spanText(span);
  if (patch.expected?.trim() && normalizeToken(patch.expected) !== normalizeToken(original)) {
    return { status: 'rejected', detail: `Expected "${patch.expected.trim()}" but the raw words are "${original}"` };
  }
  const oneForOne = text.length === 1 && patch.endWord === patch.startWord;
  if (oneForOne && patch.confidence === 'high' && similarity(span[0].text, text[0]) < 0.45) {
    return { status: 'rejected', detail: `Replacement "${text[0]}" does not resemble the spoken word "${span[0].text}"` };
  }
  if (patch.confidence === 'uncertain' && !opts.applyUncertain) {
    return { status: 'pending', detail: 'Uncertain correction left unapplied' };
  }
  return { status: 'applied', detail: 'Applied to the raw transcript' };
}

export function applyTranscriptCorrections(
  raw: TranscriptData,
  patches: TranscriptCorrection[],
  highlightWords: number[] = [],
  opts: CorrectionPolicy = {},
): AppliedCorrections {
  const source = cloneWords(raw.words);
  const sorted = [...patches].sort((a, b) => a.startWord - b.startWord || a.endWord - b.endWord);
  const records: CorrectionRecord[] = [];
  const accepted: TranscriptCorrection[] = [];
  let cursor = -1;
  sorted.forEach((patch, index) => {
    const text = patch.text.map((t) => t.trim()).filter(Boolean);
    const span = patch.startWord >= 0 && patch.endWord < source.length && patch.endWord >= patch.startWord ? source.slice(patch.startWord, patch.endWord + 1) : [];
    const base: Omit<CorrectionRecord, 'status' | 'detail' | 'displayWord'> = {
      id: `${patch.source ?? opts.source ?? 'model'}-${patch.startWord}-${patch.endWord}-${index}`,
      startWord: patch.startWord,
      endWord: patch.endWord,
      expected: patch.expected ?? (span.length ? spanText(span) : null),
      replacement: text,
      confidence: patch.confidence,
      reason: patch.reason,
      source: patch.source ?? opts.source ?? 'model',
      startSec: span[0]?.start ?? null,
      endSec: span[span.length - 1]?.end ?? null,
    };
    if (text.length && patch.startWord <= cursor && patch.endWord >= 0) {
      records.push({ ...base, displayWord: null, status: 'rejected', detail: 'Overlaps an earlier correction' });
      return;
    }
    const choice = decision(patch, source, opts);
    if (choice.status === 'applied') {
      accepted.push({ ...patch, text });
      cursor = patch.endWord;
    }
    records.push({ ...base, displayWord: null, status: choice.status, detail: choice.detail });
  });
  const byStart = new Map(accepted.map((p) => [p.startWord, p]));
  const words: TranscriptWord[] = [];
  const indexMap = new Map<number, number>();
  const uncertainWords: number[] = [];
  let applied = 0;

  for (let i = 0; i < source.length; ) {
    const patch = byStart.get(i);
    if (!patch) {
      const display = words.length;
      indexMap.set(source[i].i, display);
      for (const record of records) {
        if (record.status !== 'applied' && record.startWord === source[i].i && record.displayWord === null) record.displayWord = display;
      }
      words.push({ ...source[i], i: display });
      i += 1;
      continue;
    }
    const span = source.slice(patch.startWord, patch.endWord + 1);
    const start = span[0].start;
    const end = span[span.length - 1].end;
    const pieces = splitSpan(start, end, patch.text);
    const confs = span.map((w) => w.confidence).filter((c): c is number => c !== null);
    const confidence = confs.length ? confs.reduce((a, b) => a + b, 0) / confs.length : null;
    const uncertain = patch.confidence === 'uncertain';
    const display = words.length;
    for (const record of records) {
      if (record.startWord === patch.startWord && record.endWord === patch.endWord && record.status === 'applied') record.displayWord = display;
    }
    for (let k = 0; k < pieces.length; k++) {
      const word: TranscriptWord = {
        i: words.length,
        text: pieces[k].text,
        start: pieces[k].start,
        end: Math.max(pieces[k].end, pieces[k].start + 0.05),
        confidence,
        ...(uncertain ? { uncertain: true } : {}),
      };
      if (uncertain) uncertainWords.push(word.i);
      if (k === 0) {
        for (const w of span) indexMap.set(w.i, word.i);
      }
      words.push(word);
    }
    applied += 1;
    i = patch.endWord + 1;
  }

  for (let k = 1; k < words.length; k++) {
    if (words[k].start < words[k - 1].start) words[k].start = words[k - 1].start;
    if (words[k].end < words[k].start) words[k].end = round(words[k].start + 0.05);
  }

  const highlight = [...new Set(highlightWords.map((i) => indexMap.get(i)).filter((i): i is number => i !== undefined))].sort((a, b) => a - b);
  return {
    transcript: {
      ...raw,
      words,
      segments: buildSegments(words),
      correctedFromScript: raw.correctedFromScript || (!!opts.fromScript && applied > 0),
      correctionCount: applied,
      corrections: records,
    },
    highlightWords: highlight,
    applied,
    uncertainWords,
    records,
  };
}
