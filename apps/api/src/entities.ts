import { Column, CreateDateColumn, Entity, Index, PrimaryColumn, UpdateDateColumn, type ValueTransformer } from 'typeorm';
import { GenerationSettingsSchema } from '@vf/contracts';
import type {
  AiEditPlan,
  AppSettings,
  ErrorInfo,
  GenerationSettings,
  JobKind,
  JobStatus,
  MediaProbe,
  PlanValidationReport,
  ProjectStatus,
  StageName,
  StageStatus,
  TranscriptData,
} from '@vf/contracts';

/** Rows written by older versions are upgraded to the current settings shape on read. */
const generationSettings: ValueTransformer = {
  to: (v: GenerationSettings) => v,
  from: (v: unknown) => {
    const parsed = GenerationSettingsSchema.safeParse(v ?? {});
    return parsed.success ? parsed.data : GenerationSettingsSchema.parse({});
  },
};

@Entity('projects')
export class ProjectEntity {
  @PrimaryColumn('varchar', { length: 36 }) id: string;
  @Column('varchar', { length: 120 }) name: string;
  @Column('varchar', { length: 20 }) status: ProjectStatus;
  @Column('text', { default: '' }) instructions: string;
  @Column('simple-json', { transformer: generationSettings }) settings: GenerationSettings;
  @Column('varchar', { length: 36, nullable: true }) currentVersionId: string | null;
  @Column('varchar', { length: 512, nullable: true }) thumbnailPath: string | null;
  @CreateDateColumn() createdAt: Date;
  @UpdateDateColumn() updatedAt: Date;
}

@Entity('source_media')
export class SourceMediaEntity {
  @PrimaryColumn('varchar', { length: 36 }) id: string;
  @Index() @Column('varchar', { length: 36 }) projectId: string;
  @Column('varchar', { length: 255 }) originalFilename: string;
  @Column('varchar', { length: 512 }) storedPath: string;
  @Column('integer') sizeBytes: number;
  @Column('varchar', { length: 64 }) sha256: string;
  @Column('varchar', { length: 100 }) mimeType: string;
  @Column('simple-json', { nullable: true }) probe: MediaProbe | null;
  @CreateDateColumn() createdAt: Date;
}

@Entity('transcripts')
export class TranscriptEntity {
  @PrimaryColumn('varchar', { length: 36 }) id: string;
  @Index() @Column('varchar', { length: 36 }) projectId: string;
  @Column('varchar', { length: 36 }) sourceMediaId: string;
  @Column('varchar', { length: 10 }) origin: 'whisper' | 'script' | 'user';
  @Column('varchar', { length: 36, nullable: true }) parentTranscriptId: string | null;
  @Column('simple-json') data: TranscriptData;
  @CreateDateColumn() createdAt: Date;
}

@Entity('editing_plans')
export class EditingPlanEntity {
  @PrimaryColumn('varchar', { length: 36 }) id: string;
  @Index() @Column('varchar', { length: 36 }) projectId: string;
  @Index() @Column('varchar', { length: 36 }) versionId: string;
  @Column('varchar', { length: 40 }) provider: string;
  @Column('varchar', { length: 100, nullable: true }) model: string | null;
  @Column('simple-json') plan: AiEditPlan;
  @Column('simple-json') report: PlanValidationReport;
  @CreateDateColumn() createdAt: Date;
}

@Entity('video_versions')
export class VideoVersionEntity {
  @PrimaryColumn('varchar', { length: 36 }) id: string;
  @Index() @Column('varchar', { length: 36 }) projectId: string;
  @Column('integer') number: number;
  @Column('varchar', { length: 36, nullable: true }) parentVersionId: string | null;
  @Column('varchar', { length: 200 }) label: string;
  @Column('text', { default: '' }) instructions: string;
  @Column('text', { nullable: true }) revisionInstructions: string | null;
  @Column('simple-json', { transformer: generationSettings }) settings: GenerationSettings;
  @Column('varchar', { length: 36, nullable: true }) transcriptOverrideId: string | null;
  @Column('simple-json', { nullable: true }) planOverride: AiEditPlan | null;
  @Column('varchar', { length: 40, nullable: true }) planNonce: string | null;
  @Column('varchar', { length: 36, nullable: true }) planId: string | null;
  @Column('varchar', { length: 36, nullable: true }) transcriptId: string | null;
  @Column('varchar', { length: 20, default: 'draft' }) status: JobStatus | 'draft';
  @Column('real', { nullable: true }) durationSec: number | null;
  @Column('simple-json', { default: '{}' }) artifacts: Record<string, string>;
  @Column('simple-json', { default: '[]' }) stills: string[];
  @CreateDateColumn() createdAt: Date;
}

