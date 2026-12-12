import { z } from 'zod';
import { AnimationIntensitySchema, AspectRatioSchema, EditingStyleSchema, ResolvedLanguageSchema } from './settings';
import { CastMemberSchema, TimelineGraphicSchema } from './graphics';
import { ColorGradeSchema, IconNameSchema, MotionSceneTypeSchema, PlacementSchema, SoundEffectKindSchema, TransitionStyleSchema } from './plan';

export const CutSegmentSchema = z.object({
  /** Source time (seconds) in the normalized media. */
  srcStart: z.number(),
  srcEnd: z.number(),
  /** Output time (seconds) where this segment begins. */
  outStart: z.number(),
  /** Playback rate. Omitted or 1 keeps the source pace. Output length is (srcEnd-srcStart)/speed. */
  speed: z.number().min(0.25).max(4).optional(),
});
export type CutSegment = z.infer<typeof CutSegmentSchema>;

export const MotionSceneSchema = z.object({
  id: z.string(),
  type: MotionSceneTypeSchema,
  fromFrame: z.number().int().nonnegative(),
  durationInFrames: z.number().int().positive(),
  headline: z.string(),
  subtext: z.string().nullable(),
  items: z.array(z.string()),
  value: z.string().nullable(),
  icon: IconNameSchema.nullable().default(null),
  placement: PlacementSchema,
});
export type MotionScene = z.infer<typeof MotionSceneSchema>;

export const ZoomSchema = z.object({
  fromFrame: z.number().int().nonnegative(),
  durationInFrames: z.number().int().positive(),
  scale: z.number().min(1).max(1.6),
  kind: z.enum(['punch', 'slow']),
  /** Zoom origin as 0..1 of the output frame. Defaults to the center; no subject is assumed. */
  originX: z.number().default(0.5),
  originY: z.number().default(0.5),
});
export type Zoom = z.infer<typeof ZoomSchema>;

export const CaptionTokenSchema = z.object({
  text: z.string(),
  fromFrame: z.number().int(),
  toFrame: z.number().int(),
  highlight: z.boolean(),
});
export type CaptionToken = z.infer<typeof CaptionTokenSchema>;

export const CaptionPageSchema = z.object({
  fromFrame: z.number().int(),
  toFrame: z.number().int(),
  tokens: z.array(CaptionTokenSchema),
  /**
   * Where the page sits and how many lines it measured (safe-area.ts layoutCaptionPage).
   * Missing on timelines written before Phase 7: the renderer then uses the bottom anchor.
   */
  layout: z
    .object({
      anchor: z.enum(['bottom', 'top', 'raised']),
      lines: z.number().int().min(1).max(2),
    })
    .optional(),
});
export type CaptionPage = z.infer<typeof CaptionPageSchema>;

/** Complete, self-contained input props for the Remotion composition. */
export const TimelineSchema = z.object({
  version: z.literal(2),
  fps: z.number().int(),
  width: z.number().int(),
  height: z.number().int(),
  durationInFrames: z.number().int().positive(),
  aspectRatio: AspectRatioSchema,
  language: ResolvedLanguageSchema,
  direction: z.enum(['ltr', 'rtl']),
  style: EditingStyleSchema,
  intensity: AnimationIntensitySchema,
  colorGrade: ColorGradeSchema,
  /** Style vignette/letterbox looks; only when color adjustments are applied. */
  styleLook: z.boolean(),
  title: z.string(),
  /** URL of the assembled (cut + mixed) base video. Injected at render/preview time. */
  videoSrc: z.string(),
  sourceWidth: z.number().int(),
  sourceHeight: z.number().int(),
  /** cover = crop to fill (reframe); contain = whole frame over a blurred fill (no cropping). */
  fit: z.enum(['cover', 'contain']),
  focusX: z.number(),
  focusY: z.number(),
  cuts: z.array(CutSegmentSchema),
  zooms: z.array(ZoomSchema),
  /** Slow push-in across the whole video (cinematic style); part of zooms. */
  drift: z.boolean(),
  overlays: z.array(MotionSceneSchema),
  /** Declarative diagrams. Missing on timelines written before the motion engine. */
  graphics: z.array(TimelineGraphicSchema).default([]),
  /** Recurring characters drawn by `character` elements. Missing on older timelines. */
  cast: z.array(CastMemberSchema).max(4).optional(),
  /** single, split screen, or picture-in-picture of the same footage. */
  layout: z.enum(['single', 'split', 'pip']).default('single'),
  transition: z.object({ style: TransitionStyleSchema, fadeInOut: z.boolean() }),
  /** For timeline display only; the audio is already mixed into videoSrc. */
  soundEffects: z.array(z.object({ frame: z.number().int(), kind: SoundEffectKindSchema })),
  captions: z.object({
    enabled: z.boolean(),
    pages: z.array(CaptionPageSchema),
  }),
  showProgressBar: z.boolean(),
});
export type Timeline = z.infer<typeof TimelineSchema>;

export const ASPECT_DIMENSIONS: Record<Exclude<z.infer<typeof AspectRatioSchema>, 'source'>, { width: number; height: number }> = {
  '9:16': { width: 1080, height: 1920 },
  '16:9': { width: 1920, height: 1080 },
  '1:1': { width: 1080, height: 1080 },
  '4:5': { width: 1080, height: 1350 },
};

const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);

/** Output dimensions at final (1080-short-side) scale. "source" keeps the source aspect ratio. */
export function outputDimensions(aspect: z.infer<typeof AspectRatioSchema>, sourceWidth: number, sourceHeight: number) {
  if (aspect !== 'source') return ASPECT_DIMENSIONS[aspect];
  const short = Math.min(sourceWidth, sourceHeight) || 1080;
  const f = 1080 / short;
  return { width: even(sourceWidth * f), height: even(sourceHeight * f) };
}
