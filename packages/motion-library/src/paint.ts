/**
 * Paint values used by graphics: `#rrggbb`, `linear(deg,#a,#b[,#c])` and `radial(#a,#b[,#c])`.
 * CSS surfaces (div backgrounds) take CSS gradient strings. SVG surfaces (fill, stroke)
 * must reference a `<linearGradient>`/`<radialGradient>` in `<defs>`; a CSS gradient string
 * is invalid SVG paint and renders black.
 */

export type ParsedPaint =
  | { kind: 'solid'; color: string }
  | { kind: 'linear'; angle: number; stops: string[] }
  | { kind: 'radial'; stops: string[] };

const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const FUNC = /^(?:rgba?|hsla?)\(\s*-?[\d.]+%?\s*(?:,\s*-?[\d.]+%?\s*){2,3}\)$/i;
const NAMED = /^[a-z]{3,20}$/i;
const LINEAR = /^linear\(\s*(-?\d{1,4}(?:\.\d+)?)\s*,\s*(#[0-9a-f]{6}(?:\s*,\s*#[0-9a-f]{6}){1,2})\s*\)$/i;
const RADIAL = /^radial\(\s*(#[0-9a-f]{6}(?:\s*,\s*#[0-9a-f]{6}){1,2})\s*\)$/i;

/**
 * Parses a paint value. Anything that is not a plain color or one of the gradient forms
 * returns null, so `url(...)`, CSS expressions or other text never reach the page.
 */
export function parsePaint(value: string | null | undefined): ParsedPaint | null {
  if (!value) return null;
  const v = value.trim();
  if (!v) return null;
  const linear = LINEAR.exec(v);
  if (linear) return { kind: 'linear', angle: Number(linear[1]), stops: linear[2].split(',').map((c) => c.trim().toLowerCase()) };
  const radial = RADIAL.exec(v);
  if (radial) return { kind: 'radial', stops: radial[1].split(',').map((c) => c.trim().toLowerCase()) };
  if (HEX.test(v) || FUNC.test(v) || NAMED.test(v)) return { kind: 'solid', color: v };
  return null;
}

/** CSS paint for div backgrounds. Invalid values fall back. */
export function cssPaint(value: string | null | undefined, fallback: string): string {
  const p = parsePaint(value);
  if (!p) return fallback;
  if (p.kind === 'solid') return p.color;
  if (p.kind === 'linear') return `linear-gradient(${p.angle}deg, ${p.stops.join(', ')})`;
  return `radial-gradient(circle, ${p.stops.join(', ')})`;
}

/** A single color that represents the paint: the color itself or the first gradient stop. */
export function baseColor(value: string | null | undefined, fallback: string): string {
  const p = parsePaint(value);
  if (!p) return fallback;
  return p.kind === 'solid' ? p.color : p.stops[0];
}

/** Lightens (amount > 0) or darkens a color. Non-hex colors are returned unchanged. */
export function shade(color: string, amount: number): string {
  let m = /^#([0-9a-f]{6})$/i.exec(color);
  if (!m) {
    const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(color);
    if (!short) return color;
    m = ['', `${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`] as unknown as RegExpExecArray;
  }
  const n = Number.parseInt(m[1], 16);
  const ch = (shift: number) => Math.max(0, Math.min(255, ((n >> shift) & 255) + amount));
  return `#${[16, 8, 0].map((s) => ch(s).toString(16).padStart(2, '0')).join('')}`;
}

/**
 * SVG gradient vector for a CSS angle (0deg points up, 90deg right), in a unit box.
 * The line spans the box the way a CSS gradient line spans its corners.
 */
export function linearVector(angleDeg: number): { x1: number; y1: number; x2: number; y2: number } {
  const rad = (angleDeg * Math.PI) / 180;
  const dx = Math.sin(rad);
  const dy = -Math.cos(rad);
  const half = (Math.abs(dx) + Math.abs(dy)) / 2;
  const r = (n: number) => Math.round(n * 1e4) / 1e4 + 0;
  return { x1: r(0.5 - dx * half), y1: r(0.5 - dy * half), x2: r(0.5 + dx * half), y2: r(0.5 + dy * half) };
}

/** Turns any string into a safe SVG id fragment. */
export function svgId(...parts: string[]): string {
  return `vf-${parts.join('-').replace(/[^a-zA-Z0-9_-]/g, '')}`;
}

