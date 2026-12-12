/**
 * Pure helpers for before/after comparison sheets and motion measurement. Decoding and encoding are done
 * by the caller (ffmpeg, argument arrays); this module only works on raw RGB / gray buffers.
 */

export interface RgbImage {
  width: number;
  height: number;
  /** rgb24, row-major. */
  data: Uint8Array;
}

export function createImage(width: number, height: number, color: [number, number, number] = [16, 18, 24]): RgbImage {
  const data = new Uint8Array(width * height * 3);
  for (let i = 0; i < data.length; i += 3) {
    data[i] = color[0];
    data[i + 1] = color[1];
    data[i + 2] = color[2];
  }
  return { width, height, data };
}

/** Copies `src` into `dst` at (x, y), clipped to `dst`. */
export function blit(dst: RgbImage, src: RgbImage, x: number, y: number): void {
  for (let row = 0; row < src.height; row++) {
    const dy = y + row;
    if (dy < 0 || dy >= dst.height) continue;
    const x0 = Math.max(0, x);
    const x1 = Math.min(dst.width, x + src.width);
    if (x1 <= x0) continue;
    const srcStart = (row * src.width + (x0 - x)) * 3;
    dst.data.set(src.data.subarray(srcStart, srcStart + (x1 - x0) * 3), (dy * dst.width + x0) * 3);
  }
}

export function fillRect(img: RgbImage, x: number, y: number, w: number, h: number, color: [number, number, number]): void {
  for (let row = Math.max(0, y); row < Math.min(img.height, y + h); row++) {
    for (let col = Math.max(0, x); col < Math.min(img.width, x + w); col++) {
      const i = (row * img.width + col) * 3;
      img.data[i] = color[0];
      img.data[i + 1] = color[1];
      img.data[i + 2] = color[2];
    }
  }
}

// 5x7 bitmap font, upper case. Each glyph is 7 rows of 5 bits.
const GLYPHS: Record<string, string> = {
  A: '01110 10001 10001 11111 10001 10001 10001', B: '11110 10001 10001 11110 10001 10001 11110',
  C: '01110 10001 10000 10000 10000 10001 01110', D: '11110 10001 10001 10001 10001 10001 11110',
  E: '11111 10000 10000 11110 10000 10000 11111', F: '11111 10000 10000 11110 10000 10000 10000',
  G: '01110 10001 10000 10111 10001 10001 01111', H: '10001 10001 10001 11111 10001 10001 10001',
  I: '01110 00100 00100 00100 00100 00100 01110', J: '00111 00010 00010 00010 00010 10010 01100',
  K: '10001 10010 10100 11000 10100 10010 10001', L: '10000 10000 10000 10000 10000 10000 11111',
  M: '10001 11011 10101 10101 10001 10001 10001', N: '10001 10001 11001 10101 10011 10001 10001',
  O: '01110 10001 10001 10001 10001 10001 01110', P: '11110 10001 10001 11110 10000 10000 10000',
  Q: '01110 10001 10001 10001 10101 10010 01101', R: '11110 10001 10001 11110 10100 10010 10001',
  S: '01111 10000 10000 01110 00001 00001 11110', T: '11111 00100 00100 00100 00100 00100 00100',
  U: '10001 10001 10001 10001 10001 10001 01110', V: '10001 10001 10001 10001 10001 01010 00100',
  W: '10001 10001 10001 10101 10101 10101 01010', X: '10001 10001 01010 00100 01010 10001 10001',
  Y: '10001 10001 01010 00100 00100 00100 00100', Z: '11111 00001 00010 00100 01000 10000 11111',
  0: '01110 10001 10011 10101 11001 10001 01110', 1: '00100 01100 00100 00100 00100 00100 01110',
  2: '01110 10001 00001 00010 00100 01000 11111', 3: '11111 00010 00100 00010 00001 10001 01110',
  4: '00010 00110 01010 10010 11111 00010 00010', 5: '11111 10000 11110 00001 00001 10001 01110',
  6: '00110 01000 10000 11110 10001 10001 01110', 7: '11111 00001 00010 00100 01000 01000 01000',
  8: '01110 10001 10001 01110 10001 10001 01110', 9: '01110 10001 10001 01111 00001 00010 01100',
  ' ': '00000 00000 00000 00000 00000 00000 00000', '.': '00000 00000 00000 00000 00000 01100 01100',
  ':': '00000 01100 01100 00000 01100 01100 00000', '-': '00000 00000 00000 11111 00000 00000 00000',
  '=': '00000 00000 11111 00000 11111 00000 00000', '/': '00001 00010 00010 00100 01000 01000 10000',
  '(': '00010 00100 01000 01000 01000 00100 00010', ')': '01000 00100 00010 00010 00010 00100 01000',
  '%': '11001 11010 00010 00100 01000 01011 10011', '+': '00000 00100 00100 11111 00100 00100 00000',
  _: '00000 00000 00000 00000 00000 00000 11111', ',': '00000 00000 00000 00000 01100 00100 01000',
  '#': '01010 01010 11111 01010 11111 01010 01010', '>': '01000 00100 00010 00001 00010 00100 01000',
  '|': '00100 00100 00100 00100 00100 00100 00100', '?': '01110 10001 00001 00010 00100 00000 00100',
};

