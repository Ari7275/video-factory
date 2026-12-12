import { BadRequestException, Body, Controller, Get, Param, ParseUUIDPipe, Post, Put, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import multer from 'multer';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { STUDIO_UPLOAD_EXTENSIONS, StudioBriefSchema, type StudioAsset } from '@vf/contracts';
import { z } from 'zod';
import { parseBody } from '../common/errors';
import { WorkspaceService } from '../common/workspace.service';
import { SettingsService } from '../settings/settings.service';
import { StudioService } from './studio.service';

const uuid = new ParseUUIDPipe({ version: '4' });
const RoleSchema = z.enum(['source', 'narration', 'music', 'logo', 'effect']);

@Controller()
export class StudioController {
  constructor(
    private readonly studio: StudioService,
    private readonly ws: WorkspaceService,
    private readonly settings: SettingsService,
  ) {}

  @Get('projects/:id/studio')
  state(@Param('id', uuid) id: string) {
    return this.studio.state(id);
  }

  @Put('projects/:id/studio')
  save(@Param('id', uuid) id: string, @Body() body: unknown) {
    return this.studio.saveBrief(id, parseBody(StudioBriefSchema, body));
  }

  @Post('projects/:id/assets')
  async upload(@Param('id', uuid) id: string, @Query('role') roleParam: string | undefined, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const role = parseBody(RoleSchema, roleParam ?? 'source') as StudioAsset['role'];
    const app = await this.settings.get();
    const upload = multer({
      storage: multer.diskStorage({
        destination: this.ws.uploadsTmp,
        filename: (_req, file, cb) => cb(null, `${randomUUID()}${path.extname(file.originalname).toLowerCase().replace(/[^.a-z0-9]/g, '')}`),
      }),
      limits: { fileSize: app.maxUploadMb * 1024 * 1024, files: 1, fields: 5 },
      fileFilter: (_req, file, cb) => {
        const ext = path.extname(file.originalname).toLowerCase();
        if ((STUDIO_UPLOAD_EXTENSIONS as readonly string[]).includes(ext)) cb(null, true);
        else cb(new BadRequestException(`Unsupported file type "${ext || 'unknown'}".`));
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
    return this.studio.addAsset(id, file.path, file.originalname, role);
  }

  @Post('projects/:id/studio/generate')
  generate(@Param('id', uuid) id: string) {
    return this.studio.generate(id);
  }

  @Get('versions/:id/studio-plan')
  plan(@Param('id', uuid) id: string) {
    return this.studio.plan(id);
  }

  /** Renders a version again as a new version without any AI call. Body: `{ review: 'none' | 'deterministic', plan?: StudioPlan }`. */
  @Post('versions/:id/studio/rerender')
  rerender(@Param('id', uuid) id: string, @Body() body: unknown) {
    const req = parseBody(z.object({ review: z.enum(['none', 'deterministic']).default('deterministic'), plan: z.unknown().optional() }), body ?? {});
    return this.studio.rerender(id, req.review, req.plan);
  }

  @Put('versions/:id/studio-plan')
  savePlan(@Param('id', uuid) id: string, @Body() body: unknown) {
    const req = parseBody(z.object({ plan: z.unknown() }), body);
    return this.studio.savePlan(id, req.plan);
  }
}
