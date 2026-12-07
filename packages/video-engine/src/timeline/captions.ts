import type { CaptionPage, CutSegment, StylePreset, TranscriptData } from '@vf/contracts';
import { mapSourceTime, overlapsCuts } from './cuts';

export interface TimedWord {
  i: number;
  text: string;
  start: number;
  end: number;
  highlight: boolean;
  confidence: number | null;
  /** False when the word's own timestamps overlap or are too short to drive karaoke. */
  reliable: boolean;
}

/** Kept words with their output-time positions. */
export function mapWordsToOutput(transcript: TranscriptData, cuts: CutSegment[], highlight: Set<number>): TimedWord[] {
  const out: TimedWord[] = [];
  for (const w of transcript.words) {
    if (!w.text.trim()) continue;
    if (!overlapsCuts(cuts, w.start, Math.max(w.end, w.start + 0.05))) continue;
    const s = mapSourceTime(cuts, w.start);
    const e = mapSourceTime(cuts, w.end);
    if (s === null || e === null) continue;
    const prev = out[out.length - 1];
    const start = prev ? Math.max(s, prev.start) : s;
    const end = Math.max(e, start + 0.08);
    const collapsed = w.end - w.start < 0.04;
    const overlapped = prev ? w.start < prev.end - 0.05 : false;
    out.push({
      i: w.i,
      text: w.text,
      start,
      end,
      highlight: highlight.has(w.i),
      confidence: w.confidence,
      reliable: !collapsed && !overlapped && (w.confidence === null || w.confidence >= 0.55),
    });
  }
  return out;
}

const STRIP_PUNCT = /[.,;:،؛]+$/u;
const SENTENCE_END = /[.!?…]["'”״)]*$/u;
const CLAUSE_END = /[,;:،؛]$/u;

export function captionText(text: string, uppercase: boolean): string {
  const t = text.replace(STRIP_PUNCT, '');
  return uppercase ? t.toLocaleUpperCase() : t;
}

export function buildCaptionPages(
  words: TimedWord[],
  preset: StylePreset,
  fps: number,
  totalFrames: number,
  density = 1,
): CaptionPage[] {
  const softWords = Math.max(2, Math.round(preset.caption.maxWordsPerPage * density));
  const hardWords = Math.max(softWords + 3, Math.round(softWords * 1.8));
  const softChars = Math.round(preset.caption.maxCharsPerPage * density);
  const hardChars = Math.round(softChars * 1.7);
  const groups: TimedWord[][] = [];
  let cur: TimedWord[] = [];
  let chars = 0;
  const flush = () => {
    if (!cur.length) return;
    groups.push(cur);
    cur = [];
    chars = 0;
  };
  for (const w of words) {
    const len = w.text.length + (cur.length ? 1 : 0);
    if (cur.length) {
      const last = cur[cur.length - 1];
      const gap = w.start - last.end;
      const hard = cur.length >= hardWords || chars + len > hardChars;
      const sentence = SENTENCE_END.test(last.text);
      const pause = gap > 0.45;
      const clause = CLAUSE_END.test(last.text) && (cur.length >= softWords || chars >= softChars);
      if (hard || sentence || pause || clause) flush();
    }
    cur.push(w);
    chars += w.text.length + (cur.length > 1 ? 1 : 0);
    if (SENTENCE_END.test(w.text)) flush();
  }
  flush();

  const pages: CaptionPage[] = groups.map((g) => {
    const known = g.map((w) => w.confidence).filter((c): c is number => c !== null);
    const reliable = g.filter((w) => w.reliable).length / g.length >= 0.6;
    const phrase = !reliable || !known.length || known.reduce((a, b) => a + b, 0) / known.length < 0.55;
    const fromFrame = Math.round(g[0].start * fps);
    const toFrame = Math.round(g[g.length - 1].end * fps);
    return {
      fromFrame,
      toFrame,
      tokens: g.map((w) => ({
        text: captionText(w.text, false),
        fromFrame: phrase ? fromFrame : Math.round(w.start * fps),
        toFrame: phrase ? Math.max(toFrame, fromFrame + 1) : Math.max(Math.round(w.end * fps), Math.round(w.start * fps) + 1),
        highlight: phrase ? false : w.highlight,
      })),
    };
  });
  // Close small gaps between pages to avoid flicker, and keep pages strictly ordered.
  for (let k = 0; k < pages.length; k++) {
    const p = pages[k];
    const next = pages[k + 1];
    if (next) {
      if (next.fromFrame <= p.fromFrame) next.fromFrame = p.fromFrame + 1;
      const gap = next.fromFrame - p.toFrame;
      p.toFrame = gap < fps * 0.6 ? next.fromFrame : p.toFrame + Math.round(fps * 0.25);
      p.toFrame = Math.min(p.toFrame, next.fromFrame);
    } else {
      p.toFrame = Math.min(totalFrames, p.toFrame + Math.round(fps * 0.4));
    }
    p.toFrame = Math.max(p.toFrame, p.fromFrame + 1);
    for (const t of p.tokens) t.toFrame = Math.min(t.toFrame, p.toFrame);
  }
  return pages.filter((p) => p.fromFrame < totalFrames);
}

function srtTime(sec: number): string {
  const ms = Math.max(0, Math.round(sec * 1000));
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  const s = Math.floor((ms % 60_000) / 1000);
  const r = ms % 1000;
  const pad = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${pad(h)}:${pad(m)}:${pad(s)},${pad(r, 3)}`;
}

/** SRT with sentence-sized cues (up to ~42 characters per line, two lines). */
export function buildSrt(words: TimedWord[], rtl: boolean): string {
  const cues: TimedWord[][] = [];
  let cur: TimedWord[] = [];
  let chars = 0;
  for (const w of words) {
    const gap = cur.length ? w.start - cur[cur.length - 1].end : 0;
    if (cur.length && (chars + w.text.length + 1 > 84 || gap > 0.9)) {
      cues.push(cur);
      cur = [];
      chars = 0;
    }
    cur.push(w);
    chars += w.text.length + 1;
    if (SENTENCE_END.test(w.text) && chars > 20) {
      cues.push(cur);
      cur = [];
      chars = 0;
    }
  }
  if (cur.length) cues.push(cur);
  const rle = rtl ? '\u202B' : '';
  const pdf = rtl ? '\u202C' : '';
  return (
    cues
      .map((c, k) => {
        const text = c.map((w) => w.text).join(' ');
        const lines = text.length > 42 ? splitInTwo(text) : [text];
        return `${k + 1}\n${srtTime(c[0].start)} --> ${srtTime(c[c.length - 1].end)}\n${lines.map((l) => `${rle}${l}${pdf}`).join('\n')}\n`;
      })
      .join('\n') + '\n'
  );
}

function splitInTwo(text: string): string[] {
  const mid = Math.floor(text.length / 2);
  let best = -1;
  for (let d = 0; d < mid; d++) {
    if (text[mid + d] === ' ') {
      best = mid + d;
      break;
    }
    if (text[mid - d] === ' ') {
      best = mid - d;
      break;
    }
  }
  return best > 0 ? [text.slice(0, best), text.slice(best + 1)] : [text];
}
