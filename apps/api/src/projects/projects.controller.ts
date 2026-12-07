import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import multer from 'multer';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import {
  ArtifactNameSchema,
  CreateProjectSchema,
  GenerateRequestSchema,
  GenerationSettingsSchema,
  PlanOverrideRequestSchema,
  ProjectMediaKindSchema,
  RevisionRequestSchema,
  SUPPORTED_UPLOAD_EXTENSIONS,
  TranscriptUpdateSchema,
} from '@vf/contracts';
import { z } from 'zod';
import { parseBody, notFound } from '../common/errors';
import { sendFileWithRange } from '../common/range';
import { WorkspaceService } from '../common/workspace.service';
import { SettingsService } from '../settings/settings.service';
import { ProjectsService } from './projects.service';

const uuid = new ParseUUIDPipe({ version: '4' });

@Controller()
export class ProjectsController {
  constructor(
    private readonly projects: ProjectsService,
    private readonly ws: WorkspaceService,
    private readonly settings: SettingsService,
  ) {}

  @Get('projects')
  list() {
    return this.projects.list();
  }

  @Post('projects')
  create(@Body() body: unknown) {
    return this.projects.create(parseBody(CreateProjectSchema, body));
  }

  @Get('projects/:id')
  detail(@Param('id', uuid) id: string) {
    return this.projects.detail(id);
  }

  @Patch('projects/:id')
  update(@Param('id', uuid) id: string, @Body() body: unknown) {
    return this.projects.update(id, parseBody(CreateProjectSchema.partial().extend({ settings: GenerationSettingsSchema.partial().optional() }), body));
  }

  @Delete('projects/:id')
  @HttpCode(204)
  async remove(@Param('id', uuid) id: string) {
    await this.projects.remove(id);
  }

  @Post('projects/:id/source')
  async upload(@Param('id', uuid) id: string, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await this.projects.get(id);
    const app = await this.settings.get();
    const upload = multer({
      storage: multer.diskStorage({
        destination: this.ws.uploadsTmp,
        filename: (_req, file, cb) => cb(null, `${randomUUID()}${path.extname(file.originalname).toLowerCase().replace(/[^.a-z0-9]/g, '')}`),
      }),
      limits: { fileSize: app.maxUploadMb * 1024 * 1024, files: 1, fields: 5 },
      fileFilter: (_req, file, cb) => {
        const ext = path.extname(file.originalname).toLowerCase();
        if ((SUPPORTED_UPLOAD_EXTENSIONS as readonly string[]).includes(ext)) cb(null, true);
        else cb(new BadRequestException(`Unsupported file type "${ext || 'unknown'}". Supported: ${SUPPORTED_UPLOAD_EXTENSIONS.join(', ')}`));
      },
    }).single('file');
    await new Promise<void>((resolve, reject) =>
      upload(req, res, (err: unknown) => {
        if (!err) return resolve();
        if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
          return reject(new BadRequestException(`The file exceeds the ${app.maxUploadMb} MB upload limit.`));
        }
        reject(err instanceof BadRequestException ? err : new BadRequestException((err as Error).message));
      }),
    );
    const file = (req as Request & { file?: Express.Multer.File }).file;
    if (!file) throw new BadRequestException('No file was uploaded (expected multipart field "file").');
    return this.projects.attachSource(id, file.path, file.originalname, file.mimetype);
  }

  @Get('projects/:id/media/:kind')
  async media(@Param('id', uuid) id: string, @Param('kind') kindParam: string, @Req() req: Request, @Res() res: Response) {
    const kind = parseBody(ProjectMediaKindSchema, kindParam);
    const project = await this.projects.get(id);
    if (kind === 'thumbnail') {
      if (!project.thumbnailPath) notFound('Thumbnail');
      return sendFileWithRange(req, res, this.ws.abs(project.thumbnailPath), { cacheSeconds: 60 });
    }
    const source = await this.projects.sourceOrFail(id);
    return sendFileWithRange(req, res, this.ws.abs(source.storedPath));
  }

  @Post('projects/:id/generate')
  generate(@Param('id', uuid) id: string, @Body() body: unknown) {
    return this.projects.generate(id, parseBody(GenerateRequestSchema, body ?? {}));
  }

  @Post('projects/:id/transcribe')
  transcribe(@Param('id', uuid) id: string) {
    return this.projects.transcribeOnly(id);
  }

  @Post('projects/:id/revisions')
  revise(@Param('id', uuid) id: string, @Body() body: unknown) {
    const req = parseBody(RevisionRequestSchema, body);
    return this.projects.revise(id, req.instructions, req.baseVersionId);
  }

  @Get('projects/:id/transcript')
  transcript(@Param('id', uuid) id: string, @Query('versionId') versionId?: string) {
    return this.projects.transcript(id, versionId ? parseBody(z.string().uuid(), versionId) : undefined);
  }

  @Put('projects/:id/transcript')
  updateTranscript(@Param('id', uuid) id: string, @Body() body: unknown) {
    const req = parseBody(TranscriptUpdateSchema.extend({ rerender: z.boolean().default(false) }), body);
    return this.projects.updateTranscript(id, { words: req.words }, req.rerender);
  }

  // ── Versions ──────────────────────────────────────────────────────────────
  @Get('versions/:id')
  async version(@Param('id', uuid) id: string) {
    return this.projects.versionDto(await this.projects.version(id));
  }

  @Get('versions/:id/plan')
  plan(@Param('id', uuid) id: string) {
    return this.projects.plan(id);
  }

  @Post('versions/:id/plan')
  importPlan(@Param('id', uuid) id: string, @Body() body: unknown) {
    const req = parseBody(PlanOverrideRequestSchema.extend({ settings: GenerationSettingsSchema.partial().optional() }), body);
    return this.projects.overridePlan(id, req.plan, req.settings, req.note);
  }

  @Get('versions/:id/manual-prompt')
  manualPrompt(@Param('id', uuid) id: string) {
    return this.projects.manualPrompt(id);
  }

  @Get('versions/:id/assets')
  assets(@Param('id', uuid) id: string) {
    return this.projects.assets(id);
  }

  @Get('versions/:id/artifacts/:name')
  async artifact(@Param('id', uuid) id: string, @Param('name') nameParam: string, @Query('download') download: string | undefined, @Req() req: Request, @Res() res: Response) {
    const name = parseBody(ArtifactNameSchema, nameParam);
    const version = await this.projects.version(id);
    const rel = version.artifacts?.[name];
    if (!rel) notFound(`Artifact ${name}`);
    const project = await this.projects.get(version.projectId);
    const safeName = `${project.name.replace(/[^\p{L}\p{N}_-]+/gu, '-').slice(0, 40)}-v${version.number}-${name}`;
    return sendFileWithRange(req, res, this.ws.abs(rel), { downloadName: download ? safeName : undefined });
  }
}