export function textWidth(text: string, scale: number): number {
  return text.length * 6 * scale - scale;
}

/** Draws upper-cased text with the built-in bitmap font (unknown characters become `?`). */
export function drawText(img: RgbImage, text: string, x: number, y: number, scale: number, color: [number, number, number] = [255, 255, 255]): void {
  let cursor = x;
  for (const raw of text.toUpperCase()) {
    const glyph = (GLYPHS[raw] ?? GLYPHS['?']!).split(' ');
    for (let row = 0; row < 7; row++) {
      for (let col = 0; col < 5; col++) {
        if (glyph[row]![col] === '1') fillRect(img, cursor + col * scale, y + row * scale, scale, scale, color);
      }
    }
    cursor += 6 * scale;
  }
}

/** Times for a short motion strip starting at `t`: `count` frames `step` seconds apart, clamped to the video. */
export function stripTimes(t: number, durationSec: number, count = 4, step = 0.25): number[] {
  const last = Math.max(0, durationSec - 0.05);
  return Array.from({ length: count }, (_, i) => Math.min(last, Math.max(0, t + i * step)));
}

export function parseTimestamps(text: string): number[] {
  return text
    .split(/[\s,]+/)
    .filter(Boolean)
    .map(Number)
    .filter((t) => Number.isFinite(t) && t >= 0);
}

export function formatStamp(t: number): string {
  return `T=${t.toFixed(2)}S`;
}

/**
 * Per-second motion energy: the mean absolute difference between consecutive gray frames, averaged
 * over each second, on a 0..255 scale. Values near 0 are static holds.
 */
export class MotionEnergyMeter {
  private previous: Uint8Array | null = null;
  private frame = 0;
  private sums: number[] = [];
  private counts: number[] = [];

  constructor(private readonly fps: number) {}

  push(gray: Uint8Array): void {
    if (this.previous && this.previous.length === gray.length) {
      let total = 0;
      for (let i = 0; i < gray.length; i++) total += Math.abs(gray[i]! - this.previous[i]!);
      const second = Math.floor(this.frame / this.fps);
      this.sums[second] = (this.sums[second] ?? 0) + total / gray.length;
      this.counts[second] = (this.counts[second] ?? 0) + 1;
    }
    this.previous = gray.slice();
    this.frame += 1;
  }

  perSecond(): number[] {
    const seconds = Math.ceil(this.frame / this.fps);
    return Array.from({ length: seconds }, (_, s) => (this.counts[s] ? round(this.sums[s]! / this.counts[s]!, 3) : 0));
  }
}

export interface EnergySummary {
  mean: number;
  median: number;
  /** Seconds whose energy is below the threshold. */
  staticSeconds: number;
  staticShare: number;
  /** Runs of at least `minRun` consecutive static seconds: [startSec, endSec). */
  holds: [number, number][];
  threshold: number;
}

export function summarizeEnergy(perSecond: number[], threshold = 0.05, minRun = 2): EnergySummary {
  const sorted = [...perSecond].sort((a, b) => a - b);
  const holds: [number, number][] = [];
  let start = -1;
  perSecond.forEach((value, second) => {
    if (value < threshold) {
      if (start < 0) start = second;
    } else if (start >= 0) {
      if (second - start >= minRun) holds.push([start, second]);
      start = -1;
    }
  });
  if (start >= 0 && perSecond.length - start >= minRun) holds.push([start, perSecond.length]);
  const staticSeconds = perSecond.filter((value) => value < threshold).length;
  return {
    mean: round(perSecond.reduce((a, b) => a + b, 0) / Math.max(1, perSecond.length), 3),
    median: round(sorted[Math.floor(sorted.length / 2)] ?? 0, 3),
    staticSeconds,
    staticShare: round(staticSeconds / Math.max(1, perSecond.length), 3),
    holds,
    threshold,
  };
}

function round(value: number, digits: number) {
  const f = 10 ** digits;
  return Math.round(value * f) / f;
}
