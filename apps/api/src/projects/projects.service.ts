import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { randomUUID } from 'node:crypto';
import { existsSync, statSync } from 'node:fs';
import { mkdir, readFile, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import type { DataSource } from 'typeorm';
import { In } from 'typeorm';
import {
  AiEditPlanSchema,
  ArtifactNameSchema,
  GenerationSettingsSchema,
  SUPPORTED_UPLOAD_EXTENSIONS,
  type AiEditPlan,
  type CreateProject,
  type EditingPlanDto,
  type GenerateRequest,
  type GenerationSettings,
  type JobKind,
  type ManualPlanRequestDto,
  type ProjectDetailDto,
  type ProjectSummaryDto,
  type TranscriptDto,
  type TranscriptUpdate,
  type UpdateProject,
  type VersionDto,
} from '@vf/contracts';
import { ManualJsonProvider } from '@vf/ai-provider';
import { extractFrame, probeMedia, validateProbe } from '@vf/media-processing';
import { buildSegments } from '@vf/transcription';
import { planJsonSchema } from '@vf/video-engine';
import {
  EditingPlanEntity,
  GeneratedAssetEntity,
  ProcessingStageEntity,
  ProjectEntity,
  RenderJobEntity,
  SourceMediaEntity,
  TranscriptEntity,
  VideoVersionEntity,
} from '../entities';
import { notFound, toErrorInfo } from '../common/errors';
import { sha256File } from '../common/hash';
import { WorkspaceService } from '../common/workspace.service';
import { JobsService } from '../pipeline/jobs.service';
import { SettingsService } from '../settings/settings.service';

const ACTIVE = ['queued', 'running'];

@Injectable()
export class ProjectsService {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly ws: WorkspaceService,
    private readonly settings: SettingsService,
    private readonly jobs: JobsService,
  ) {}

  private repo<T extends object>(e: new () => T) {
    return this.db.getRepository(e);
  }

  // ── Projects ──────────────────────────────────────────────────────────────
  async create(input: CreateProject & { name: string }): Promise<ProjectDetailDto> {
    const app = await this.settings.get();
    const settings = GenerationSettingsSchema.parse({ ...app.defaults, ...(input.settings ?? {}) });
    const project = this.repo(ProjectEntity).create({
      id: randomUUID(),
      name: input.name,
      status: 'draft',
      instructions: input.instructions ?? '',
      settings,
      currentVersionId: null,
      thumbnailPath: null,
    });
    await this.repo(ProjectEntity).save(project);
    await mkdir(this.ws.projectDir(project.id), { recursive: true });
    return this.detail(project.id);
  }

  async list(): Promise<ProjectSummaryDto[]> {
    const projects = await this.repo(ProjectEntity).find({ order: { updatedAt: 'DESC' } });
    return Promise.all(projects.map((p) => this.summary(p)));
  }

  private async summary(p: ProjectEntity): Promise<ProjectSummaryDto> {
    const versionCount = await this.repo(VideoVersionEntity).countBy({ projectId: p.id });
    const job = await this.repo(RenderJobEntity).findOne({ where: { projectId: p.id }, order: { createdAt: 'DESC' } });
    const source = await this.repo(SourceMediaEntity).findOneBy({ projectId: p.id });
    const current = p.currentVersionId ? await this.repo(VideoVersionEntity).findOneBy({ id: p.currentVersionId }) : null;
    return {
      id: p.id,
      name: p.name,
      status: p.status,
      thumbnailUrl: p.thumbnailPath ? `/api/projects/${p.id}/media/thumbnail?v=${p.updatedAt.getTime()}` : null,
      durationSec: current?.durationSec ?? source?.probe?.durationSec ?? null,
      versionCount,
      latestJob: job ? { id: job.id, status: job.status, progress: job.progress, currentStage: job.currentStage } : null,
      createdAt: p.createdAt.toISOString(),
      updatedAt: p.updatedAt.toISOString(),
    };
  }

  async get(id: string): Promise<ProjectEntity> {
    return (await this.repo(ProjectEntity).findOneBy({ id })) ?? notFound('Project');
  }

  async detail(id: string): Promise<ProjectDetailDto> {
    const p = await this.get(id);
    const summary = await this.summary(p);
    const source = await this.repo(SourceMediaEntity).findOneBy({ projectId: id });
    const versions = await this.repo(VideoVersionEntity).find({ where: { projectId: id }, order: { number: 'DESC' } });
    const jobs = await this.repo(RenderJobEntity).find({ where: { projectId: id }, order: { createdAt: 'DESC' }, take: 20 });
    const stageRows = jobs.length ? await this.repo(ProcessingStageEntity).find({ where: { jobId: In(jobs.map((j) => j.id)) }, order: { order: 'ASC' } }) : [];
    return {
      ...summary,
      instructions: p.instructions,
      settings: p.settings,
      source: source
        ? {
            id: source.id,
            originalFilename: source.originalFilename,
            sizeBytes: source.sizeBytes,
            sha256: source.sha256,
            probe: source.probe,
            createdAt: source.createdAt.toISOString(),
          }
        : null,
      versions: versions.map((v) => this.versionDto(v)),
      currentVersionId: p.currentVersionId ?? versions[0]?.id ?? null,
      jobs: jobs.map((j) => this.jobs.toDto(j, stageRows.filter((s) => s.jobId === j.id))),
    };
  }

  versionDto(v: VideoVersionEntity): VersionDto {
    const artifacts = Object.entries(v.artifacts ?? {})
      .filter(([name]) => ArtifactNameSchema.safeParse(name).success && name !== 'base.mp4')
      .flatMap(([name, rel]) => {
        try {
          const size = statSync(this.ws.abs(rel)).size;
          return [{ name: name as VersionDto['artifacts'][number]['name'], sizeBytes: size, url: `/api/versions/${v.id}/artifacts/${name}` }];
        } catch {
          return [];
        }
      });
    return {
      id: v.id,
      projectId: v.projectId,
      number: v.number,
      parentVersionId: v.parentVersionId,
      label: v.label,
      revisionInstructions: v.revisionInstructions,
      status: v.status,
      settings: v.settings,
      planId: v.planId,
      transcriptId: v.transcriptId,
      durationSec: v.durationSec,
      artifacts,
      stills: v.stills ?? [],
      createdAt: v.createdAt.toISOString(),
    };
  }

  async update(id: string, patch: UpdateProject): Promise<ProjectDetailDto> {
    const p = await this.get(id);
    if (patch.name !== undefined) p.name = patch.name;
    if (patch.instructions !== undefined) p.instructions = patch.instructions;
    if (patch.settings) p.settings = GenerationSettingsSchema.parse({ ...p.settings, ...patch.settings });
    await this.repo(ProjectEntity).save(p);
    return this.detail(id);
  }

  async remove(id: string): Promise<void> {
    await this.get(id);
    const active = await this.repo(RenderJobEntity).find({ where: { projectId: id, status: In(ACTIVE) } });
    for (const j of active) await this.jobs.cancel(j.id);
    if (active.some((j) => this.jobs.isActive(j.id))) {
      throw new ConflictException('A job is still stopping for this project; try again in a few seconds.');
    }
    for (const entity of [ProcessingStageEntity, RenderJobEntity, GeneratedAssetEntity, EditingPlanEntity, VideoVersionEntity, TranscriptEntity, SourceMediaEntity] as const) {
      await this.db.getRepository(entity as new () => { projectId: string }).delete({ projectId: id });
    }
    await this.repo(ProjectEntity).delete({ id });
    await rm(this.ws.projectDir(id), { recursive: true, force: true });
  }

  // ── Upload ────────────────────────────────────────────────────────────────
  async attachSource(projectId: string, tmpFile: string, originalName: string, mimeType: string): Promise<ProjectDetailDto> {
    const project = await this.get(projectId);
    try {
      if (await this.repo(SourceMediaEntity).existsBy({ projectId })) {
        throw new ConflictException('This project already has a source video. Create a new project for a different video.');
      }
      const ext = path.extname(originalName).toLowerCase();
      if (!(SUPPORTED_UPLOAD_EXTENSIONS as readonly string[]).includes(ext)) {
        throw new BadRequestException(`Unsupported file type "${ext}". Supported: ${SUPPORTED_UPLOAD_EXTENSIONS.join(', ')}`);
      }
      const tools = await this.settings.mediaTools();
      let probe;
      try {
        probe = await probeMedia(tools, tmpFile);
      } catch {
        throw new BadRequestException('The uploaded file could not be read as a video.');
      }
      const problems = validateProbe(probe, { minDurationSec: 2, maxDurationSec: 30 * 60 });
      if (problems.length) throw new BadRequestException(problems.join(' '));
      const sha = await sha256File(tmpFile);
      const sourceDir = path.join(this.ws.projectDir(projectId), 'source');
      await mkdir(sourceDir, { recursive: true });
      const stored = path.join(sourceDir, `original${ext}`);
      await rename(tmpFile, stored);
      const size = (await stat(stored)).size;
      const thumb = path.join(sourceDir, 'thumbnail.jpg');
      await extractFrame(tools, stored, Math.min(1.5, probe.durationSec / 3), thumb, { width: 540 }).catch(() => undefined);
      await this.repo(SourceMediaEntity).save(
        this.repo(SourceMediaEntity).create({
          id: randomUUID(),
          projectId,
          originalFilename: path.basename(originalName).slice(0, 255),
          storedPath: this.ws.rel(stored),
          sizeBytes: size,
          sha256: sha,
          mimeType: mimeType.slice(0, 100),
          probe,
        }),
      );
      project.status = 'ready';
      project.thumbnailPath = existsSync(thumb) ? this.ws.rel(thumb) : null;
      await this.repo(ProjectEntity).save(project);
      return this.detail(projectId);
    } finally {
      await rm(tmpFile, { force: true });
    }
  }

  async sourceOrFail(projectId: string): Promise<SourceMediaEntity> {
    return (await this.repo(SourceMediaEntity).findOneBy({ projectId })) ?? notFound('Source video');
  }

  // ── Versions & jobs ───────────────────────────────────────────────────────
  private async nextVersionNumber(projectId: string) {
    const last = await this.repo(VideoVersionEntity).findOne({ where: { projectId }, order: { number: 'DESC' } });
    return (last?.number ?? 0) + 1;
  }

  private async latestUserTranscriptId(projectId: string): Promise<string | null> {
    const t = await this.repo(TranscriptEntity).findOne({ where: { projectId, origin: 'user' }, order: { createdAt: 'DESC' } });
    return t?.id ?? null;
  }

  private async createVersion(
    project: ProjectEntity,
    fields: Partial<VideoVersionEntity> & { settings: GenerationSettings; label: string },
  ): Promise<VideoVersionEntity> {
    const v = this.repo(VideoVersionEntity).create({
      id: randomUUID(),
      projectId: project.id,
      number: await this.nextVersionNumber(project.id),
      parentVersionId: null,
      instructions: project.instructions,
      revisionInstructions: null,
      transcriptOverrideId: await this.latestUserTranscriptId(project.id),
      planOverride: null,
      planNonce: null,
      planId: null,
      transcriptId: null,
      status: 'draft',
      durationSec: null,
      artifacts: {},
      stills: [],
      ...fields,
    });
    await this.repo(VideoVersionEntity).save(v);
    project.currentVersionId = v.id;
    await this.repo(ProjectEntity).save(project);
    return v;
  }

  private async assertIdle(projectId: string) {
    const active = await this.repo(RenderJobEntity).findOne({ where: { projectId, status: In(ACTIVE) } });
    if (active) throw new ConflictException('A job is already running for this project. Cancel it or wait for it to finish.');
  }

  async generate(projectId: string, req: GenerateRequest) {
    const project = await this.get(projectId);
    await this.sourceOrFail(projectId);
    await this.assertIdle(projectId);
    if (req.instructions !== undefined) project.instructions = req.instructions;
    if (req.settings) project.settings = GenerationSettingsSchema.parse({ ...project.settings, ...req.settings });
    await this.repo(ProjectEntity).save(project);

    const latest = await this.repo(VideoVersionEntity).findOne({ where: { projectId }, order: { number: 'DESC' } });
    const reusable = latest && ['draft', 'failed', 'cancelled', 'awaiting_input'].includes(latest.status) && !latest.revisionInstructions;
    let version: VideoVersionEntity;
    if (reusable) {
      latest.settings = project.settings;
      latest.instructions = project.instructions;
      latest.planOverride = req.regeneratePlan ? null : latest.planOverride;
      latest.planNonce = req.regeneratePlan ? randomUUID() : latest.planNonce;
      latest.transcriptOverrideId = await this.latestUserTranscriptId(projectId);
      version = await this.repo(VideoVersionEntity).save(latest);
      project.currentVersionId = version.id;
      await this.repo(ProjectEntity).save(project);
    } else {
      version = await this.createVersion(project, {
        settings: project.settings,
        label: 'Generated edit',
        planNonce: req.regeneratePlan || latest ? randomUUID() : null,
      });
    }
    return this.startJob(project.id, version.id, 'generate');
  }

  async transcribeOnly(projectId: string) {
    const project = await this.get(projectId);
    await this.sourceOrFail(projectId);
    await this.assertIdle(projectId);
    const latest = await this.repo(VideoVersionEntity).findOne({ where: { projectId }, order: { number: 'DESC' } });
    const version = latest && latest.status === 'draft' ? latest : await this.createVersion(project, { settings: project.settings, label: 'Transcription' });
    return this.startJob(projectId, version.id, 'transcribe');
  }

  async revise(projectId: string, instructions: string, baseVersionId?: string) {
    const project = await this.get(projectId);
    await this.assertIdle(projectId);
    const base = await this.baseVersion(project, baseVersionId);
    if (!base.planId) throw new BadRequestException('The base version has no editing plan yet. Generate it first.');
    const version = await this.createVersion(project, {
      parentVersionId: base.id,
      settings: base.settings,
      instructions: base.instructions,
      revisionInstructions: instructions,
      transcriptOverrideId: base.transcriptOverrideId,
      label: `Revision: ${instructions.slice(0, 120)}`,
    });
    return this.startJob(projectId, version.id, 'revise');
  }

  private async baseVersion(project: ProjectEntity, baseVersionId?: string) {
    const id = baseVersionId ?? project.currentVersionId;
    const base = id ? await this.repo(VideoVersionEntity).findOneBy({ id, projectId: project.id }) : null;
    return base ?? notFound('Base version');
  }

  /** Imports a plan (manual JSON or timeline edits). Unfinished versions are updated in place. */
  async overridePlan(versionId: string, planInput: unknown, settingsPatch?: Partial<GenerationSettings>, note?: string) {
    const version = (await this.repo(VideoVersionEntity).findOneBy({ id: versionId })) ?? notFound('Version');
    const project = await this.get(version.projectId);
    await this.assertIdle(project.id);
    const plan = ManualJsonProvider.parse(planInput, AiEditPlanSchema);
    const settings = settingsPatch ? GenerationSettingsSchema.parse({ ...version.settings, ...settingsPatch }) : version.settings;
    if (version.status !== 'succeeded') {
      version.planOverride = plan;
      version.settings = settings;
      await this.repo(VideoVersionEntity).save(version);
      const job = await this.repo(RenderJobEntity).findOne({ where: { versionId }, order: { createdAt: 'DESC' } });
      if (job && ['failed', 'awaiting_input', 'cancelled'].includes(job.status)) {
        await this.jobs.retry(job.id);
        return this.jobs.dto(job.id);
      }
      return this.startJob(project.id, version.id, 'rerender');
    }
    const child = await this.createVersion(project, {
      parentVersionId: version.id,
      settings,
      instructions: version.instructions,
      transcriptOverrideId: version.transcriptOverrideId,
      planOverride: plan,
      label: note ? note.slice(0, 200) : 'Manual edit',
    });
    return this.startJob(project.id, child.id, 'rerender');
  }

  private async startJob(projectId: string, versionId: string, kind: JobKind) {
    const job = await this.jobs.enqueue(projectId, versionId, kind);
    return this.jobs.dto(job.id);
  }

  async manualPrompt(versionId: string): Promise<ManualPlanRequestDto> {
    const version = (await this.repo(VideoVersionEntity).findOneBy({ id: versionId })) ?? notFound('Version');
    const stage = await this.repo(ProcessingStageEntity).findOne({
      where: { versionId, name: 'plan' },
      order: { startedAt: 'DESC' },
    });
    if (!stage?.inputHash) {
      throw new BadRequestException('The prompt is created when the pipeline reaches the planning stage. Run generation first.');
    }
    const file = path.join(this.ws.stageDir(version.projectId, 'plan', stage.inputHash), 'prompt.md');
    if (!existsSync(file)) throw new BadRequestException('No prompt has been prepared for this version yet.');
    return { prompt: await readFile(file, 'utf8'), schema: planJsonSchema() };
  }

  // ── Transcript & plan ─────────────────────────────────────────────────────
  async transcript(projectId: string, versionId?: string): Promise<TranscriptDto> {
    let row: TranscriptEntity | null = null;
    if (versionId) {
      const v = await this.repo(VideoVersionEntity).findOneBy({ id: versionId, projectId });
      if (v?.transcriptId) row = await this.repo(TranscriptEntity).findOneBy({ id: v.transcriptId });
    }
    row ??= await this.repo(TranscriptEntity).findOne({ where: { projectId }, order: { createdAt: 'DESC' } });
    if (!row) notFound('Transcript');
    return { id: row.id, projectId, origin: row.origin, createdAt: row.createdAt.toISOString(), data: row.data };
  }

  async updateTranscript(projectId: string, update: TranscriptUpdate, rerender: boolean) {
    const base = await this.transcript(projectId);
    const edits = new Map(update.words.map((w) => [w.i, w.text.trim()]));
    const words = base.data.words.map((w) => (edits.has(w.i) ? { ...w, text: edits.get(w.i)! } : w));
    const data = { ...base.data, words, segments: buildSegments(words) };
    const row = this.repo(TranscriptEntity).create({
      id: randomUUID(),
      projectId,
      sourceMediaId: (await this.sourceOrFail(projectId)).id,
      origin: 'user',
      parentTranscriptId: base.id,
      data,
    });
    await this.repo(TranscriptEntity).save(row);
    let job = null;
    if (rerender) {
      const project = await this.get(projectId);
      await this.assertIdle(projectId);
      const current = await this.baseVersion(project);
      const plan = current.planId ? await this.repo(EditingPlanEntity).findOneBy({ id: current.planId }) : null;
      const child = await this.createVersion(project, {
        parentVersionId: current.id,
        settings: current.settings,
        instructions: current.instructions,
        transcriptOverrideId: row.id,
        planOverride: plan?.plan ?? null,
        label: 'Transcript corrections',
      });
      job = await this.startJob(projectId, child.id, plan ? 'rerender' : 'generate');
    }
    return { transcript: { id: row.id, projectId, origin: row.origin, createdAt: row.createdAt.toISOString(), data }, job };
  }

  async plan(versionId: string): Promise<EditingPlanDto> {
    const v = (await this.repo(VideoVersionEntity).findOneBy({ id: versionId })) ?? notFound('Version');
    if (!v.planId) notFound('Editing plan');
    const p = (await this.repo(EditingPlanEntity).findOneBy({ id: v.planId })) ?? notFound('Editing plan');
    return { id: p.id, versionId, provider: p.provider, model: p.model, plan: p.plan as AiEditPlan, report: p.report, createdAt: p.createdAt.toISOString() };
  }

  async version(versionId: string) {
    return (await this.repo(VideoVersionEntity).findOneBy({ id: versionId })) ?? notFound('Version');
  }

  async assets(versionId: string) {
    return this.repo(GeneratedAssetEntity).find({ where: { versionId }, order: { createdAt: 'ASC' } });
  }

  errorInfo = toErrorInfo;
}
