import { z } from 'zod';
import { GenerationSettingsSchema, type GenerationSettings, type AppSettings } from './settings';
import type { MediaProbe } from './media';
import type { ErrorInfo, JobKind, JobStatus, StageName, StageStatus } from './stages';
import type { PlanValidationReport, RenderValidationReport } from './plan';

export const ProjectStatusSchema = z.enum([
  'draft',
  'ready',
  'processing',
  'awaiting_input',
  'completed',
  'failed',
  'cancelled',
]);
export type ProjectStatus = z.infer<typeof ProjectStatusSchema>;

export const CreateProjectSchema = z.object({
  name: z.string().trim().min(1).max(120),
  instructions: z.string().max(5000).default(''),
  settings: GenerationSettingsSchema.partial().default({}),
});
export type CreateProject = z.input<typeof CreateProjectSchema>;

export const UpdateProjectSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  instructions: z.string().max(5000).optional(),
  settings: GenerationSettingsSchema.partial().optional(),
});
export type UpdateProject = z.infer<typeof UpdateProjectSchema>;

export const GenerateRequestSchema = z.object({
  instructions: z.string().max(5000).optional(),
  settings: GenerationSettingsSchema.partial().optional(),
  /** Force a fresh AI plan even when an identical cached plan exists. */
  regeneratePlan: z.boolean().default(false),
});
export type GenerateRequest = z.input<typeof GenerateRequestSchema>;

export const RevisionRequestSchema = z.object({
  instructions: z.string().trim().min(3).max(3000),
  baseVersionId: z.string().uuid().optional(),
});
export type RevisionRequest = z.infer<typeof RevisionRequestSchema>;

export const PlanOverrideRequestSchema = z.object({
  plan: z.unknown(),
  baseVersionId: z.string().uuid().optional(),
  note: z.string().max(300).optional(),
});
export type PlanOverrideRequest = z.infer<typeof PlanOverrideRequestSchema>;

export const ArtifactNameSchema = z.enum([
  'final.mp4',
  'preview.mp4',
  'captions.srt',
  'transcript.json',
  'edit-plan.json',
  'studio-plan.json',
  'studio-sections.json',
  'studio-timings.json',
  'validation-report.json',
  'thumbnail.png',
  'timeline.json',
  'base.mp4',
]);
export type ArtifactName = z.infer<typeof ArtifactNameSchema>;

export const ProjectMediaKindSchema = z.enum(['source', 'normalized', 'thumbnail']);
export type ProjectMediaKind = z.infer<typeof ProjectMediaKindSchema>;

export interface SourceMediaDto {
  id: string;
  originalFilename: string;
  sizeBytes: number;
  sha256: string;
  probe: MediaProbe | null;
  createdAt: string;
}

export interface ArtifactDto {
  name: ArtifactName;
  sizeBytes: number;
  url: string;
}

export interface VersionDto {
  id: string;
  projectId: string;
  number: number;
  parentVersionId: string | null;
  label: string;
  revisionInstructions: string | null;
  status: JobStatus | 'draft';
  settings: GenerationSettings;
  planId: string | null;
  transcriptId: string | null;
  durationSec: number | null;
  artifacts: ArtifactDto[];
  stills: string[];
  createdAt: string;
}

export interface StageDto {
  id: string;
  name: StageName;
  label: string;
  order: number;
  status: StageStatus;
  progress: number;
  cached: boolean;
  attempts: number;
  error: ErrorInfo | null;
  startedAt: string | null;
  finishedAt: string | null;
  summary: string | null;
}

export type QualityState = 'processing' | 'passed' | 'unavailable' | 'unresolved' | 'repair_failed' | 'failed' | 'verified' | 'unverified';

export interface JobQualityDto {
  state: QualityState;
  /** Technical render success and editorial review are separate. */
  label: string;
  summary: string | null;
  findings: { severity: string; description: string; timestampSec: number | null; targetId: string | null; repairable: boolean }[];
  coverage: { graphics: number; reviewed: number; complete: boolean; note: string } | null;
  repair: { attempted: boolean; applied: boolean; outcome: string } | null;
}

export interface JobDto {
  id: string;
  projectId: string;
  versionId: string;
  kind: JobKind;
  status: JobStatus;
  progress: number;
  currentStage: StageName | null;
  error: ErrorInfo | null;
  attempts: number;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  stages: StageDto[];
  quality: JobQualityDto | null;
}

export interface ProjectSummaryDto {
  id: string;
  name: string;
  status: ProjectStatus;
  thumbnailUrl: string | null;
  durationSec: number | null;
  versionCount: number;
  latestJob: Pick<JobDto, 'id' | 'status' | 'progress' | 'currentStage'> | null;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectDetailDto extends ProjectSummaryDto {
  instructions: string;
  settings: GenerationSettings;
  source: SourceMediaDto | null;
  versions: VersionDto[];
  currentVersionId: string | null;
  jobs: JobDto[];
}

export interface TranscriptDto {
  id: string;
  projectId: string;
  origin: 'whisper' | 'script' | 'user';
  createdAt: string;
  data: import('./transcript').TranscriptData;
}

export interface EditingPlanDto {
  id: string;
  versionId: string;
  provider: string;
  model: string | null;
  plan: import('./plan').AiEditPlan;
  report: PlanValidationReport;
  createdAt: string;
}

export interface ManualPlanRequestDto {
  prompt: string;
  schema: unknown;
}

export interface HealthCheck {
  id: string;
  label: string;
  status: 'ok' | 'warning' | 'error';
  detail: string;
  hint: string | null;
}

export interface HealthReport {
  ok: boolean;
  checks: HealthCheck[];
  provider: ProviderHealthDto;
  generatedAt: string;
}

export interface ProviderHealthDto {
  id: string;
  available: boolean;
  authenticated: boolean;
  authMode: 'chatgpt' | 'api-key' | 'none' | 'unknown';
  version: string | null;
  detail: string;
}

export type SettingsDto = AppSettings;

export type JobEvent =
  | { type: 'snapshot'; job: JobDto }
  | { type: 'job'; job: JobDto }
  | { type: 'log'; at: string; level: 'info' | 'warn' | 'error' | 'debug'; stage: StageName | null; message: string };

export interface RenderReportDto {
  validation: RenderValidationReport | null;
}
