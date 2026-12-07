import { z } from 'zod';

export const LanguageSchema = z.enum(['auto', 'he', 'en']);
export type Language = z.infer<typeof LanguageSchema>;

export const ResolvedLanguageSchema = z.enum(['he', 'en']);
export type ResolvedLanguage = z.infer<typeof ResolvedLanguageSchema>;

/** "source" keeps the uploaded video's own aspect ratio (no reframing at all). */
export const AspectRatioSchema = z.enum(['source', '9:16', '16:9', '1:1', '4:5']);
export type AspectRatio = z.infer<typeof AspectRatioSchema>;

/**
 * Every editing operation is optional. The user's prompt decides what is applied;
 * these modes let the user force an operation on or off regardless of the AI.
 */
export const OPERATION_IDS = [
  'transcription',
  'captions',
  'silenceRemoval',
  'cuts',
  'reframe',
  'zooms',
  'animations',
  'illustrations',
  'transitions',
  'color',
  'music',
  'soundEffects',
  'audioEnhance',
  'speed',
  'layouts',
] as const;
export type OperationId = (typeof OPERATION_IDS)[number];

/** auto: applied only when the instructions ask for it (or clearly imply it); on: always; off: never. */
export const OperationModeSchema = z.enum(['auto', 'on', 'off']);
export type OperationMode = z.infer<typeof OperationModeSchema>;

export const OPERATION_META: Record<OperationId, { label: string; description: string }> = {
  transcription: { label: 'Transcription', description: 'Speech-to-text; needed for captions and speech-aware edits' },
  captions: { label: 'Captions', description: 'Burned-in word-by-word subtitles and SRT' },
  silenceRemoval: { label: 'Silence removal', description: 'Tighten long pauses' },
  cuts: { label: 'Cuts', description: 'Remove or reorder content; off preserves the original timeline' },
  reframe: { label: 'Reframe / crop', description: 'Crop to fill a different aspect ratio; off letterboxes instead' },
  zooms: { label: 'Zooms', description: 'Punch-ins and slow push-ins' },
  animations: { label: 'Animations', description: 'Motion-graphics text scenes and progress bar' },
  illustrations: { label: 'Illustrations', description: 'Animated icons and illustrative graphics' },
  transitions: { label: 'Transitions', description: 'Effects at cut points and fade in/out' },
  color: { label: 'Color adjustments', description: 'Color grade, vignette and letterbox looks' },
  music: { label: 'Music', description: 'Background music bed' },
  soundEffects: { label: 'Sound effects', description: 'Whooshes, pops and accents' },
  audioEnhance: { label: 'Audio processing', description: 'Loudness normalization and denoise; off keeps audio untouched' },
  speed: { label: 'Playback speed', description: 'Speed up or slow down kept segments; off keeps the original pace' },
  layouts: { label: 'Layouts', description: 'Split screen or picture-in-picture; off keeps a single full frame' },
};

export const OperationModesSchema = z.object(
  Object.fromEntries(OPERATION_IDS.map((id) => [id, OperationModeSchema.default('auto')])) as Record<OperationId, z.ZodDefault<typeof OperationModeSchema>>,
);
export type OperationModes = z.infer<typeof OperationModesSchema>;
export const DEFAULT_OPERATION_MODES: OperationModes = OperationModesSchema.parse({});

export const EditingStyleSchema = z.enum(['educational', 'cinematic', 'minimal', 'energetic']);
export type EditingStyle = z.infer<typeof EditingStyleSchema>;

export const AnimationIntensitySchema = z.enum(['subtle', 'balanced', 'bold']);
export type AnimationIntensity = z.infer<typeof AnimationIntensitySchema>;

/**
 * How many custom graphics a plan may contain.
 * Automatic lets the edit decide. Custom is an explicit maximum.
 * ABSOLUTE_MAX_GRAPHICS is the safety ceiling for memory and response size.
 */
export const AnimationDensitySchema = z.enum(['automatic', 'minimal', 'rich', 'custom']);
export type AnimationDensity = z.infer<typeof AnimationDensitySchema>;
export const ABSOLUTE_MAX_GRAPHICS = 24;

