import { z } from 'zod';

/**
 * A declarative motion graphic: positioned primitives plus keyframe tracks.
 * The renderer evaluates this data. It never executes generated code.
 * Coordinates are fractions of the parent box (the frame, for root elements).
 */
export const GraphicEaseSchema = z.enum(['linear', 'easeInOut', 'easeOut', 'spring', 'backOut', 'expoOut', 'sineInOut']);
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
  /** Articulated figure. `asset` names a cast member. */
  'character',
]);
export type GraphicElementType = z.infer<typeof GraphicElementTypeSchema>;

export const GraphicTrackSchema = z.object({
  prop: GraphicTrackPropSchema,
  keys: z
    .array(z.object({ t: z.number(), v: z.number(), ease: GraphicEaseSchema }))
    .min(1)
    .max(12),
});
export type GraphicTrack = z.infer<typeof GraphicTrackSchema>;

const HEX = /^#[0-9a-fA-F]{6}$/;

export const GraphicRoleSchema = z.enum(['subject', 'support', 'label', 'decor']);
export type GraphicRole = z.infer<typeof GraphicRoleSchema>;

/** Id of an entry in the graphic's `cues`. Compose rewrites the paired `t`/`at` from narration word timings. */
const CueRefSchema = z.string().max(16).nullable().optional();

/**
 * One motion preset firing at scene-normalized `at` (0..1). `dur` is seconds (null uses the preset default).
 * `stagger` (seconds) on a group's enter makes its children enter one after another.
 */
export const ChoreoCueSchema = z.object({
  preset: z.string().max(24),
  at: z.number(),
  cue: CueRefSchema,
  dur: z.number().nullable().optional(),
  stagger: z.number().nullable().optional(),
});
export type ChoreoCue = z.infer<typeof ChoreoCueSchema>;

export const ChoreoSchema = z.object({
  enter: ChoreoCueSchema.nullable().optional(),
  exit: ChoreoCueSchema.nullable().optional(),
  emph: z.array(ChoreoCueSchema).max(3).optional(),
  idle: z.string().max(24).nullable().optional(),
});
export type Choreo = z.infer<typeof ChoreoSchema>;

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
  tracks: z.array(GraphicTrackSchema).max(10),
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
  /** -1 far background, 0 subject plane, +1 near foreground (clamped). Drives camera parallax. */
  depth: z.number().optional(),
  /** Intrinsic width/height. When positive, the drawing is fitted inside the box, centered. */
  aspect: z.number().nullable().optional(),
  /** Importance for collision checks and focus. */
  role: GraphicRoleSchema.optional(),
  /** Object or character variant, e.g. `moon`. */
  variant: z.string().max(24).nullable().optional(),
  /** Object state, e.g. `open`. */
  state: z.string().max(24).nullable().optional(),
  /** Label leader line toward its target. */
  lead: z.boolean().optional(),
  /** Character pose keys. `t` is scene-normalized (0..1). */
  poses: z.array(z.object({ t: z.number(), pose: z.string().max(24), ease: GraphicEaseSchema, cue: CueRefSchema })).max(12).optional(),
  /** Character expression keys. */
  expressions: z.array(z.object({ t: z.number(), face: z.string().max(24), cue: CueRefSchema })).max(12).optional(),
  /** Animated fill, hex only, interpolated in RGB. */
  colors: z.array(z.object({ t: z.number(), fill: z.string().regex(HEX), cue: CueRefSchema })).max(8).optional(),
  /** Declarative motion presets, evaluated by `evaluateChoreo`. */
  choreo: ChoreoSchema.nullable().optional(),
});
export type GraphicElement = z.infer<typeof GraphicElementSchema>;

export const STAGE_KITS = [
  'space',
  'sky',
  'landscape',
  'city',
  'interior',
  'lab',
  'ocean',
  'underwater',
  'micro',
  'abstract',
  'studio',
  'night-city',
  'desert',
  'forest',
] as const;
export const StageKitSchema = z.enum(STAGE_KITS);
export type StageKit = z.infer<typeof StageKitSchema>;

export const GraphicStageSchema = z.object({
  kit: StageKitSchema,
  time: z.enum(['day', 'dusk', 'night']).nullable().optional(),
  seed: z.number().int().optional(),
  /** Horizon height as a fraction of the frame (0 top .. 1 bottom). */
  horizon: z.number().nullable().optional(),
  /** Palette name or #rrggbb accent. */
  palette: z.string().max(24).nullable().optional(),
});
export type GraphicStage = z.infer<typeof GraphicStageSchema>;

export const CameraPropSchema = z.enum(['x', 'y', 'zoom', 'rot']);
export type CameraProp = z.infer<typeof CameraPropSchema>;

