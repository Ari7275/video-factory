/**
 * Paint values used by graphics: `#rrggbb`, `linear(deg,#a,#b[,#c])` and `radial(#a,#b[,#c])`.
 * CSS surfaces (div backgrounds) take CSS gradient strings. SVG surfaces (fill, stroke)
 * must reference a `<linearGradient>`/`<radialGradient>` in `<defs>`; a CSS gradient string
 * is invalid SVG paint and renders black.
 */

import { parsePaint } from '@vf/contracts';

// One allowlist for the renderer and the planning diagnostics (contracts/paint.ts).
export { parsePaint, type ParsedPaint } from '@vf/contracts';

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

