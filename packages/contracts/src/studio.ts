import { z } from 'zod';
import { CastMemberSchema, GraphicSchema } from './graphics';
import { SoundEffectKindSchema } from './plan';
import { AiCastWireSchema, AiStudioGraphicWireSchema } from './semantic';
import { OPERATION_IDS, ResolvedLanguageSchema, type OperationId } from './settings';

const [firstOperation, ...restOperations] = OPERATION_IDS;

export const STUDIO_UPLOAD_EXTENSIONS = [
  '.pdf',
  '.txt',
  '.md',
  '.markdown',
  '.docx',
  '.pptx',
  '.wav',
  '.mp3',
  '.m4a',
  '.aac',
  '.flac',
  '.mp4',
  '.mov',
  '.m4v',
  '.webm',
  '.mkv',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
] as const;

export const StudioBriefSchema = z.object({
  mode: z.enum(['audio', 'document', 'prompt', 'media']),
  sourceText: z.string().max(30_000).default(''),
  inputKind: z.enum(['idea', 'script']).default('idea'),
  audience: z.string().max(240).default(''),
  tone: z.string().max(180).default(''),
  targetDurationSec: z.number().int().min(5).max(1800).default(60),
  narration: z.enum(['none', 'system', 'recording']).default('none'),
  /**
   * Automatic uses Chatterbox on this computer when it is installed, and the Mac voice when it is not.
   * Choosing Chatterbox never falls through to a paid service. A missing install stops the job.
   */
  speechEngine: z.enum(['auto', 'chatterbox', 'system']).default('auto'),
  voice: z.string().max(100).nullable().default(null),
  rate: z.number().int().min(80).max(280).default(165),
  /**
   * Local planning stays on this computer and does not rewrite the source.
   * Provider planning asks the configured AI account, within the intelligence profile's call budget.
   */
  planning: z.enum(['local', 'provider']).default('local'),
  /** How many model calls a provider-planned video may make. Ignored by offline planning. */
  intelligence: z.enum(['economy', 'balanced', 'quality']).default('balanced'),
  /** Creative direction. Kept separate from the source document, recording, or script. */
  instructions: z.string().max(4_000).default(''),
  /** Locally synthesized bed. Off leaves the voice, or silence, untouched. */
  music: z.boolean().default(true),
  brand: z
    .object({
      name: z.string().max(80),
      accent: z.string().regex(/^#[0-9a-fA-F]{6}$/),
    })
    .nullable()
    .default(null),
});
export type StudioBrief = z.infer<typeof StudioBriefSchema>;

export const StudioAssetSchema = z.object({
  id: z.string().uuid(),
  kind: z.enum(['video', 'audio', 'image', 'document']),
  name: z.string().max(300),
  src: z.string(),
  role: z.enum(['source', 'narration', 'music', 'logo', 'effect']).default('source'),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  durationSec: z.number().positive().nullable(),
  width: z.number().int().positive().nullable(),
  height: z.number().int().positive().nullable(),
});
export type StudioAsset = z.infer<typeof StudioAssetSchema>;

export const StudioSectionSchema = z.object({
  id: z.string().min(1).max(128),
  assetId: z.string().uuid().nullable(),
  page: z.number().int().positive().nullable(),
  heading: z.string().max(500).nullable(),
  text: z.string().min(1).max(100_000),
  /** Set when the section comes from a recording, so scenes can stay in sync with it. */
  startSec: z.number().nonnegative().nullable().default(null),
  endSec: z.number().nonnegative().nullable().default(null),
});
export type StudioSection = z.infer<typeof StudioSectionSchema>;

export const StudioSectionsDocumentSchema = z.object({
  language: ResolvedLanguageSchema.nullable(),
  warnings: z.array(z.string().max(300)).max(30),
  sections: z.array(StudioSectionSchema).max(200),
});
export type StudioSectionsDocument = z.infer<typeof StudioSectionsDocumentSchema>;

// The provider can reference IDs from the inventory. Paths, URLs and executable markup have no fields.
const SceneId = z.string().regex(/^[A-Za-z0-9_-]{1,48}$/);
export const StudioSceneSchema = z.object({
  id: SceneId,
  title: z.string().trim().min(1).max(120),
  spokenText: z.string().trim().max(3200),
  purpose: z.string().max(200),
  visual: z.enum(['title', 'process', 'comparison', 'diagram', 'quote', 'product', 'footage']),
  subject: z.string().max(48).nullable(),
  items: z.array(z.string().max(100)).max(6),
  assetId: z.string().uuid().nullable(),
  trimStartSec: z.number().nonnegative(),
  durationSec: z.number().positive().max(1800),
  sourceRefs: z.array(z.string().max(128)).max(16),
  startWord: z.number().int().nonnegative().nullable(),
});
export type StudioScene = z.infer<typeof StudioSceneSchema>;

export const StudioPlanSchema = z.object({
  version: z.literal(1),
  title: z.string().trim().min(1).max(160),
  language: ResolvedLanguageSchema,
  /** What the source is saying, in the planner's words. Empty for offline planning. */
  interpretation: z.string().max(2_000).default(''),
  /** Visual and editorial direction. Empty for offline planning. */
  direction: z.string().max(2_000).default(''),
  operations: z.array(z.enum([firstOperation, ...restOperations])).max(OPERATION_IDS.length),
  scenes: z.array(StudioSceneSchema).min(1).max(80),
  /** Semantic scenes compiled for the existing graphics renderer. Empty for offline title cards. */
  graphics: z.array(GraphicSchema).max(24).default([]),
  soundEffects: z.array(z.object({ at: z.number().nonnegative(), kind: SoundEffectKindSchema })).max(16).default([]),
  /** Recurring characters, referenced by `character` elements (`asset` = id). Missing on older plans. */
  cast: z.array(CastMemberSchema).max(4).optional(),
});
export type StudioPlan = z.infer<typeof StudioPlanSchema>;

/** One consolidated response from the planning provider. Graphics are compact nodes, compiled before storage. */
export const StudioProviderSceneSchema = z.object({
  id: z.string().regex(/^[A-Za-z0-9_-]{1,32}$/),
  title: z.string().max(120),
  /** May be empty (a silent scene), for example when the video has no narration. */
  spokenText: z.string().max(800),
  purpose: z.string().max(200),
  durationSec: z.number(),
  sourceRefs: z.array(z.string().max(128)).max(8),
  graphic: AiStudioGraphicWireSchema.nullable(),
});
export type StudioProviderScene = z.infer<typeof StudioProviderSceneSchema>;

export const StudioProviderPlanSchema = z.object({
  title: z.string().max(160),
  language: ResolvedLanguageSchema,
  interpretation: z.string().max(2_000),
  direction: z.string().max(2_000),
  scenes: z.array(StudioProviderSceneSchema).min(1).max(12),
  music: z.boolean(),
  soundEffects: z.array(z.object({ at: z.number(), kind: SoundEffectKindSchema })).max(12),
  /** Recurring characters. Older provider outputs have none. */
  cast: z.array(AiCastWireSchema).max(4).optional(),
});
export type StudioProviderPlan = z.infer<typeof StudioProviderPlanSchema>;

export const IntelligenceProfileSchema = z.enum(['economy', 'balanced', 'quality']);
export type IntelligenceProfile = z.infer<typeof IntelligenceProfileSchema>;

export interface IntelligenceBudget {
  id: IntelligenceProfile;
  label: string;
  /** Hard ceiling for this profile. The job also respects the app-wide maximum. */
  maxCalls: number;
  review: boolean;
  repair: boolean;
  guidance: string;
}

/** Call budgets for studio jobs. Footage jobs keep the app-wide maximum and are not changed here. */
export function intelligenceBudget(profile: IntelligenceProfile): IntelligenceBudget {
  if (profile === 'economy') {
    return {
      id: profile,
      label: 'Economy',
      maxCalls: 1,
      review: false,
      repair: false,
      guidance: 'Economy. One consolidated plan only. Use at most 4 illustrated scenes. No separate review call is available.',
    };
  }
  if (profile === 'quality') {
    return {
      id: profile,
      label: 'Studio Quality',
      maxCalls: 4,
      review: true,
      repair: true,
      guidance:
        'Studio Quality. The ceiling is still four calls: one plan, one review, one localized repair if needed, and one verification. Use a distinct illustrated scene for each idea the source supports, up to 8. Prefer diagrams, flows, plots and labeled relationships.',
    };
  }
  return {
    id: 'balanced',
    label: 'Balanced',
    maxCalls: 4,
    review: true,
    repair: true,
    guidance:
      'Balanced. One consolidated plan, then a review of rendered scenes, a localized repair if needed, and one verification. Use illustrated scenes for the ideas that need a picture, typically 4 to 6.',
  };
}

/** The smaller of the profile ceiling and the app setting. A refused call is not included. */
export function studioCallCap(profile: IntelligenceProfile, appMax: number): number {
  return Math.max(1, Math.min(intelligenceBudget(profile).maxCalls, Math.floor(appMax)));
}

export const StudioTimingsSchema = z.object({
  durationSec: z.number().positive(),
  scenes: z.array(z.object({ id: SceneId, startSec: z.number().nonnegative(), endSec: z.number().positive() })),
  // Each synthesized segment has its own cached path and measured duration. A recording is one span.
  narration: z.array(z.object({ src: z.string(), startSec: z.number().nonnegative(), durationSec: z.number().positive() })),
});
export type StudioTimings = z.infer<typeof StudioTimingsSchema>;

export interface StudioStateDto {
  brief: StudioBrief | null;
  assets: StudioAsset[];
}

export interface StudioPlanDto {
  plan: StudioPlan;
  timings: StudioTimings | null;
}

export type { OperationId };
