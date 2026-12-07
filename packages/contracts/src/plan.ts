import { z } from 'zod';
import { GraphicSchema } from './graphics';
import { AiGraphicWireSchema, compileIncomingGraphic } from './semantic';
import { ABSOLUTE_MAX_GRAPHICS, OPERATION_IDS, ResolvedLanguageSchema, type OperationId } from './settings';
import { TranscriptCorrectionSchema } from './transcript';

/**
 * Declarative motion scene vocabulary. The AI may only pick from these types;
 * it never produces executable code.
 */
export const MotionSceneTypeSchema = z.enum([
  'hookTitle',
  'keyPoint',
  'bulletList',
  'stat',
  'quote',
  'chapter',
  'lowerThird',
  'keyword',
  'callToAction',
  'illustration',
]);
export type MotionSceneType = z.infer<typeof MotionSceneTypeSchema>;

/** Closed icon vocabulary for illustrations (rendered from a bundled vector icon set). */
export const ICON_NAMES = [
  'lightbulb', 'check', 'x', 'star', 'heart', 'rocket', 'target', 'clock', 'calendar', 'book',
  'brain', 'chart', 'trendingUp', 'trendingDown', 'money', 'users', 'user', 'mapPin', 'camera', 'music',
  'mic', 'play', 'sparkles', 'flame', 'zap', 'shield', 'lock', 'globe', 'sun', 'moon',
  'cloud', 'leaf', 'coffee', 'dumbbell', 'home', 'car', 'plane', 'phone', 'laptop', 'code',
  'message', 'alert', 'question', 'thumbsUp', 'gift', 'trophy', 'search', 'settings', 'mountain', 'utensils',
] as const;
export const IconNameSchema = z.enum(ICON_NAMES);
export type IconName = z.infer<typeof IconNameSchema>;

export const PlacementSchema = z.enum(['top', 'center', 'bottom']);
export type Placement = z.infer<typeof PlacementSchema>;

export const SegmentPurposeSchema = z.enum(['hook', 'content', 'example', 'summary', 'callToAction', 'broll']);
export const ZoomEffectSchema = z.enum(['punchZoom', 'slowZoom']);
export const MusicMoodSchema = z.enum(['none', 'calm', 'uplifting', 'focused', 'energetic']);
export type MusicMood = z.infer<typeof MusicMoodSchema>;
export const ColorGradeSchema = z.enum(['none', 'warm', 'cool', 'contrast', 'film', 'vivid', 'mono']);
export type ColorGrade = z.infer<typeof ColorGradeSchema>;
export const TransitionStyleSchema = z.enum(['none', 'fade', 'dipToBlack', 'flash', 'whip']);
export type TransitionStyle = z.infer<typeof TransitionStyleSchema>;
export const SoundEffectKindSchema = z.enum(['whoosh', 'pop', 'click', 'ding', 'riser']);
export type SoundEffectKind = z.infer<typeof SoundEffectKindSchema>;

/** Which operations the plan applies. Derived from the user's prompt, then enforced against settings. */
export const PlanOperationsSchema = z.object(
  Object.fromEntries(OPERATION_IDS.filter((id) => id !== 'transcription').map((id) => [id, z.boolean()])) as Record<
    Exclude<OperationId, 'transcription'>,
    z.ZodBoolean
  >,
);
export type PlanOperations = z.infer<typeof PlanOperationsSchema>;
export type PlanOperationId = keyof PlanOperations;

/** Normalized 0..1 point in the source frame. */
const FocusSchema = z.object({ x: z.number(), y: z.number() });

/**
 * Shape returned by the AI provider. All times are seconds in the SOURCE video, so plans work
 * for any content (with or without speech). Every property is required (nullable where optional)
 * so the schema is compatible with strict structured-output modes.
 */
