import { FONT_METRIC_FACES, FONT_METRIC_RANGES } from './font-metrics.generated';

/**
 * Deterministic text measurement from the bundled font tables (font-metrics.generated.ts).
 * Pure TypeScript, so the renderer, the Player, planning and validation all see the same widths.
 * Kerning is ignored (about +/-2%). Hebrew has no contextual shaping, so additive advances are exact
 * enough; niqqud and other combining marks have zero advance.
 */
export type FontFamily = 'Heebo' | 'Rubik';

export interface TextStyle {
  family: FontFamily | string;
  weight: number;
  sizePx: number;
  /** Multiplier of sizePx, as in CSS `line-height: 1.18`. */
  lineHeight: number;
  uppercase?: boolean;
  letterSpacingEm?: number;
}

export interface MeasuredText {
  /** Words (or tokens) per line, in logical order. */
  lines: string[][];
  lineWidths: number[];
  width: number;
  height: number;
  /** A single word or token is wider than the available width. */
  overflowX: boolean;
}

/** Weights that motion-library/src/fonts.ts actually loads. */
const LOADED_WEIGHTS: Record<FontFamily, number[]> = { Heebo: [400, 500, 700, 800], Rubik: [500, 700, 800] };

export function fontFamilyOf(name: string): FontFamily {
  return name === 'Rubik' ? 'Rubik' : 'Heebo';
}

/** CSS font matching (CSS Fonts 4 §5.2) over the loaded weights. */
function matchWeight(family: FontFamily, weight: number): number {
  const loaded = LOADED_WEIGHTS[family];
  if (loaded.includes(weight)) return weight;
  const below = loaded.filter((w) => w < weight).sort((a, b) => b - a);
  const above = loaded.filter((w) => w > weight).sort((a, b) => a - b);
  if (weight >= 400 && weight <= 500) {
    const inRange = above.filter((w) => w <= 500);
    return inRange[0] ?? below[0] ?? above[0]!;
  }
  if (weight < 400) return below[0] ?? above[0]!;
  return above[0] ?? below[0]!;
}

interface Face {
  table: Map<number, number>;
  average: number;
  space: number;
}

const faces = new Map<string, Face>();

function face(family: FontFamily, weight: number): Face {
  const key = `${family}-${matchWeight(family, weight)}`;
  const cached = faces.get(key);
  if (cached) return cached;
  const raw = FONT_METRIC_FACES[key] ?? FONT_METRIC_FACES['Heebo-800']!;
  const table = new Map<number, number>();
  let i = 0;
  for (const [a, b] of FONT_METRIC_RANGES) {
    for (let cp = a; cp <= b; cp++, i += 2) {
      const pair = raw.widths.slice(i, i + 2);
      if (pair !== 'zz') table.set(cp, parseInt(pair, 36) / 1000);
    }
  }
  // Fallback for unknown code points: the mean of Latin letters and Hebrew letters.
  const sample = [...'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZאבגדהוזחטיכלמנסעפצקרשת'].map((c) => table.get(c.codePointAt(0)!) ?? 0.55);
  const built: Face = { table, average: sample.reduce((s, v) => s + v, 0) / sample.length, space: table.get(0x20) ?? 0.25 };
  faces.set(key, built);
  return built;
}

// Combining marks (Latin diacritics, Hebrew cantillation and niqqud) and bidi/format controls.
// Maqaf U+05BE, paseq U+05C0, sof pasuq U+05C3 and nun hafukha U+05C6 are spacing characters.
const ZERO_WIDTH = /[\u0300-\u036F\u0591-\u05BD\u05BF\u05C1\u05C2\u05C4\u05C5\u05C7\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFE00-\uFE0F]/u;

/** Advance width of one character, in em. */
export function advanceEm(ch: string, family: FontFamily | string, weight: number): number {
  const cp = ch.codePointAt(0);
  if (cp === undefined) return 0;
  if (ZERO_WIDTH.test(ch)) return 0;
  const f = face(fontFamilyOf(family), weight);
  if (cp === 0x09) return f.space * 4;
  return f.table.get(cp) ?? f.average;
}

/** Width in px of a run of text on one line (no wrapping). */
export function measureRun(text: string, style: TextStyle): number {
  const shown = style.uppercase ? text.toUpperCase() : text;
  const family = fontFamilyOf(style.family);
  let em = 0;
  let count = 0;
  for (const ch of shown) {
    em += advanceEm(ch, family, style.weight);
    count += 1;
  }
  return (em + (style.letterSpacingEm ?? 0) * count) * style.sizePx;
}

/**
 * Caption rule: tokens are inline-blocks with no whitespace between them, so a line breaks only
 * between tokens and a token never breaks internally. `gapPx` is the horizontal space each token
 * adds around itself (margins plus padding).
 */
export function layoutTokens(tokens: string[], style: TextStyle, maxWidthPx: number, gapPx: number): MeasuredText {
  const lines: string[][] = [];
  const lineWidths: number[] = [];
  let line: string[] = [];
  let x = 0;
  let overflowX = false;
  for (const token of tokens) {
    const w = measureRun(token, style) + gapPx;
    if (w > maxWidthPx + 0.01) overflowX = true;
    if (line.length && x + w > maxWidthPx + 0.01) {
      lines.push(line);
      lineWidths.push(x);
      line = [];
      x = 0;
    }
    line.push(token);
    x += w;
  }
  if (line.length) {
    lines.push(line);
    lineWidths.push(x);
  }
  return finish(lines, lineWidths, style, overflowX);
}

/**
 * Graphics text rule (`white-space: pre-wrap`): explicit `\n` breaks, wraps at spaces, a single word
 * wider than the box overflows rather than breaking, and trailing spaces hang.
 */
export function layoutParagraph(text: string, style: TextStyle, maxWidthPx: number): MeasuredText {
  const lines: string[][] = [];
  const lineWidths: number[] = [];
  const space = measureRun(' ', style);
  let overflowX = false;
  for (const paragraph of text.split('\n')) {
    const words = paragraph.split(' ');
    let line: string[] = [];
    let x = 0;
    for (const word of words) {
      const w = measureRun(word, style);
      if (w > maxWidthPx + 0.01) overflowX = true;
      const next = line.length ? x + space + w : w;
      if (line.length && next > maxWidthPx + 0.01 && word !== '') {
        lines.push(line);
        lineWidths.push(x);
        line = [word];
        x = w;
        continue;
      }
      line.push(word);
      // Hanging spaces (empty words from repeated spaces) do not widen the visible line.
      x = word === '' && line.length > 1 ? x : next;
    }
    lines.push(line);
    lineWidths.push(x);
  }
  return finish(lines, lineWidths, style, overflowX);
}

function finish(lines: string[][], lineWidths: number[], style: TextStyle, overflowX: boolean): MeasuredText {
  return {
    lines,
    lineWidths,
    width: lineWidths.reduce((m, w) => Math.max(m, w), 0),
    height: lines.length * style.lineHeight * style.sizePx,
    overflowX,
  };
}
