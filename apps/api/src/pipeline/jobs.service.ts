import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { appendFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Subject, filter, interval, map, merge, Observable, from } from 'rxjs';
import type { DataSource } from 'typeorm';
import { In } from 'typeorm';
import {
  STAGES,
  STAGE_NAMES,
  type JobDto,
  type JobEvent,
  type JobKind,
  type JobQualityDto,
  type StageDto,
  type StageName,
} from '@vf/contracts';
import { qualityLabel, type QualityState } from '@vf/video-engine';
import { AiProviderError } from '@vf/ai-provider';
import {
  ProcessingStageEntity,
  ProjectEntity,
  RenderJobEntity,
  SourceMediaEntity,
  VideoVersionEntity,
} from '../entities';
import { CancelledError, StageError, toErrorInfo } from '../common/errors';
import { hashObject } from '../common/hash';
import { WorkspaceService } from '../common/workspace.service';
import { SettingsService } from '../settings/settings.service';
import { UsageService } from '../usage/usage.service';
import { STAGE_DEFINITIONS } from './stages';
import { initialCallCount } from './ai-session';
import { runStudioJob } from './studio-run';
import type { StageContext, StageResult } from './types';

const STAGE_META = new Map(STAGES.map((s, i) => [s.name, { ...s, order: i }]));

/** Older jobs stored only a finding count. The job log still records a rejected repair. */
export function repairOutcomeFromLog(text: string): string | null {
  const line = text.split('\n').find((entry) => entry.includes('Repair was not applied'));
  if (!line) return null;
  try {
    const message = String((JSON.parse(line) as { message?: string }).message ?? '');
    const detail = message.replace(/^Repair was not applied:\s*/, '').replace(/\s+/g, ' ').trim();
    return detail ? detail.slice(0, 240) : 'Repair was not applied.';
  } catch {
    return 'Repair was not applied.';
  }
}

function qualityForJob(
  status: string,
  rows: { name: string; summary: string | null; outputs: Record<string, unknown> | null }[],
  legacy?: { findings: JobQualityDto['findings']; repairOutcome: string | null },
): JobQualityDto | null {
  if (status === 'queued' || status === 'running') return { state: 'processing', label: qualityLabel('processing'), summary: null, findings: [], coverage: null, repair: null };
  if (status === 'failed') return { state: 'failed', label: qualityLabel('failed'), summary: null, findings: [], coverage: null, repair: null };
  const review = rows.find((r) => r.name === 'quality_review') ?? rows.find((r) => r.name === 'studio_review');
  const stored = review?.outputs?.quality as JobQualityDto | undefined;
  if (stored?.state && stored.label) return stored;
  if (status !== 'succeeded' || !review?.outputs) return null;
  const outputs = review.outputs as { skipped?: string; compliant?: boolean; findings?: number; repaired?: boolean; framesSent?: number };
  const blocking = typeof outputs.findings === 'number' ? outputs.findings : 0;
  const repairFailed = !!legacy?.repairOutcome && !outputs.repaired;
  const state: QualityState = outputs.skipped
    ? 'unavailable'
    : repairFailed
      ? 'repair_failed'
      : outputs.compliant && blocking === 0
        ? 'passed'
        : 'unresolved';
  return {
    state,
    label: qualityLabel(state),
    summary: review.summary,
    findings: legacy?.findings ?? [],
    coverage: outputs.framesSent ? { graphics: 0, reviewed: 0, complete: false, note: `${outputs.framesSent} frames were sent. Per-graphic coverage was not recorded for this version.` } : null,
    repair: {
      attempted: !!outputs.repaired || repairFailed,
      applied: !!outputs.repaired,
      outcome: legacy?.repairOutcome ?? (outputs.repaired ? 'A repaired plan was applied.' : 'No repaired plan was applied.'),
    },
  };
}
const ACTIVE_JOB_STATUSES = ['queued', 'running'] as const;

const VIDEO_STAGE_NAMES = STAGE_NAMES.filter((name) => !name.startsWith('studio_'));