export const AiEditPlanSchema = z.object({
  title: z.string().max(120),
  language: ResolvedLanguageSchema,
  summary: z.string().max(1000),
  operations: PlanOperationsSchema,
  /** Source ranges to keep, chronological. Ignored (whole video kept) unless operations.cuts. */
  segments: z
    .array(
      z.object({
        start: z.number(),
        end: z.number(),
        purpose: SegmentPurposeSchema,
        /** Playback rate. 1 keeps the original pace. Ignored unless operations.speed. */
        speed: z.number().min(0.25).max(4).optional(),
      }),
    )
    .max(300),
  /** single keeps one full frame. split and pip need operations.layouts. */
  layout: z.enum(['single', 'split', 'pip']).default('single'),
  /**
   * Original diagrams built from primitives. Empty unless the instructions ask for a custom
   * illustration. Template overlays stay available for titles and cards.
   */
  /**
   * Original diagrams built from primitives. The array ceiling is a safety limit.
   * The edit's animation budget, which can be lower, is enforced in validation and told to the model.
   */
  graphics: z.array(GraphicSchema).max(ABSOLUTE_MAX_GRAPHICS).default([]),
  /**
   * Contextual fixes for the raw transcript. Indices refer to the raw word list.
   * Empty when the recognition looks right.
   */
  corrections: z.array(TranscriptCorrectionSchema).max(120).default([]),
  /** Crop focus when reframing to a different aspect ratio. */
  reframeFocus: FocusSchema,
  overlays: z
    .array(
      z.object({
        type: MotionSceneTypeSchema,
        start: z.number(),
        end: z.number(),
        headline: z.string().max(200),
        subtext: z.string().max(300).nullable(),
        items: z.array(z.string().max(120)).max(6),
        value: z.string().max(40).nullable(),
        icon: IconNameSchema.nullable(),
        placement: PlacementSchema,
      }),
    )
    .max(60),
  zooms: z.array(z.object({ at: z.number(), effect: ZoomEffectSchema, focus: FocusSchema })).max(80),
  transition: z.object({ style: TransitionStyleSchema, fadeInOut: z.boolean() }),
  soundEffects: z.array(z.object({ at: z.number(), kind: SoundEffectKindSchema })).max(80),
  /** Thin progress bar along the top edge (an animation). */
  progressBar: z.boolean(),
  /** Transcript word indices to emphasize in captions. */
  highlightWords: z.array(z.number().int()).max(400),
  musicMood: MusicMoodSchema,
  colorGrade: ColorGradeSchema,
  notes: z.string().max(2000),
});
export type AiEditPlan = z.infer<typeof AiEditPlanSchema>;

/**
 * Schema sent to the model. Graphics are compact nodes, compiled by `ingestPlan`.
 * The stored plan still uses `GraphicSchema` elements so older projects render.
 */
export function planSchemaForBudget(maxGraphics: number) {
  const cap = Math.max(0, Math.min(ABSOLUTE_MAX_GRAPHICS, Math.floor(maxGraphics)));
  return AiEditPlanSchema.omit({ graphics: true }).extend({
    graphics: z.array(AiGraphicWireSchema).max(cap),
  });
}

/** Accepts a compact model plan or a legacy plan whose graphics already have elements. */
export function ingestPlan(input: unknown): AiEditPlan {
  if (!input || typeof input !== 'object') return AiEditPlanSchema.parse(input);
  const copy = structuredClone(input) as { graphics?: unknown[] };
  if (Array.isArray(copy.graphics)) copy.graphics = copy.graphics.map((graphic) => compileIncomingGraphic(graphic));
  return AiEditPlanSchema.parse(copy);
}
export type AiOverlay = AiEditPlan['overlays'][number];
export type AiSegment = AiEditPlan['segments'][number];

export const ValidationIssueSchema = z.object({
  level: z.enum(['error', 'warning', 'info']),
  code: z.string(),
  message: z.string(),
});
export type ValidationIssue = z.infer<typeof ValidationIssueSchema>;

export const PlanValidationReportSchema = z.object({
  valid: z.boolean(),
  issues: z.array(ValidationIssueSchema),
  keptDurationSec: z.number(),
  sourceDurationSec: z.number(),
  /** Operations actually applied after enforcing settings and capabilities. */
  applied: PlanOperationsSchema.optional(),
});
export type PlanValidationReport = z.infer<typeof PlanValidationReportSchema>;

export const RenderValidationReportSchema = z.object({
  valid: z.boolean(),
  checks: z.array(
    z.object({
      name: z.string(),
      passed: z.boolean(),
      detail: z.string(),
    }),
  ),
  plan: PlanValidationReportSchema.nullable(),
  generatedAt: z.string(),
});
export type RenderValidationReport = z.infer<typeof RenderValidationReportSchema>;

export const PlanImportSchema = z.object({
  plan: z.unknown(),
});
