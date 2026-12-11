import { z } from 'zod';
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
  voice: z.string().max(100).nullable().default(null),
  rate: z.number().int().min(80).max(280).default(165),
  /** Local planning does not call a model. Provider planning is refused unless a later job is explicitly authorized. */
  planning: z.enum(['local', 'provider']).default('local'),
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
  operations: z.array(z.enum([firstOperation, ...restOperations])).max(OPERATION_IDS.length),
  scenes: z.array(StudioSceneSchema).min(1).max(80),
});
export type StudioPlan = z.infer<typeof StudioPlanSchema>;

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