export const FinalResolutionSchema = z.enum(['720p', '1080p']);
export type FinalResolution = z.infer<typeof FinalResolutionSchema>;

export const GenerationSettingsSchema = z.object({
  language: LanguageSchema.default('auto'),
  aspectRatio: AspectRatioSchema.default('source'),
  style: EditingStyleSchema.default('educational'),
  operations: OperationModesSchema.default(DEFAULT_OPERATION_MODES),
  animationIntensity: AnimationIntensitySchema.default('balanced'),
  /** How many custom graphics to allow. Automatic is the default and does not ask the user for a count. */
  animationDensity: AnimationDensitySchema.default('automatic'),
  /** Used when animationDensity is custom. Clamped to the safety ceiling. */
  maxAnimations: z.number().int().min(0).max(ABSOLUTE_MAX_GRAPHICS).nullable().default(null),
  /** Upper bound for the edited duration; only enforced when cuts are allowed. null = no limit. */
  maxDurationSec: z.number().int().min(5).max(3600).nullable().default(null),
  finalResolution: FinalResolutionSchema.default('1080p'),
  originalScript: z.string().max(30_000).nullable().default(null),
});
export type GenerationSettings = z.infer<typeof GenerationSettingsSchema>;

export const DEFAULT_GENERATION_SETTINGS: GenerationSettings = GenerationSettingsSchema.parse({});

export const AiProviderIdSchema = z.enum(['codex', 'manual']);
export type AiProviderId = z.infer<typeof AiProviderIdSchema>;

export const ReasoningEffortSchema = z.enum(['low', 'medium', 'high']);

export const WhisperModelSchema = z.enum(['large-v3-turbo', 'large-v3', 'medium', 'small', 'base']);
export type WhisperModel = z.infer<typeof WhisperModelSchema>;

export const AppSettingsSchema = z.object({
  aiProvider: AiProviderIdSchema.default('codex'),
  codexBinaryPath: z.string().max(1024).nullable().default(null),
  codexModel: z.string().max(100).regex(/^[A-Za-z0-9._:-]*$/).nullable().default(null),
  codexReasoningEffort: ReasoningEffortSchema.default('medium'),
  codexTimeoutSec: z.number().int().min(30).max(1800).default(420),
  codexUseUserConfig: z.boolean().default(false),
  allowApiKeyAuth: z.boolean().default(false),
  whisperBinaryPath: z.string().max(1024).nullable().default(null),
  whisperModel: WhisperModelSchema.default('large-v3-turbo'),
  ffmpegPath: z.string().max(1024).nullable().default(null),
  ffprobePath: z.string().max(1024).nullable().default(null),
  maxUploadMb: z.number().int().min(10).max(10_000).default(2048),
  renderConcurrency: z.number().int().min(1).max(16).nullable().default(null),
  autoResumeInterruptedJobs: z.boolean().default(true),
  /** Ask Codex to review preview frames. Off skips that call. */
  qualityReview: z.boolean().default(true),
  /** Apply at most one corrected plan when the review reports a repairable problem. */
  autoRepair: z.boolean().default(true),
  maxRepairPasses: z.number().int().min(0).max(2).default(1),
  /** Shared by planning, review, repair and retries inside one job. */
  maxAiInvocationsPerJob: z.number().int().min(1).max(8).default(4),
  lowQuotaWarningPercent: z.number().int().min(1).max(99).default(20),
  /** When set, refuse a new AI call if a known remaining window is below this percent. */
  pauseBelowPercent: z.number().int().min(0).max(100).nullable().default(null),
  /** Attach sampled source frames to the planning request. */
  shareSourceFrames: z.boolean().default(true),
  /** Attach rendered preview frames to the review request. */
  sharePreviewFrames: z.boolean().default(true),
  defaults: GenerationSettingsSchema.default(DEFAULT_GENERATION_SETTINGS),
});
export type AppSettings = z.infer<typeof AppSettingsSchema>;

export const AppSettingsUpdateSchema = AppSettingsSchema.partial();
export type AppSettingsUpdate = z.infer<typeof AppSettingsUpdateSchema>;
