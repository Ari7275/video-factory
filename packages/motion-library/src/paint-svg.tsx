import type { ReactNode } from 'react';
import { linearVector, parsePaint, type ParsedPaint } from './paint';

export interface SvgPaint {
  /** Value for an SVG `fill` or `stroke` attribute. */
  ref: string;
  /** `<defs>` content to render in the same SVG (or any SVG in the document). */
  def: ReactNode;
}

/**
 * SVG paint for a graphics paint value. Gradients become a `<linearGradient>` or
 * `<radialGradient>` with the given id; the returned `ref` is `url(#id)`.
 *
 * `space` is `bbox` (objectBoundingBox: the gradient spans each shape) or a user-space
 * box `{ x, y, w, h }`. Use user space for strokes, since a straight horizontal or
 * vertical line has a zero-height bounding box and would not be painted at all.
 */
export function svgPaint(
  value: string | null | undefined,
  fallback: string,
  id: string,
  space: 'bbox' | { x: number; y: number; w: number; h: number } = 'bbox',
): SvgPaint {
  const parsed = parsePaint(value);
  if (!parsed) return { ref: fallback, def: null };
  if (parsed.kind === 'solid') return { ref: parsed.color, def: null };
  return { ref: `url(#${id})`, def: <GradientDef id={id} paint={parsed} space={space} /> };
}

function GradientDef({ id, paint, space }: { id: string; paint: Exclude<ParsedPaint, { kind: 'solid' }>; space: 'bbox' | { x: number; y: number; w: number; h: number } }) {
  const stops = paint.stops.map((color, i) => (
    <stop key={i} offset={paint.stops.length === 1 ? 0 : i / (paint.stops.length - 1)} stopColor={color} />
  ));
  const user = space !== 'bbox';
  const X = (u: number) => (user ? space.x + u * space.w : u);
  const Y = (v: number) => (user ? space.y + v * space.h : v);
  if (paint.kind === 'linear') {
    const v = linearVector(paint.angle);
    return (
      <linearGradient id={id} gradientUnits={user ? 'userSpaceOnUse' : 'objectBoundingBox'} x1={X(v.x1)} y1={Y(v.y1)} x2={X(v.x2)} y2={Y(v.y2)}>
        {stops}
      </linearGradient>
    );
  }
  const r = user ? Math.max(space.w, space.h) / 2 : 0.5;
  return (
    <radialGradient id={id} gradientUnits={user ? 'userSpaceOnUse' : 'objectBoundingBox'} cx={X(0.5)} cy={Y(0.5)} r={r}>
      {stops}
    </radialGradient>
  );
}
