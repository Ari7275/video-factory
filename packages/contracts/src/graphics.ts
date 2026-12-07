import { z } from 'zod';

/**
 * A declarative motion graphic: positioned primitives plus keyframe tracks.
 * The renderer evaluates this data. It never executes generated code.
 * Coordinates are fractions of the parent box (the frame, for root elements).
 */
export const GraphicEaseSchema = z.enum(['linear', 'easeInOut', 'easeOut', 'spring']);
export type GraphicEase = z.infer<typeof GraphicEaseSchema>;

export const GraphicTrackPropSchema = z.enum(['x', 'y', 'w', 'h', 'rotation', 'scale', 'opacity', 'draw', 'along']);
export type GraphicTrackProp = z.infer<typeof GraphicTrackPropSchema>;

export const GraphicElementTypeSchema = z.enum([
  'group',
  'text',
  'rect',
  'ellipse',
  'line',
  'arrow',
  'path',
  'icon',
  'chart',
  'math',
  'particles',
  'object',
  'ring',
]);
export type GraphicElementType = z.infer<typeof GraphicElementTypeSchema>;

export const GraphicTrackSchema = z.object({
  prop: GraphicTrackPropSchema,
  keys: z
    .array(z.object({ t: z.number(), v: z.number(), ease: GraphicEaseSchema }))
    .min(1)
    .max(8),
});
export type GraphicTrack = z.infer<typeof GraphicTrackSchema>;

export const GraphicElementSchema = z.object({
  id: z.string().max(32),
  parent: z.string().max(32).nullable(),
  type: GraphicElementTypeSchema,
  x: z.number(),
  y: z.number(),
  w: z.number(),
  h: z.number(),
  rotation: z.number(),
  opacity: z.number(),
  /** #rrggbb, or linear(degrees,#rrggbb,#rrggbb). */
  fill: z.string().max(48).nullable(),
  stroke: z.string().max(48).nullable(),
  strokeWidth: z.number(),
  radius: z.number(),
  text: z.string().max(240).nullable(),
  /** Fraction of the frame's short side. */
  fontSize: z.number(),
  weight: z.number(),
  align: z.enum(['start', 'center', 'end']),
  dir: z.enum(['auto', 'ltr', 'rtl']),
  icon: z.string().max(32).nullable(),
  /** SVG path in a 0..100 box. Commands only; no URLs or scripts. */
  path: z.string().max(1500).nullable(),
  /** Clip children to this box. */
  clip: z.boolean(),
  values: z.array(z.number()).max(8),
  labels: z.array(z.string().max(24)).max(8),
  seed: z.number().int(),
  tracks: z.array(GraphicTrackSchema).max(6),
  /**
   * Relationship resolved by the spatial engine. Null keeps the element's own box.
   * See `spatial.ts` for the grammar and the coordinate system.
   */
  link: z.string().max(220).nullable().optional(),
  /** Custom anchors, `name=u,v` separated by semicolons. */
  anchors: z.string().max(400).nullable().optional(),
  /** 0 is a solid stroke. A positive value is the dash length in viewBox units. */
  dash: z.number().optional(),
  /** Procedural object name when `type` is `object`. */
  asset: z.string().max(32).nullable().optional(),
  /** How an `along` or follow link travels the path. */
  alongMode: z.enum(['forward', 'reverse', 'pingpong', 'repeat']).optional(),
});
export type GraphicElement = z.infer<typeof GraphicElementSchema>;

export const GraphicSchema = z.object({
  id: z.string().max(32),
  /** Short name shown in the timeline. Empty falls back to the first text label. */
  label: z.string().max(80).optional(),
  /** Source seconds. */
  start: z.number(),
  end: z.number(),
  background: z.enum(['transparent', 'dim', 'solid']),
  color: z.string().max(48).nullable(),
  /** False keeps the graphic in the plan but leaves it out of the render. */
  enabled: z.boolean().optional(),
  /** Visual language. Null keeps the renderer used by older plans. */
  look: z.enum(['editorial', 'scientific', 'cinematic', 'infographic', 'minimal', 'product', 'playful']).nullable().optional(),
  /** What kind of accuracy the picture claims. */
  fidelity: z.enum(['conceptual', 'geometric', 'quantitative', 'illustrative']).nullable().optional(),
  elements: z.array(GraphicElementSchema).max(48),
});
export type Graphic = z.infer<typeof GraphicSchema>;

