import { Controller, Get, Param, ParseUUIDPipe, Post, Req, Res, Sse } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { Request, Response } from 'express';
import type { DataSource } from 'typeorm';
import { StageNameSchema } from '@vf/contracts';
import { RenderJobEntity } from '../entities';
import { notFound, parseBody } from '../common/errors';
import { sendFileWithRange } from '../common/range';
import { WorkspaceService } from '../common/workspace.service';
import { JobsService } from '../pipeline/jobs.service';

const uuid = new ParseUUIDPipe({ version: '4' });
const STAGE_FILE = /^(?:(?:base|normalized|preview|final)\.mp4|thumbnail\.(?:png|jpg)|still-\d{2}\.png|music\.(?:m4a|mp3|wav|aac))$/;
const HASH = /^[0-9a-f]{16}$/;

@Controller()
export class JobsController {
  constructor(
    private readonly jobs: JobsService,
    private readonly ws: WorkspaceService,
    @InjectDataSource() private readonly db: DataSource,
  ) {}

  private async job(id: string) {
    return (await this.db.getRepository(RenderJobEntity).findOneBy({ id })) ?? notFound('Job');
  }

  @Get('jobs/:id')
  async get(@Param('id', uuid) id: string) {
    return (await this.jobs.dto(id)) ?? notFound('Job');
  }

  @Get('jobs/:id/logs')
  async logs(@Param('id', uuid) id: string) {
    return this.jobs.readLogs(await this.job(id));
  }

  @Sse('jobs/:id/events')
  events(@Param('id', uuid) id: string) {
    return this.jobs.stream(id);
  }

  @Post('jobs/:id/cancel')
  async cancel(@Param('id', uuid) id: string) {
    await this.job(id);
    await this.jobs.cancel(id);
    return this.jobs.dto(id);
  }

  @Post('jobs/:id/retry')
  async retry(@Param('id', uuid) id: string) {
    await this.job(id);
    await this.jobs.retry(id);
    return this.jobs.dto(id);
  }

  /** Serves whitelisted intermediate stage media (used by the preview player and the renderer). */
  @Get('media/stage/:projectId/:stage/:hash/:file')
  stageFile(
    @Param('projectId', uuid) projectId: string,
    @Param('stage') stageParam: string,
    @Param('hash') hash: string,
    @Param('file') file: string,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    const stage = parseBody(StageNameSchema, stageParam);
    if (!HASH.test(hash) || !STAGE_FILE.test(file)) notFound('File');
    return sendFileWithRange(req, res, `${this.ws.stageDir(projectId, stage, hash)}/${file}`, { cacheSeconds: 3600 });
  }
}