export function stagesForKind(kind: JobKind): StageName[] {
  if (kind === 'studio') return STAGE_NAMES.filter((name) => name.startsWith('studio_'));
  if (kind === 'transcribe') return VIDEO_STAGE_NAMES.slice(0, VIDEO_STAGE_NAMES.indexOf('detect_silence') + 1);
  return [...VIDEO_STAGE_NAMES];
}

interface ActiveJob {
  jobId: string;
  controller: AbortController;
}

@Injectable()
export class JobsService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('Jobs');
  private readonly queue: string[] = [];
  private active: ActiveJob | null = null;
  private pumping = false;
  private readonly events = new Subject<{ jobId: string; event: JobEvent }>();
  apiOrigin = 'http://127.0.0.1:4317';

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly ws: WorkspaceService,
    private readonly settings: SettingsService,
    private readonly usage: UsageService,
  ) {}

  private get jobs() {
    return this.db.getRepository(RenderJobEntity);
  }
  private get stages() {
    return this.db.getRepository(ProcessingStageEntity);
  }

  async onApplicationBootstrap() {
    const app = await this.settings.get();
    const interrupted = await this.jobs.find({ where: { status: In([...ACTIVE_JOB_STATUSES]) }, order: { createdAt: 'ASC' } });
    for (const job of interrupted) {
      await this.stages.update({ jobId: job.id, status: 'running' }, { status: 'pending', progress: 0 });
      if (app.autoResumeInterruptedJobs) {
        job.status = 'queued';
        await this.jobs.save(job);
        await this.log(job, null, 'warn', 'Server restarted; job re-queued. Completed stages will be reused from cache.');
        this.queue.push(job.id);
      } else {
        job.status = 'failed';
        job.error = { code: 'INTERRUPTED', message: 'The server stopped while this job was running.', hint: 'Press Retry to resume from the last completed stage.', retryable: true };
        job.finishedAt = new Date();
        await this.jobs.save(job);
        await this.syncStatuses(job);
      }
    }
    if (interrupted.length) this.logger.log(`Recovered ${interrupted.length} interrupted job(s)`);
    void this.pump();
  }

  onApplicationShutdown() {
    this.active?.controller.abort();
  }

  async enqueue(projectId: string, versionId: string, kind: JobKind): Promise<RenderJobEntity> {
    const existing = await this.jobs.findOne({ where: { versionId, status: In([...ACTIVE_JOB_STATUSES, 'awaiting_input']) } });
    if (existing && existing.status !== 'awaiting_input') return existing;
    if (existing) await this.cancel(existing.id);
    const job = this.jobs.create({
      id: randomUUID(),
      projectId,
      versionId,
      kind,
      status: 'queued',
      progress: 0,
      currentStage: null,
      error: null,
      attempts: 0,
      startedAt: null,
      finishedAt: null,
    });
    await this.jobs.save(job);
    await this.stages.save(stagesForKind(kind).map((name) => this.newStageRow(job, name)));
    await this.syncStatuses(job);
    this.queue.push(job.id);
    await this.emitJob(job.id);
    void this.pump();
    return job;
  }

  private newStageRow(job: RenderJobEntity, name: StageName): ProcessingStageEntity {
    return this.stages.create({
      id: randomUUID(),
      jobId: job.id,
      projectId: job.projectId,
      versionId: job.versionId,
      name,
      order: STAGE_META.get(name)!.order,
      status: 'pending',
      progress: 0,
      inputHash: null,
      inputs: null,
      outputs: null,
      error: null,
      cached: false,
      attempts: 0,
      summary: null,
      startedAt: null,
      finishedAt: null,
    });
  }

  /** Jobs created by an older pipeline version may lack newly added stages. */
  private async ensureStageRows(job: RenderJobEntity): Promise<ProcessingStageEntity[]> {
    const rows = await this.stages.find({ where: { jobId: job.id } });
    const known = new Set(rows.map((r) => r.name));
    const missing = stagesForKind(job.kind).filter((n) => !known.has(n)).map((n) => this.newStageRow(job, n));
    const stale = rows.filter((r) => STAGE_META.has(r.name) && r.order !== STAGE_META.get(r.name)!.order);
    for (const r of stale) r.order = STAGE_META.get(r.name)!.order;
    if (missing.length || stale.length) await this.stages.save([...missing, ...stale]);
    return [...rows, ...missing].filter((r) => STAGE_META.has(r.name)).sort((a, b) => a.order - b.order);
  }

  async cancel(jobId: string): Promise<RenderJobEntity | null> {
    const job = await this.jobs.findOneBy({ id: jobId });
    if (!job) return null;
    if (this.active?.jobId === jobId) {
      await this.log(job, null, 'warn', 'Cancellation requested…');
      this.active.controller.abort();
      return job;
    }
    if (['queued', 'awaiting_input', 'failed'].includes(job.status)) {
      const idx = this.queue.indexOf(jobId);
      if (idx >= 0) this.queue.splice(idx, 1);
      job.status = 'cancelled';
      job.finishedAt = new Date();
      await this.jobs.save(job);
      await this.stages.update({ jobId, status: In(['pending', 'awaiting_input', 'running']) }, { status: 'cancelled' });
      await this.syncStatuses(job);
      await this.emitJob(jobId);
    }
    return job;
  }

  async retry(jobId: string): Promise<RenderJobEntity | null> {
    const job = await this.jobs.findOneBy({ id: jobId });
    if (!job) return null;
    if (job.status === 'running' || job.status === 'queued') return job;
    await this.stages.update({ jobId, status: In(['failed', 'cancelled', 'awaiting_input', 'skipped']) }, { status: 'pending', progress: 0, error: null });
    job.status = 'queued';
    job.error = null;
    job.finishedAt = null;
    await this.jobs.save(job);
    await this.syncStatuses(job);
    await this.log(job, null, 'info', 'Retry requested; completed stages will be reused.');
    this.queue.push(job.id);
    await this.emitJob(job.id);
    void this.pump();
    return job;
  }

  isActive(jobId: string) {
    return this.active?.jobId === jobId;
  }

  // ── Events ────────────────────────────────────────────────────────────────
  stream(jobId: string): Observable<{ data: JobEvent }> {
    const snapshot = from(this.dto(jobId)).pipe(
      filter((j): j is JobDto => !!j),
      map((job) => ({ data: { type: 'snapshot', job } as JobEvent })),
    );
    const live = this.events.pipe(
      filter((e) => e.jobId === jobId),
      map((e) => ({ data: e.event })),
    );
    const ping = interval(15_000).pipe(map(() => ({ data: { type: 'log', at: new Date().toISOString(), level: 'debug', stage: null, message: 'heartbeat' } as JobEvent })));
    return merge(snapshot, live, ping);
  }

  async readLogs(job: RenderJobEntity, limit = 2000): Promise<Extract<JobEvent, { type: 'log' }>[]> {
    const file = this.ws.jobLog(job.projectId, job.id);
    if (!existsSync(file)) return [];
    const lines = (await readFile(file, 'utf8')).trim().split('\n').filter(Boolean).slice(-limit);
    return lines.flatMap((l) => {
      try {
        return [JSON.parse(l) as Extract<JobEvent, { type: 'log' }>];
      } catch {
        return [];
      }
    });
  }

  private async log(job: RenderJobEntity, stage: StageName | null, level: 'info' | 'warn' | 'error' | 'debug', message: string) {
    const event: Extract<JobEvent, { type: 'log' }> = { type: 'log', at: new Date().toISOString(), level, stage, message: message.slice(0, 4000) };
    const file = this.ws.jobLog(job.projectId, job.id);
    await mkdir(path.dirname(file), { recursive: true });
    await appendFile(file, JSON.stringify(event) + '\n');
    this.events.next({ jobId: job.id, event });
    if (level !== 'debug') this.logger.log(`[${job.id.slice(0, 8)}${stage ? `/${stage}` : ''}] ${message.split('\n')[0].slice(0, 200)}`);
  }

  async dto(jobId: string): Promise<JobDto | null> {
    const job = await this.jobs.findOneBy({ id: jobId });
    if (!job) return null;
    const rows = await this.stages.find({ where: { jobId }, order: { order: 'ASC' } });
    return this.toDto(job, rows);
  }

  /** Findings and a rejected repair from a job that finished before quality was stored on the stage. */
  private legacyReview(job: RenderJobEntity, rows: ProcessingStageEntity[]): { findings: JobQualityDto['findings']; repairOutcome: string | null } | undefined {
    const review = rows.find((r) => r.name === 'quality_review');
    if (!review?.inputHash || review.outputs?.quality) return undefined;
    let findings: JobQualityDto['findings'] = [];
    const file = path.join(this.ws.stageDir(job.projectId, 'quality_review', review.inputHash), 'review.json');
    if (existsSync(file)) {
      try {
        const raw = JSON.parse(readFileSync(file, 'utf8')) as { findings?: { severity?: string; description?: string; timestampSec?: number | null; sceneId?: string | null; repairable?: boolean }[] };
        findings = (raw.findings ?? []).slice(0, 12).map((f) => ({
          severity: f.severity ?? 'warning',
          description: (f.description ?? '').slice(0, 400),
          timestampSec: typeof f.timestampSec === 'number' ? f.timestampSec : null,
          targetId: f.sceneId ?? null,
          repairable: f.repairable !== false,
        }));
      } catch {
        findings = [];
      }
    }
    const logFile = this.ws.jobLog(job.projectId, job.id);
    const repairOutcome = existsSync(logFile) ? repairOutcomeFromLog(readFileSync(logFile, 'utf8')) : null;
    return { findings, repairOutcome };
  }

  toDto(job: RenderJobEntity, rows: ProcessingStageEntity[]): JobDto {
    return {
      id: job.id,
      projectId: job.projectId,
      versionId: job.versionId,
      kind: job.kind,
      status: job.status,
      progress: job.progress,
      currentStage: job.currentStage,
      error: job.error,
      attempts: job.attempts,
      createdAt: job.createdAt.toISOString(),
      startedAt: job.startedAt?.toISOString() ?? null,
      finishedAt: job.finishedAt?.toISOString() ?? null,
      stages: rows.map(
        (r): StageDto => ({
          id: r.id,
          name: r.name,
          label: STAGE_META.get(r.name)?.label ?? r.name,
          order: r.order,
          status: r.status,
          progress: r.progress,
          cached: r.cached,
          attempts: r.attempts,
          error: r.error,
          startedAt: r.startedAt?.toISOString() ?? null,
          finishedAt: r.finishedAt?.toISOString() ?? null,
          summary: r.summary,
        }),
      ),
      quality: qualityForJob(job.status, rows, this.legacyReview(job, rows)),
    };
  }

  private async emitJob(jobId: string) {
    const job = await this.dto(jobId);
    if (job) this.events.next({ jobId, event: { type: 'job', job } });
  }

  private async syncStatuses(job: RenderJobEntity) {
    await this.db.getRepository(VideoVersionEntity).update(job.versionId, { status: job.status });
    const projectStatus =
      job.status === 'queued' || job.status === 'running'
        ? 'processing'
        : job.status === 'succeeded'
          ? job.kind === 'transcribe'
            ? 'ready'
            : 'completed'
          : job.status;
    await this.db.getRepository(ProjectEntity).update(job.projectId, { status: projectStatus });
  }

  // ── Execution ─────────────────────────────────────────────────────────────
  private async pump() {
    if (this.pumping) return;
    this.pumping = true;
    try {
      while (this.queue.length) {
        const jobId = this.queue.shift()!;
        try {
          await this.execute(jobId);
        } catch (err) {
          this.logger.error(`Job ${jobId} crashed: ${(err as Error).stack}`);
          const job = await this.jobs.findOneBy({ id: jobId });
          if (job && (job.status === 'running' || job.status === 'queued')) {
            job.status = 'failed';
            job.error = toErrorInfo(err);
            job.finishedAt = new Date();
            await this.jobs.save(job);
            await this.syncStatuses(job);
          }
        }
      }
    } finally {
      this.pumping = false;
    }
  }

  private async execute(jobId: string) {
    const job = await this.jobs.findOneBy({ id: jobId });
    if (!job || job.status !== 'queued') return;
    const project = await this.db.getRepository(ProjectEntity).findOneBy({ id: job.projectId });
    const version = await this.db.getRepository(VideoVersionEntity).findOneBy({ id: job.versionId });
    const source = await this.db.getRepository(SourceMediaEntity).findOne({ where: { projectId: job.projectId }, order: { createdAt: 'DESC' } });
    const controller = new AbortController();
    this.active = { jobId, controller };
    job.status = 'running';
    job.attempts += 1;
    job.startedAt = job.startedAt ?? new Date();
    job.error = null;
    await this.jobs.save(job);
    await this.syncStatuses(job);
    await this.emitJob(jobId);

    const rows = await this.ensureStageRows(job);
    // Attempts are recorded per job, so a retry keeps spending the same budget.
    const callsSoFar = await initialCallCount(this.usage, job.id);
    if (callsSoFar) await this.log(job, null, 'info', `This job already made ${callsSoFar} AI call${callsSoFar === 1 ? '' : 's'}. They count toward its budget.`);
    const weights = new Map(rows.map((r) => [r.name, STAGE_META.get(r.name)!.weight]));
    const totalWeight = [...weights.values()].reduce((a, b) => a + b, 0);
    const results = new Map<StageName, StageResult>();
    const done = ['succeeded', 'cached', 'skipped'];
    const computeProgress = () => rows.reduce((sum, r) => sum + (weights.get(r.name) ?? 0) * (done.includes(r.status) ? 1 : r.progress), 0) / totalWeight;

    try {
      if (!project || !version) throw new StageError('NOT_FOUND', 'Project or version is missing.');
      if (job.kind === 'studio') {
        await runStudioJob({
          job,
          project,
          version,
          rows,
          signal: controller.signal,
          db: this.db,
          ws: this.ws,
          settings: this.settings,
          apiOrigin: this.apiOrigin,
          usage: this.usage,
          aiCalls: { n: callsSoFar },
          log: (stage, level, message) => this.log(job, stage, level, message),
          saveStage: async (row) => {
            await this.stages.save(row);
          },
          saveJob: async () => {
            await this.jobs.save(job);
            await this.emitJob(jobId);
          },
          computeProgress,
          setProgress: (value) => {
            job.progress = value;
          },
        });
      } else {
      if (!source) throw new StageError('NOT_FOUND', 'Project, version or source media is missing.');
      const app = await this.settings.get();
      const tools = await this.settings.mediaTools();
      let current: ProcessingStageEntity | null = null;
      let lastSave = 0;
      const ctx: StageContext = {
        job,
        project,
        version,
        source,
        settings: version.settings,
        app,
        tools,
        signal: controller.signal,
        db: this.db,
        ws: this.ws,
        settingsService: this.settings,
        apiOrigin: this.apiOrigin,
        aiCalls: { n: callsSoFar },
        usage: this.usage,
        log: (level, message) => void this.log(job, current?.name ?? null, level, message),
        progress: (f) => {
          if (!current) return;
          current.progress = Math.max(0, Math.min(1, f));
          const now = Date.now();
          if (now - lastSave > 700) {
            lastSave = now;
            job.progress = computeProgress();
            void this.stages.update(current.id, { progress: current.progress }).then(() => this.jobs.update(job.id, { progress: job.progress })).then(() => this.emitJob(jobId));
          }
        },
        upstream: <T>(name: StageName) => {
          const r = results.get(name);
          if (!r) throw new StageError('MISSING_UPSTREAM', `Stage "${name}" has not completed.`);
          return r as StageResult<T>;
        },
      };

      let index = 0;
      let reruns = 0;
      while (index < rows.length) {
        const row = rows[index]!;
        const def = STAGE_DEFINITIONS.find((d) => d.name === row.name)!;
        current = row;
        if (controller.signal.aborted) throw new CancelledError();
        const inputs = { stageVersion: def.version, ...(await def.inputs(ctx)) };
        const hash = hashObject(inputs, 16);
        const dir = this.ws.stageDir(project.id, def.name, hash);
        const marker = path.join(dir, 'stage.json');
        let outputs: Record<string, unknown> | null = null;
        let cached = false;
        if (existsSync(marker)) {
          try {
            const saved = JSON.parse(await readFile(marker, 'utf8')) as { outputs: Record<string, unknown> };
            if (!def.verify || def.verify(saved.outputs, dir)) {
              outputs = saved.outputs;
              cached = true;
            }
          } catch {
            outputs = null;
          }
        }
        job.currentStage = def.name;
        if (!cached) {
          row.status = 'running';
          row.progress = 0;
          row.attempts += 1;
          row.startedAt = new Date();
          row.error = null;
          row.inputHash = hash;
          row.inputs = inputs;
          await this.stages.save(row);
          await this.jobs.save(job);
          await this.emitJob(jobId);
          await this.log(job, def.name, 'info', `▶ ${STAGE_META.get(def.name)!.label}`);
          await mkdir(dir, { recursive: true });
          const started = Date.now();
          outputs = await def.run(ctx, dir);
          if (controller.signal.aborted) throw new CancelledError();
          const tmp = `${marker}.tmp`;
          await writeFile(tmp, JSON.stringify({ stage: def.name, hash, inputs, outputs, finishedAt: new Date().toISOString() }, null, 2));
          await rename(tmp, marker);
          await this.log(job, def.name, 'info', `✓ ${STAGE_META.get(def.name)!.label} (${((Date.now() - started) / 1000).toFixed(1)}s)`);
        } else {
          await this.log(job, def.name, 'info', `↺ ${STAGE_META.get(def.name)!.label} — reused cached result`);
        }
        const result: StageResult = { hash, dir, outputs: outputs! };
        results.set(def.name, result);
        await def.apply?.(ctx, result);
        row.status = outputs?.skipped ? 'skipped' : cached ? 'cached' : 'succeeded';
        row.cached = cached;
        row.progress = 1;
        row.inputHash = hash;
        row.inputs = inputs;
        row.outputs = outputs;
        row.summary = def.summary?.(outputs as never)?.slice(0, 300) ?? null;
        row.startedAt = row.startedAt ?? new Date();
        row.finishedAt = new Date();
        await this.stages.save(row);
        job.progress = computeProgress();
        await this.jobs.save(job);
        await this.emitJob(jobId);
        const jump = reruns < 1 && typeof outputs?.rerunFrom === 'string' ? outputs.rerunFrom : null;
        if (jump) {
          const target = rows.findIndex((r) => r.name === jump);
          if (target >= 0 && target <= index) {
            reruns += 1;
            await this.log(job, def.name, 'info', `Applying one repair. Rebuilding from ${jump}.`);
            for (let k = target; k <= index; k++) {
              const earlier = rows[k]!;
              earlier.status = 'pending';
              earlier.progress = 0;
              earlier.cached = false;
              earlier.outputs = null;
              earlier.summary = null;
              earlier.finishedAt = null;
              results.delete(earlier.name);
            }
            await this.stages.save(rows.slice(target, index + 1));
            index = target;
            continue;
          }
        }
        index += 1;
      }
      }
      job.status = 'succeeded';
      job.progress = 1;
      job.currentStage = null;
      job.finishedAt = new Date();
      await this.jobs.save(job);
      await this.log(job, null, 'info', 'Job completed successfully.');
    } catch (err) {
      const aborted = controller.signal.aborted;
      const manual = err instanceof AiProviderError && err.code === 'MANUAL_INPUT_REQUIRED';
      const info = aborted ? toErrorInfo(new CancelledError()) : toErrorInfo(err);
      const row = rows.find((r) => r.name === job.currentStage) ?? null;
      if (row && !done.includes(row.status)) {
        row.status = aborted ? 'cancelled' : manual ? 'awaiting_input' : 'failed';
        row.error = info;
        row.finishedAt = new Date();
        await this.stages.save(row);
      }
      job.status = aborted ? 'cancelled' : manual ? 'awaiting_input' : 'failed';
      job.error = info;
      job.finishedAt = new Date();
      await this.jobs.save(job);
      await this.log(job, job.currentStage, aborted ? 'warn' : manual ? 'info' : 'error', aborted ? 'Job cancelled.' : `${info.message}${info.hint ? `\nHint: ${info.hint}` : ''}`);
      if (!aborted && !manual && !(err instanceof StageError) && !(err instanceof AiProviderError)) {
        this.logger.error((err as Error).stack ?? String(err));
      }
    } finally {
      this.active = null;
      await this.syncStatuses(job);
      await this.emitJob(jobId);
    }
  }
}