export const TimelineGraphicSchema = GraphicSchema.omit({ start: true, end: true }).extend({
  fromFrame: z.number().int().nonnegative(),
  durationInFrames: z.number().int().positive(),
});
export type TimelineGraphic = z.infer<typeof TimelineGraphicSchema>;

const HEX = /^#[0-9a-fA-F]{6}$/;
const LINEAR = /^linear\(\s*(-?\d{1,3})\s*,\s*(#[0-9a-fA-F]{6})\s*,\s*(#[0-9a-fA-F]{6})(?:\s*,\s*(#[0-9a-fA-F]{6}))?\s*\)$/;
const RADIAL = /^radial\(\s*(#[0-9a-fA-F]{6})\s*,\s*(#[0-9a-fA-F]{6})(?:\s*,\s*(#[0-9a-fA-F]{6}))?\s*\)$/;
const PATH_COMMANDS = /^[MmLlHhVvCcQqSsTtAaZz0-9eE,.\-\s]+$/;

export function sanitizeColor(value: string | null): string | null {
  if (!value) return null;
  const v = value.trim();
  if (HEX.test(v)) return v.toLowerCase();
  const linear = LINEAR.exec(v);
  if (linear) {
    const stops = [linear[2], linear[3], linear[4]].filter(Boolean).map((c) => c.toLowerCase());
    return `linear(${linear[1]},${stops.join(',')})`;
  }
  const radial = RADIAL.exec(v);
  if (radial) {
    const stops = [radial[1], radial[2], radial[3]].filter(Boolean).map((c) => c.toLowerCase());
    return `radial(${stops.join(',')})`;
  }
  return null;
}

/** Rejects anything that is not an SVG path command sequence. */
export function sanitizePath(value: string | null): string | null {
  if (!value) return null;
  const v = value.trim();
  if (!v || v.length > 1500 || !PATH_COMMANDS.test(v)) return null;
  return v;
}

export function graphicEase(kind: GraphicEase, t: number): number {
  const x = Math.min(1, Math.max(0, t));
  if (kind === 'linear') return x;
  if (kind === 'easeOut') return 1 - (1 - x) ** 3;
  if (kind === 'spring') return 1 - Math.exp(-6 * x) * Math.cos(x * 7.5);
  return x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2;
}

/** Samples a track at t (0..1). Missing tracks return the fallback. */
export function sampleTrack(tracks: GraphicTrack[], prop: GraphicTrackProp, t: number, fallback: number): number {
  const track = tracks.find((tr) => tr.prop === prop);
  if (!track || !track.keys.length) return fallback;
  const keys = [...track.keys].sort((a, b) => a.t - b.t);
  if (t <= keys[0].t) return keys[0].v;
  const last = keys[keys.length - 1];
  if (t >= last.t) return last.v;
  let i = 0;
  while (i < keys.length - 2 && keys[i + 1].t < t) i++;
  const a = keys[i];
  const b = keys[i + 1];
  const u = (t - a.t) / Math.max(1e-6, b.t - a.t);
  return a.v + (b.v - a.v) * graphicEase(b.ease, u);
}

export function graphicLabel(graphic: {
  id: string;
  label?: string | null;
  elements: { type: string; text?: string | null }[];
}): string {
  const named = graphic.label?.trim();
  if (named) return named;
  const text = graphic.elements.find((e) => (e.type === 'text' || e.type === 'math') && e.text?.trim())?.text;
  const line = text?.split('\n').map((s) => s.trim()).find(Boolean);
  return (line || graphic.id).slice(0, 80);
}

export function blankElement(partial: Pick<GraphicElement, 'id' | 'type'> & Partial<GraphicElement>): GraphicElement {
  return {
    parent: null,
    x: 0,
    y: 0,
    w: 0.2,
    h: 0.1,
    rotation: 0,
    opacity: 1,
    fill: null,
    stroke: null,
    strokeWidth: 0,
    radius: 0,
    text: null,
    fontSize: 0.04,
    weight: 700,
    align: 'center',
    dir: 'auto',
    icon: null,
    path: null,
    clip: false,
    values: [],
    labels: [],
    seed: 1,
    tracks: [],
    link: null,
    anchors: null,
    dash: 0,
    asset: null,
    alongMode: 'forward',
    ...partial,
  };
}