export const GraphicCameraSchema = z.object({
  /** x, y: focus point in frame fractions. zoom >= 1. rot in degrees. `t` is scene-normalized. */
  tracks: z
    .array(
      z.object({
        prop: CameraPropSchema,
        keys: z.array(z.object({ t: z.number(), v: z.number(), ease: GraphicEaseSchema, cue: CueRefSchema })).min(1).max(12),
      }),
    )
    .max(4),
  /** 0..1 handheld shake amplitude. */
  shake: z.number().nullable().optional(),
});
export type GraphicCamera = z.infer<typeof GraphicCameraSchema>;

export const GraphicFinishSchema = z.object({
  vignette: z.number().optional(),
  grain: z.number().optional(),
  haze: z.number().optional(),
  glow: z.number().optional(),
  /** Key light direction in degrees (0 = from the right, 90 = from below, 270 = from above). */
  light: z.number().optional(),
});
export type GraphicFinish = z.infer<typeof GraphicFinishSchema>;

export const TRANSITION_KINDS = ['cut', 'fade', 'push', 'zoom', 'iris', 'wipe', 'match'] as const;
export const GraphicTransitionSchema = z.object({
  kind: z.enum(TRANSITION_KINDS),
  /** Seconds. */
  dur: z.number().nullable().optional(),
});
export type GraphicTransition = z.infer<typeof GraphicTransitionSchema>;

export const GraphicFocusSchema = z.object({
  target: z.string().max(32),
  from: z.number(),
  to: z.number(),
  cue: z.string().max(16).nullable().optional(),
  cueEnd: z.string().max(16).nullable().optional(),
});
export type GraphicFocus = z.infer<typeof GraphicFocusSchema>;

export const GraphicCueSchema = z.object({
  id: z.string().max(16),
  phrase: z.string().max(120),
  t: z.number().nullable().optional(),
});
export type GraphicCue = z.infer<typeof GraphicCueSchema>;

export const GraphicIntentSchema = z.object({
  understand: z.string().max(200),
  change: z.string().max(200),
  takeaway: z.string().max(200),
});
export type GraphicIntent = z.infer<typeof GraphicIntentSchema>;

/** A recurring character. Scenes reference it with a `character` element whose `asset` is the id. */
export const CastMemberSchema = z.object({
  id: z.string().regex(/^[A-Za-z0-9_-]{1,24}$/),
  body: z.enum(['human', 'robot', 'creature']),
  name: z.string().max(40),
  palette: z
    .object({
      skin: z.string().regex(HEX).nullable().optional(),
      hair: z.string().regex(HEX).nullable().optional(),
      outfit: z.string().regex(HEX).nullable().optional(),
      accent: z.string().regex(HEX).nullable().optional(),
    })
    .default({}),
  /** Generic style knobs, e.g. hair=short, glasses=1. Values are short tokens. */
  features: z.record(z.string().max(16), z.string().max(16)).default({}),
});
export type CastMember = z.infer<typeof CastMemberSchema>;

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
  elements: z.array(GraphicElementSchema).max(80),
  /** Layered environment behind the elements. */
  stage: GraphicStageSchema.nullable().optional(),
  /** Keyframed camera over the world (stage layers and elements, with parallax by depth). */
  camera: GraphicCameraSchema.nullable().optional(),
  /** Atmosphere pass over the picture. */
  finish: GraphicFinishSchema.nullable().optional(),
  /** How this graphic arrives from the previous one. */
  transition: GraphicTransitionSchema.nullable().optional(),
  /** Dim everything except `target` between `from` and `to` (scene-normalized). */
  focus: z.array(GraphicFocusSchema).max(6).optional(),
  /** Narration phrases that motion can be anchored to. `t` is scene-normalized, resolved at compose time. */
  cues: z.array(GraphicCueSchema).max(12).optional(),
  /** The planner's reasoning for this picture. */
  intent: GraphicIntentSchema.nullable().optional(),
  /** Reserved. */
  source: z.unknown().optional(),
});
export type Graphic = z.infer<typeof GraphicSchema>;

export const TimelineGraphicSchema = GraphicSchema.omit({ start: true, end: true }).extend({
  fromFrame: z.number().int().nonnegative(),
  durationInFrames: z.number().int().positive(),
  /** Frames this graphic starts before `fromFrame` so a transition can overlap the previous one. */
  leadInFrames: z.number().int().nonnegative().optional(),
});
export type TimelineGraphic = z.infer<typeof TimelineGraphicSchema>;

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
  if (kind === 'backOut') {
    const c = 1.70158;
    return 1 + (c + 1) * (x - 1) ** 3 + c * (x - 1) ** 2;
  }
  if (kind === 'expoOut') return x >= 1 ? 1 : 1 - 2 ** (-10 * x);
  if (kind === 'sineInOut') return -(Math.cos(Math.PI * x) - 1) / 2;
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
