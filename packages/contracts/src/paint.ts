/**
 * The one paint allowlist shared by the renderer (motion-library) and planning diagnostics
 * (video-engine). Accepted values: `#rgb[a]`/`#rrggbb[aa]`, `rgb()/rgba()/hsl()/hsla()` with plain
 * numbers, a CSS color name, `linear(deg,#a,#b[,#c])` and `radial(#a,#b[,#c])`. Anything else
 * (`url(...)`, CSS expressions, other text) is rejected, so it never reaches the page.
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

/** Human-readable form of the allowlist, for diagnostics. */
export const PAINT_FORMS = '#rrggbb, linear(deg,#a,#b) or radial(#a,#b)';

/** Parses a paint value. Anything outside the allowlist returns null. */
export function parsePaint(value: string | null | undefined): ParsedPaint | null {
  if (!value) return null;
  const v = value.trim();
  if (!v) return null;
  const linear = LINEAR.exec(v);
  if (linear) return { kind: 'linear', angle: Number(linear[1]), stops: linear[2]!.split(',').map((c) => c.trim().toLowerCase()) };
  const radial = RADIAL.exec(v);
  if (radial) return { kind: 'radial', stops: radial[1]!.split(',').map((c) => c.trim().toLowerCase()) };
  if (HEX.test(v) || FUNC.test(v) || NAMED.test(v)) return { kind: 'solid', color: v };
  return null;
}

/** True when the value is empty (the renderer's default color) or on the allowlist. */
export function paintValid(value: string | null | undefined): boolean {
  if (!value || !value.trim()) return true;
  return parsePaint(value) !== null;
}