@Entity('render_jobs')
export class RenderJobEntity {
  @PrimaryColumn('varchar', { length: 36 }) id: string;
  @Index() @Column('varchar', { length: 36 }) projectId: string;
  @Index() @Column('varchar', { length: 36 }) versionId: string;
  @Column('varchar', { length: 20 }) kind: JobKind;
  @Column('varchar', { length: 20 }) status: JobStatus;
  @Column('real', { default: 0 }) progress: number;
  @Column('varchar', { length: 30, nullable: true }) currentStage: StageName | null;
  @Column('simple-json', { nullable: true }) error: ErrorInfo | null;
  @Column('integer', { default: 0 }) attempts: number;
  @CreateDateColumn() createdAt: Date;
  @Column('datetime', { nullable: true }) startedAt: Date | null;
  @Column('datetime', { nullable: true }) finishedAt: Date | null;
}

@Entity('processing_stages')
export class ProcessingStageEntity {
  @PrimaryColumn('varchar', { length: 36 }) id: string;
  @Index() @Column('varchar', { length: 36 }) jobId: string;
  @Index() @Column('varchar', { length: 36 }) projectId: string;
  @Column('varchar', { length: 36 }) versionId: string;
  @Column('varchar', { length: 30 }) name: StageName;
  @Column('integer') order: number;
  @Column('varchar', { length: 20 }) status: StageStatus;
  @Column('real', { default: 0 }) progress: number;
  @Index() @Column('varchar', { length: 64, nullable: true }) inputHash: string | null;
  @Column('simple-json', { nullable: true }) inputs: Record<string, unknown> | null;
  @Column('simple-json', { nullable: true }) outputs: Record<string, unknown> | null;
  @Column('simple-json', { nullable: true }) error: ErrorInfo | null;
  @Column('boolean', { default: false }) cached: boolean;
  @Column('integer', { default: 0 }) attempts: number;
  @Column('varchar', { length: 300, nullable: true }) summary: string | null;
  @Column('datetime', { nullable: true }) startedAt: Date | null;
  @Column('datetime', { nullable: true }) finishedAt: Date | null;
}

@Entity('generated_assets')
export class GeneratedAssetEntity {
  @PrimaryColumn('varchar', { length: 36 }) id: string;
  @Index() @Column('varchar', { length: 36 }) projectId: string;
  @Index() @Column('varchar', { length: 36 }) versionId: string;
  @Column('varchar', { length: 30 }) stage: StageName;
  @Column('varchar', { length: 30 }) kind: 'motion' | 'music' | 'still' | 'thumbnail' | 'captions' | 'video';
  @Column('varchar', { length: 200 }) name: string;
  @Column('varchar', { length: 512, nullable: true }) path: string | null;
  @Column('simple-json', { nullable: true }) metadata: Record<string, unknown> | null;
  @CreateDateColumn() createdAt: Date;
}

@Entity('ai_invocations')
export class AiInvocationEntity {
  @PrimaryColumn('varchar', { length: 36 }) id: string;
  @Index() @Column('varchar', { length: 36, nullable: true }) projectId: string | null;
  @Index() @Column('varchar', { length: 36, nullable: true }) versionId: string | null;
  @Index() @Column('varchar', { length: 36, nullable: true }) jobId: string | null;
  @Column('varchar', { length: 30 }) stage: string;
  @Column('varchar', { length: 40 }) provider: string;
  @Column('varchar', { length: 100, nullable: true }) model: string | null;
  @Column('varchar', { length: 20, nullable: true }) reasoningEffort: string | null;
  @Column('integer') attempt: number;
  @Index() @Column('datetime') startedAt: Date;
  @Column('datetime') completedAt: Date;
  @Column('integer') durationMs: number;
  @Column('integer', { nullable: true }) inputTokens: number | null;
  @Column('integer', { nullable: true }) cachedInputTokens: number | null;
  @Column('integer', { nullable: true }) outputTokens: number | null;
  @Column('simple-json', { nullable: true }) extra: Record<string, number | null> | null;
  @Column('varchar', { length: 20 }) status: 'success' | 'failure' | 'cancelled' | 'timeout';
  @Column('varchar', { length: 40, nullable: true }) errorCategory: string | null;
  @Column('varchar', { length: 80, nullable: true }) providerSessionId: string | null;
}

@Entity('application_settings')
export class ApplicationSettingsEntity {
  @PrimaryColumn('varchar', { length: 20 }) id: string;
  @Column('simple-json') data: AppSettings;
  @UpdateDateColumn() updatedAt: Date;
}

export const ENTITIES = [
  ProjectEntity,
  SourceMediaEntity,
  TranscriptEntity,
  EditingPlanEntity,
  VideoVersionEntity,
  RenderJobEntity,
  ProcessingStageEntity,
  GeneratedAssetEntity,
  AiInvocationEntity,
  ApplicationSettingsEntity,
];
