import { Controller, Get, Param, ParseUUIDPipe } from '@nestjs/common';
import { readFile } from 'node:fs/promises';
import type { Timeline } from '@vf/contracts';
import { notFound } from '../common/errors';
import { WorkspaceService } from '../common/workspace.service';
import { ProjectsService } from './projects.service';

const uuid = new ParseUUIDPipe({ version: '4' });

@Controller()
export class TimelineController {
  constructor(
    private readonly projects: ProjectsService,
    private readonly ws: WorkspaceService,
  ) {}

  /** Composition props for the in-browser Remotion Player (video source points at the assembled base video). */
  @Get('versions/:id/timeline')
  async timeline(@Param('id', uuid) id: string): Promise<Timeline> {
    const version = await this.projects.version(id);
    const tl = version.artifacts?.['timeline.json'];
    const base = version.artifacts?.['base.mp4'];
    if (!tl) notFound('Timeline');
    const timeline = JSON.parse(await readFile(this.ws.abs(tl), 'utf8')) as Timeline;
    if (!base) return { ...timeline, videoSrc: timeline.videoSrc || '' };
    // base.mp4 lives at projects/<id>/stages/audio_mix/<hash>/base.mp4
    const parts = base.split('/');
    const hash = parts[parts.length - 2];
    const stage = parts[parts.length - 3];
    return { ...timeline, videoSrc: `/api/media/stage/${version.projectId}/${stage}/${hash}/base.mp4` };
  }
}
