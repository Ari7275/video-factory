import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
import {
  AppSettingsSchema,
  GenerationSettingsSchema,
  type AppSettings,
  type AppSettingsUpdate,
} from '@vf/contracts';
import { resolveBinary, type MediaTools } from '@vf/media-processing';
import { CodexCliProvider, ManualJsonProvider, type AiProvider } from '@vf/ai-provider';
import { ApplicationSettingsEntity } from '../entities';
import { WorkspaceService } from '../common/workspace.service';
import { StageError } from '../common/errors';

@Injectable()
export class SettingsService {
  private cache: AppSettings | null = null;

  constructor(
    @InjectRepository(ApplicationSettingsEntity) private readonly repo: Repository<ApplicationSettingsEntity>,
    private readonly ws: WorkspaceService,
  ) {}

  async get(): Promise<AppSettings> {
    if (this.cache) return this.cache;
    const row = await this.repo.findOneBy({ id: 'default' });
    const parsed = AppSettingsSchema.safeParse(row?.data ?? {});
    this.cache = parsed.success ? parsed.data : AppSettingsSchema.parse({});
    return this.cache;
  }

  async update(patch: AppSettingsUpdate): Promise<AppSettings> {
    const current = await this.get();
    const next = AppSettingsSchema.parse({
      ...current,
      ...patch,
      defaults: patch.defaults ? GenerationSettingsSchema.parse({ ...current.defaults, ...patch.defaults }) : current.defaults,
    });
    await this.repo.save({ id: 'default', data: next });
    this.cache = next;
    return next;
  }

  async mediaTools(): Promise<MediaTools> {
    const s = await this.get();
    const ffmpeg = resolveBinary('ffmpeg', s.ffmpegPath);
    const ffprobe = resolveBinary('ffprobe', s.ffprobePath);
    if (!ffmpeg || !ffprobe) {
      throw new StageError('FFMPEG_MISSING', 'FFmpeg/FFprobe were not found.', 'Install with `brew install ffmpeg`, or set their paths in Settings.');
    }
    return { ffmpeg, ffprobe };
  }

  async whisperBinary(): Promise<string | null> {
    const s = await this.get();
    return resolveBinary('whisper-cli', s.whisperBinaryPath, [this.ws.inside('tools', 'whisper.cpp', 'build', 'bin')]);
  }

  async aiProvider(): Promise<AiProvider> {
    const s = await this.get();
    if (s.aiProvider === 'manual') return new ManualJsonProvider();
    return new CodexCliProvider({
      binaryPath: s.codexBinaryPath,
      model: s.codexModel || null,
      reasoningEffort: s.codexReasoningEffort,
      scratchDir: this.ws.codexScratch,
      defaultTimeoutMs: s.codexTimeoutSec * 1000,
      useUserConfig: s.codexUseUserConfig,
      allowApiKeyAuth: s.allowApiKeyAuth,
    });
  }

  /** Codex provider regardless of the selected provider, for health reporting. */
  async codexProvider(): Promise<CodexCliProvider> {
    const s = await this.get();
    return new CodexCliProvider({
      binaryPath: s.codexBinaryPath,
      model: s.codexModel || null,
      scratchDir: this.ws.codexScratch,
      allowApiKeyAuth: s.allowApiKeyAuth,
    });
  }
}
