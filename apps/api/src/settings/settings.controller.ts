import { Body, Controller, Get, Post, Put } from '@nestjs/common';
import { AppSettingsUpdateSchema, WhisperModelSchema } from '@vf/contracts';
import { z } from 'zod';
import { parseBody } from '../common/errors';
import { HealthService } from './health.service';
import { SettingsService } from './settings.service';

@Controller()
export class SettingsController {
  constructor(
    private readonly settings: SettingsService,
    private readonly health: HealthService,
  ) {}

  @Get('settings')
  get() {
    return this.settings.get();
  }

  @Put('settings')
  update(@Body() body: unknown) {
    return this.settings.update(parseBody(AppSettingsUpdateSchema, body));
  }

  @Get('health')
  report() {
    return this.health.report();
  }

  @Get('health/model-download')
  downloadState() {
    return this.health.modelDownloadState();
  }

  @Post('health/model-download')
  startDownload(@Body() body: unknown) {
    const { model } = parseBody(z.object({ model: WhisperModelSchema }), body);
    return this.health.startModelDownload(model);
  }
}
