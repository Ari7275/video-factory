import type { TranscriptCorrection, TranscriptData, TranscriptSegment, TranscriptWord } from '@vf/contracts';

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
export function applyTranscriptCorrections(
  raw: TranscriptData,
  patches: TranscriptCorrection[],
  highlightWords: number[] = [],
  opts: { fromScript?: boolean } = {},
): AppliedCorrections {
  const source = cloneWords(raw.words);
  const usable = usableCorrections(source.length, patches);
  const byStart = new Map(usable.map((p) => [p.startWord, p]));
  const words: TranscriptWord[] = [];
  const indexMap = new Map<number, number>();
  const uncertainWords: number[] = [];
  let applied = 0;

  for (let i = 0; i < source.length; ) {
    const patch = byStart.get(i);
    if (!patch) {
      indexMap.set(source[i].i, words.length);
      words.push({ ...source[i], i: words.length });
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
    },
    highlightWords: highlight,
    applied,
    uncertainWords,
  };
}
