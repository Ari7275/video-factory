import type { AppSettings, GenerationSettings, StageName } from '@vf/contracts';
import type { AttemptObservation } from '@vf/ai-provider';
import type { MediaTools } from '@vf/media-processing';
import type { DataSource } from 'typeorm';
import type { ProjectEntity, RenderJobEntity, SourceMediaEntity, VideoVersionEntity } from '../entities';
import type { WorkspaceService } from '../common/workspace.service';
import type { SettingsService } from '../settings/settings.service';

export interface StageResult<T = Record<string, unknown>> {
  hash: string;
  dir: string;
  outputs: T;
}

export interface StageContext {
  job: RenderJobEntity;
  project: ProjectEntity;
  version: VideoVersionEntity;
  source: SourceMediaEntity;
  settings: GenerationSettings;
  app: AppSettings;
  tools: MediaTools;
  signal: AbortSignal;
  db: DataSource;
  ws: WorkspaceService;
  settingsService: SettingsService;
  /** Base URL of this API, reachable by the local renderer. */
  apiOrigin: string;
  /** Shared count of real AI attempts for this job, including retries and repair. */
  aiCalls: { n: number };
  usage: {
    guardQuota(): Promise<void>;
    record(input: AttemptObservation & {
      projectId: string | null;
      versionId: string | null;
      jobId: string | null;
      stage: string;
      provider: string;
      model: string | null;
      reasoningEffort: string | null;
    }): Promise<void>;
  };
  log(level: 'info' | 'warn' | 'error' | 'debug', message: string): void;
  progress(fraction: number): void;
  upstream<T = Record<string, unknown>>(name: StageName): StageResult<T>;
}

export interface StageDefinition<T = Record<string, unknown>> {
  name: StageName;
  /** Bump when the stage's logic changes so cached results are invalidated. */
  version: number;
  inputs(ctx: StageContext): Promise<Record<string, unknown>> | Record<string, unknown>;
  run(ctx: StageContext, dir: string): Promise<T>;
  /** Confirms cached outputs are still usable (files present). */
  verify?(outputs: T, dir: string): boolean;
  /** Links results to the current version/project; runs for fresh and cached results alike. */
  apply?(ctx: StageContext, result: StageResult<T>): Promise<void>;
  summary?(outputs: T): string;
}
