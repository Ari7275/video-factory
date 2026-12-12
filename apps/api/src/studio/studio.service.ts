import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { DataSource } from 'typeorm';
import { In } from 'typeorm';
import {
  STUDIO_UPLOAD_EXTENSIONS,
  StudioAssetSchema,
  StudioBriefSchema,
  StudioPlanSchema,
  StudioTimingsSchema,
  type StudioReviewMode,
  type StudioAsset,
  type StudioBrief,
  type StudioPlan,
  type StudioPlanDto,
  type StudioStateDto,
} from '@vf/contracts';
import { probeMedia } from '@vf/media-processing';
import { ProjectEntity, RenderJobEntity, SourceMediaEntity, VideoVersionEntity } from '../entities';
import { notFound } from '../common/errors';
import { sha256File } from '../common/hash';
import { WorkspaceService } from '../common/workspace.service';
import { JobsService } from '../pipeline/jobs.service';
import { STUDIO_RERENDER_FILE } from '../pipeline/studio-run';
import { SettingsService } from '../settings/settings.service';

const ACTIVE = ['queued', 'running'];

@Injectable()
export class StudioService {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly ws: WorkspaceService,
    private readonly settings: SettingsService,
    private readonly jobs: JobsService,
  ) {}

  async state(projectId: string): Promise<StudioStateDto> {
    await this.project(projectId);
    return { brief: await this.readBrief(projectId), assets: await this.readAssets(projectId) };
  }

  async saveBrief(projectId: string, input: StudioBrief): Promise<StudioStateDto> {
    const project = await this.project(projectId);
    const brief = StudioBriefSchema.parse(input);
    await mkdir(this.dir(projectId), { recursive: true });
    await writeFile(path.join(this.dir(projectId), 'brief.json'), JSON.stringify(brief, null, 2));
    if (project.status === 'draft') {
      project.status = 'ready';
      await this.db.getRepository(ProjectEntity).save(project);
    }
    return this.state(projectId);
  }

  async addAsset(projectId: string, tmpFile: string, originalName: string, role: StudioAsset['role']): Promise<StudioStateDto> {
    await this.project(projectId);
    try {
      const ext = path.extname(originalName).toLowerCase();
      if (!(STUDIO_UPLOAD_EXTENSIONS as readonly string[]).includes(ext)) {
        throw new BadRequestException(`Unsupported file type "${ext || 'unknown'}".`);
      }
      const assets = await this.readAssets(projectId);
      if (assets.length >= 24) throw new BadRequestException('A project can hold 24 files.');
      const id = randomUUID();
      const destDir = path.join(this.dir(projectId), 'files');
      await mkdir(destDir, { recursive: true });
      const stored = path.join(destDir, `${id}${ext}`);
      await rename(tmpFile, stored);
      const kind = kindFor(ext);
      let durationSec: number | null = null;
      let width: number | null = null;
      let height: number | null = null;
      if (kind === 'audio' || kind === 'video') {
        try {
          const tools = await this.settings.mediaTools();
          const probe = await probeMedia(tools, stored);
          durationSec = probe.durationSec > 0 ? probe.durationSec : null;
          width = probe.video?.displayWidth ?? null;
          height = probe.video?.displayHeight ?? null;
          if (kind === 'audio' && !probe.audio) throw new BadRequestException('That file has no audio.');
          if (kind === 'video' && !probe.video) throw new BadRequestException('That file has no video.');
        } catch (error) {
          await rm(stored, { force: true });
          if (error instanceof BadRequestException) throw error;
          throw new BadRequestException('The file could not be read.');
        }
      }
      const asset = StudioAssetSchema.parse({
        id,
        kind,
        name: path.basename(originalName).slice(0, 300),
        src: this.ws.rel(stored),
        role: kind === 'audio' && role === 'source' ? 'narration' : role,
        sha256: await sha256File(stored),
        durationSec,
        width,
        height,
      });
      assets.push(asset);
      await writeFile(path.join(this.dir(projectId), 'assets.json'), JSON.stringify(assets, null, 2));
      return this.state(projectId);
    } finally {
      await rm(tmpFile, { force: true });
    }
  }

  async generate(projectId: string) {
    const project = await this.project(projectId);
    const brief = await this.readBrief(projectId);
    if (!brief) throw new BadRequestException('Describe the video before making it.');
    await this.assertIdle(projectId);
    const version = await this.createVersion(project, null, labelFor(brief.mode));
    const job = await this.jobs.enqueue(projectId, version.id, 'studio');
    return this.jobs.dto(job.id);
  }

  async plan(versionId: string): Promise<StudioPlanDto> {
    const version = await this.version(versionId);
    const rel = version.artifacts?.['studio-plan.json'];
    if (!rel) notFound('Storyboard');
    const plan = StudioPlanSchema.parse(JSON.parse(await readFile(this.ws.abs(rel), 'utf8')));
    const timingsRel = version.artifacts?.['studio-timings.json'];
    const timings = timingsRel ? StudioTimingsSchema.parse(JSON.parse(await readFile(this.ws.abs(timingsRel), 'utf8'))) : null;
    return { plan, timings };
  }

  /**
   * Saves edited scene text as a new version and renders it again. Planning does not call a model.
   * The picture review still may, unless it is off; use `rerender` for a render with no AI at all.
   */
  async savePlan(versionId: string, planInput: unknown) {
    const base = await this.version(versionId);
    const project = await this.project(base.projectId);
    await this.assertStudio(project.id);
    await this.assertIdle(project.id);
    const plan = StudioPlanSchema.parse(planInput);
    const child = await this.createVersion(project, base.id, 'Scene edits');
    const dir = this.ws.versionDir(project.id, child.id);
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, 'studio-plan.override.json'), JSON.stringify(plan, null, 2));
    const job = await this.jobs.enqueue(project.id, child.id, 'studio');
    return this.jobs.dto(job.id);
  }

  /**
   * Renders a finished version again as a new version, from its saved storyboard or an edited one.
   * No model is called: the plan is reused, and the review is either skipped or done by geometry checks.
   */
  async rerender(versionId: string, review: Exclude<StudioReviewMode, 'ai'>, planInput?: unknown) {
    const base = await this.version(versionId);
    const project = await this.project(base.projectId);
    await this.assertStudio(project.id);
    await this.assertIdle(project.id);
    let plan: StudioPlan;
    if (planInput !== undefined && planInput !== null) {
      plan = StudioPlanSchema.parse(planInput);
    } else {
      const rel = base.artifacts?.['studio-plan.json'];
      if (!rel) throw new BadRequestException('This version has no saved storyboard to render again.');
      plan = StudioPlanSchema.parse(JSON.parse(await readFile(this.ws.abs(rel), 'utf8')));
    }
    const child = await this.createVersion(project, base.id, review === 'none' ? 'Re-render' : 'Re-render, checked');
    const dir = this.ws.versionDir(project.id, child.id);
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, 'studio-plan.override.json'), JSON.stringify(plan, null, 2));
    await writeFile(path.join(dir, STUDIO_RERENDER_FILE), JSON.stringify({ review, from: base.id }, null, 2));
    const job = await this.jobs.enqueue(project.id, child.id, 'studio');
    return this.jobs.dto(job.id);
  }

  private async project(id: string) {
    return (await this.db.getRepository(ProjectEntity).findOneBy({ id })) ?? notFound('Project');
  }

  private async version(id: string) {
    return (await this.db.getRepository(VideoVersionEntity).findOneBy({ id })) ?? notFound('Version');
  }

  private dir(projectId: string) {
    return path.join(this.ws.projectDir(projectId), 'studio');
  }

  private async readBrief(projectId: string): Promise<StudioBrief | null> {
    const file = path.join(this.dir(projectId), 'brief.json');
    if (!existsSync(file)) return null;
    return StudioBriefSchema.parse(JSON.parse(await readFile(file, 'utf8')));
  }

  private async readAssets(projectId: string): Promise<StudioAsset[]> {
    const file = path.join(this.dir(projectId), 'assets.json');
    if (!existsSync(file)) return [];
    const parsed = JSON.parse(await readFile(file, 'utf8')) as unknown;
    return Array.isArray(parsed) ? parsed.map((asset) => StudioAssetSchema.parse(asset)) : [];
  }

  /**
   * Storyboard edits and zero-AI re-renders exist only for studio projects (a creative brief and no
   * source recording). A footage project's version would otherwise get a studio job it cannot run.
   */
  private async assertStudio(projectId: string) {
    const source = await this.db.getRepository(SourceMediaEntity).findOneBy({ projectId });
    const brief = existsSync(path.join(this.dir(projectId), 'brief.json'));
    if (source || !brief) {
      throw new BadRequestException('Scene edits and re-renders without AI are only for videos made in the studio. This project edits an uploaded video: make a new version from it instead.');
    }
  }

  private async assertIdle(projectId: string) {
    const active = await this.db.getRepository(RenderJobEntity).findOne({ where: { projectId, status: In(ACTIVE) } });
    if (active) throw new ConflictException('A job is already running for this project.');
  }

  private async createVersion(project: ProjectEntity, parentVersionId: string | null, label: string) {
    const last = await this.db.getRepository(VideoVersionEntity).findOne({ where: { projectId: project.id }, order: { number: 'DESC' } });
    const version = this.db.getRepository(VideoVersionEntity).create({
      id: randomUUID(),
      projectId: project.id,
      number: (last?.number ?? 0) + 1,
      parentVersionId,
      label,
      instructions: project.instructions,
      revisionInstructions: null,
      settings: project.settings,
      transcriptOverrideId: null,
      planOverride: null,
      planNonce: null,
      planId: null,
      transcriptId: null,
      status: 'draft',
      durationSec: null,
      artifacts: {},
      stills: [],
    });
    await this.db.getRepository(VideoVersionEntity).save(version);
    project.currentVersionId = version.id;
    await this.db.getRepository(ProjectEntity).save(project);
    return version;
  }
}

function kindFor(ext: string): StudioAsset['kind'] {
  if (['.png', '.jpg', '.jpeg', '.webp'].includes(ext)) return 'image';
  if (['.wav', '.mp3', '.m4a', '.aac', '.flac'].includes(ext)) return 'audio';
  if (['.mp4', '.mov', '.m4v', '.webm', '.mkv'].includes(ext)) return 'video';
  return 'document';
}

function labelFor(mode: StudioBrief['mode']) {
  if (mode === 'audio') return 'From a recording';
  if (mode === 'document') return 'From a document';
  if (mode === 'media') return 'From your files';
  return 'From your words';
}
