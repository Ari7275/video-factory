import { Body, Controller, Get, Header, Post, Res } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Response } from 'express';
import {
  SpeechPreviewSchema,
  type SpeechStatusDto,
  type SpeechVoiceDto,
} from '@vf/contracts';
import {
  CHATTERBOX_INSTALL,
  SPEECH_LICENSES,
  chatterboxPython,
  chooseSpeechEngine,
  isNarrationVoice,
  listSystemVoices,
  resolveSystemVoice,
  speechLanguage,
  synthesizeChatterbox,
  synthesizeSpeech,
  systemSpeechAvailable,
  voiceLanguage,
  applySpeechTempo,
  convertToWav,
} from '@vf/media-processing';
import { parseBody, StageError } from '../common/errors';
import { WorkspaceService } from '../common/workspace.service';
import { SettingsService } from '../settings/settings.service';

@Controller()
export class SpeechController {
  constructor(
    private readonly ws: WorkspaceService,
    private readonly settings: SettingsService,
  ) {}

  @Get('speech')
  async status(): Promise<SpeechStatusDto> {
    const python = chatterboxPython(this.ws.root);
    const automatic = chooseSpeechEngine('auto', !!python, 'en').engine;
    const voices: SpeechVoiceDto[] = [];
    if (python) {
      voices.push({ id: 'default', engine: 'chatterbox', name: 'default', language: 'en', label: 'Chatterbox built-in · English' });
    }
    if (systemSpeechAvailable()) {
      for (const voice of await listSystemVoices()) {
        if (!isNarrationVoice(voice)) continue;
        const language = voiceLanguage(voice.lang);
        voices.push({ id: voice.name, engine: 'system', name: voice.name, language, label: `${voice.name} · ${voice.lang}` });
      }
    }
    return {
      automatic,
      chatterboxInstalled: !!python,
      chatterboxPython: python,
      systemAvailable: systemSpeechAvailable(),
      voices,
      install: CHATTERBOX_INSTALL,
      licenses: SPEECH_LICENSES,
    };
  }

  @Post('speech/preview')
  @Header('cache-control', 'no-store')
  async preview(@Body() body: unknown, @Res() res: Response) {
    const request = parseBody(SpeechPreviewSchema, body);
    const language = speechLanguage(request.text, request.language);
    const python = chatterboxPython(this.ws.root);
    const choice = chooseSpeechEngine(request.engine, !!python, language);
    if (choice.unavailable) {
      throw new StageError('CHATTERBOX_MISSING', 'Chatterbox is not installed, so this preview was not started.', CHATTERBOX_INSTALL, false);
    }
    const dir = path.join(this.ws.cacheDir, 'speech-previews');
    await mkdir(dir, { recursive: true });
    const key = createHash('sha256').update(JSON.stringify({ ...request, language, engine: choice.engine })).digest('hex').slice(0, 24);
    const wav = path.join(dir, `${key}.wav`);
    if (!existsSync(wav)) {
      if (choice.engine === 'chatterbox') {
        const raw = path.join(dir, `${key}-raw.wav`);
        await synthesizeChatterbox({
          python: python!,
          script: path.join(this.ws.repoRoot, 'tools', 'chatterbox', 'narrate.py'),
          language,
          scenes: [{ id: 'preview', text: request.text, wav: raw }],
          workDir: path.join(dir, key),
          signal: AbortSignal.timeout(30 * 60_000),
        });
        const tools = await this.settings.mediaTools();
        await applySpeechTempo(tools, raw, wav, request.rate);
      } else {
        const voice = await resolveSystemVoice(request.voice, language);
        const aiff = path.join(dir, `${key}.aiff`);
        await synthesizeSpeech({ text: request.text, aiffPath: aiff, voice, rate: request.rate });
        const tools = await this.settings.mediaTools();
        await convertToWav(tools, aiff, wav);
      }
    }
    res.setHeader('content-type', 'audio/wav');
    res.send(await readFile(wav));
  }
}
