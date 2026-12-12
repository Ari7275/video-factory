import { paginateCaptions, type CaptionPage, type CutSegment, type FrameSpec, type StylePreset, type TranscriptData } from '@vf/contracts';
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

/** @deprecated use captionTokenText from contracts; kept for older callers. */
export function captionText(text: string, uppercase: boolean): string {
  const t = text.replace(STRIP_PUNCT, '');
  return uppercase ? t.toLocaleUpperCase() : t;
}

/**
 * Footage caption pages. Delegates to the authoritative contracts pager, which breaks at sentences,
 * pauses and the preset's page size, and measures every page with the real caption font so it never
 * needs more than two lines on the output frame. `frame` defaults to 1080x1920 for older callers.
 */
export function buildCaptionPages(
  words: TimedWord[],
  preset: StylePreset,
  fps: number,
  totalFrames: number,
  density = 1,
  frame: FrameSpec = { width: 1080, height: 1920 },
  plate = false,
): CaptionPage[] {
  // Words without a recognizer score show as phrases, as before Phase 7.
  return paginateCaptions(words, frame, preset, plate, { fps, totalFrames, density, unknownConfidence: 'phrase' });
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
