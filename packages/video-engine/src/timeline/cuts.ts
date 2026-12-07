import type { CutSegment, SilenceInterval, StylePreset, TranscriptData } from '@vf/contracts';

export interface CutOptions {
  fps: number;
  preset: Pick<StylePreset, 'maxPauseSec' | 'wordPaddingSec'>;
  /** Tighten silences longer than preset.maxPauseSec inside kept ranges. */
  removeSilence: boolean;
  minSegmentSec?: number;
}

interface Range {
  start: number;
  end: number;
}

const snapDown = (t: number, fps: number) => Math.floor(t * fps + 1e-6) / fps;
const snapUp = (t: number, fps: number) => Math.ceil(t * fps - 1e-6) / fps;

function subtract(ranges: Range[], holes: Range[]): Range[] {
  const out: Range[] = [];
  for (const r of ranges) {
    let pieces: Range[] = [r];
    for (const h of holes) {
      if (h.end <= r.start || h.start >= r.end) continue;
      const next: Range[] = [];
      for (const p of pieces) {
        if (h.end <= p.start || h.start >= p.end) {
          next.push(p);
          continue;
        }
        if (h.start > p.start) next.push({ start: p.start, end: h.start });
        if (h.end < p.end) next.push({ start: h.end, end: p.end });
      }
      pieces = next;
    }
    out.push(...pieces);
  }
  return out;
}

/**
 * When speech exists, keeps cut points from slicing through words: boundaries inside a word move
 * to the word edge, and boundaries next to speech get a little padding without reaching removed words.
 */
function snapToSpeech(r: Range, transcript: TranscriptData, pad: number): Range {
  const words = transcript.words;
  if (!words.length) return r;
  let { start, end } = r;
  const inStart = words.find((w) => w.start < start && w.end > start);
  if (inStart) start = inStart.start;
  const inEnd = words.find((w) => w.start < end && w.end > end);
  if (inEnd) end = inEnd.end;
  const prev = [...words].reverse().find((w) => w.end <= start + 1e-6);
  const firstInside = words.find((w) => w.start >= start - 1e-6);
  if (start > 0 && firstInside && firstInside.start - start < pad) start = Math.max(prev ? prev.end + 0.02 : 0, firstInside.start - pad, 0);
  const next = words.find((w) => w.start >= end - 1e-6);
  const lastInside = [...words].reverse().find((w) => w.end <= end + 1e-6);
  if (end < transcript.durationSec && lastInside && end - lastInside.end < pad) end = Math.min(next ? next.start - 0.02 : transcript.durationSec, lastInside.end + pad);
  return end > start ? { start, end } : r;
}

/**
 * Converts kept source ranges into frame-aligned cut segments, optionally snapping to speech
 * and tightening long pauses. A single full-length range yields the original timeline.
 */
export function buildCutList(
  segments: Range[],
  transcript: TranscriptData,
  silences: SilenceInterval[],
  opts: CutOptions,
  durationSec: number,
): CutSegment[] {
  const { fps } = opts;
  const minSeg = opts.minSegmentSec ?? 0.2;
  const ranges = segments.map((s) => {
    const clamped = { start: Math.max(0, s.start), end: Math.min(durationSec, s.end) };
    const whole = clamped.start <= 0.001 && clamped.end >= durationSec - 0.001;
    return whole ? clamped : snapToSpeech(clamped, transcript, opts.preset.wordPaddingSec);
  });

  const maxPause = opts.preset.maxPauseSec;
  const keepHalf = (maxPause * 0.6) / 2;
  const holes: Range[] = opts.removeSilence
    ? silences.filter((s) => s.end - s.start > maxPause).map((s) => ({ start: s.start + keepHalf, end: s.end - keepHalf }))
    : [];

  const pieces = subtract(ranges, holes)
    .map((r) => ({ start: snapDown(r.start, fps), end: Math.min(snapUp(r.end, fps), snapDown(durationSec, fps) || durationSec) }))
    .filter((r) => r.end - r.start >= minSeg)
    .sort((a, b) => a.start - b.start);

  const merged: Range[] = [];
  for (const p of pieces) {
    const last = merged[merged.length - 1];
    if (last && p.start <= last.end + 1 / fps) last.end = Math.max(last.end, p.end);
    else merged.push({ ...p });
  }

  let out = 0;
  return merged.map((p) => {
    const seg: CutSegment = { srcStart: round(p.start), srcEnd: round(p.end), outStart: round(out) };
    out += p.end - p.start;
    return seg;
  });
}

const round = (n: number) => Math.round(n * 10000) / 10000;

export function totalOutputDuration(cuts: CutSegment[]): number {
  const last = cuts[cuts.length - 1];
  return last ? last.outStart + (last.srcEnd - last.srcStart) : 0;
}

/** Maps a source timestamp to output time. Times inside removed gaps snap to the next kept segment. */
export function mapSourceTime(cuts: CutSegment[], t: number): number | null {
  for (const c of cuts) {
    if (t < c.srcStart) return c.outStart;
    if (t <= c.srcEnd) return c.outStart + (t - c.srcStart);
  }
  return cuts.length ? totalOutputDuration(cuts) : null;
}

/** True when the [start,end] source interval overlaps kept media by at least `minOverlap` seconds. */
export function overlapsCuts(cuts: CutSegment[], start: number, end: number, minOverlap = 0.04): boolean {
  let overlap = 0;
  for (const c of cuts) overlap += Math.max(0, Math.min(end, c.srcEnd) - Math.max(start, c.srcStart));
  return overlap >= Math.min(minOverlap, (end - start) * 0.5);
}
