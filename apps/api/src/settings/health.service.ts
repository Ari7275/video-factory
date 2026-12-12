import { Injectable } from '@nestjs/common';
import { constants } from 'node:fs';
import { access, readFile, statfs } from 'node:fs/promises';
import path from 'node:path';
import type { HealthCheck, HealthReport, WhisperModel } from '@vf/contracts';
import { chatterboxPython, runProcess } from '@vf/media-processing';
import { downloadModel, isModelPresent, modelPath, whisperVersion } from '@vf/transcription';
import { SettingsService } from './settings.service';
import { WorkspaceService } from '../common/workspace.service';

export interface ModelDownloadState {
  model: WhisperModel | null;
  status: 'idle' | 'downloading' | 'done' | 'failed';
  progress: number;
  error: string | null;
}

@Injectable()
export class HealthService {
  private download: ModelDownloadState = { model: null, status: 'idle', progress: 0, error: null };
  private downloadAbort: AbortController | null = null;

  constructor(
    private readonly settings: SettingsService,
    private readonly ws: WorkspaceService,
  ) {}

  async report(): Promise<HealthReport> {
    const s = await this.settings.get();
    const checks: HealthCheck[] = [];
    const add = (c: HealthCheck) => checks.push(c);

    const [major, minor] = process.versions.node.split('.').map(Number);
    add({
      id: 'node',
      label: 'Node.js',
      status: major > 22 || (major === 22 && minor >= 12) ? 'ok' : 'error',
      detail: `v${process.versions.node}`,
      hint: major >= 22 ? null : 'Install Node.js 22.12+ (e.g. `nvm install 24`).',
    });

    for (const tool of ['ffmpeg', 'ffprobe'] as const) {
      try {
        const tools = await this.settings.mediaTools();
        const { stdout } = await runProcess(tools[tool], ['-version'], { timeoutMs: 10_000 });
        add({ id: tool, label: tool === 'ffmpeg' ? 'FFmpeg' : 'FFprobe', status: 'ok', detail: stdout.split('\n')[0].slice(0, 120), hint: null });
      } catch (err) {
        add({ id: tool, label: tool, status: 'error', detail: (err as Error).message, hint: 'Install with `brew install ffmpeg`.' });
      }
    }

    const whisper = await this.settings.whisperBinary();
    if (whisper) {
      const v = await whisperVersion(whisper);
      add({ id: 'whisper', label: 'whisper.cpp', status: 'ok', detail: `${whisper}${v ? ` (v${v})` : ''}`, hint: null });
    } else {
      add({ id: 'whisper', label: 'whisper.cpp', status: 'error', detail: 'whisper-cli not found', hint: 'Install with `brew install whisper-cpp` or run `pnpm setup`.' });
    }

    const present = await isModelPresent(this.ws.modelsDir, s.whisperModel);
    add({
      id: 'whisper-model',
      label: `Whisper model (${s.whisperModel})`,
      status: present ? 'ok' : 'error',
      detail: present ? modelPath(this.ws.modelsDir, s.whisperModel) : 'Model file is missing or incomplete.',
      hint: present ? null : 'Download it from this page, or run `pnpm setup`.',
    });

    const chatterbox = chatterboxPython(this.ws.root);
    add({
      id: 'chatterbox',
      label: 'Chatterbox narration',
      status: chatterbox ? 'ok' : 'warning',
      detail: chatterbox ? `English uses local Multilingual V3 at ${chatterbox}. Hebrew uses the Mac voice.` : 'Not installed. Narration uses the Mac voice for Hebrew and English.',
      hint: chatterbox ? 'Hebrew stays on the Mac voice. Chatterbox did not pronounce Hebrew intelligibly on this computer.' : 'Run `bash scripts/setup-chatterbox.sh` for local English narration. Hebrew already uses the Mac voice. No speech API is used.',
    });

    const remotionCheck = await this.remotionVersions();
    add(remotionCheck);

    try {
      await access(this.ws.root, constants.W_OK);
      const fsStat = await statfs(this.ws.root);
      const freeGb = (fsStat.bavail * fsStat.bsize) / 1e9;
      add({
        id: 'disk',
        label: 'Workspace storage',
        status: freeGb < 5 ? 'warning' : 'ok',
        detail: `${this.ws.root} — ${freeGb.toFixed(1)} GB free`,
        hint: freeGb < 5 ? 'Free up disk space; renders need several GB.' : null,
      });
    } catch (err) {
      add({ id: 'disk', label: 'Workspace storage', status: 'error', detail: (err as Error).message, hint: 'Make sure the workspace folder is writable.' });
    }

    const codex = await this.settings.codexProvider();
    const provider = await codex.health();
    add({
      id: 'codex',
      label: 'Codex CLI',
      status: provider.available && provider.authenticated ? 'ok' : s.aiProvider === 'manual' ? 'warning' : 'error',
      detail: `${provider.version ? `v${provider.version} — ` : ''}${provider.detail}`,
      hint: provider.authenticated ? null : 'Run `codex login` in a terminal (ChatGPT account), or switch to manual plan import.',
    });

    return {
      ok: checks.every((c) => c.status !== 'error'),
      checks,
      provider: s.aiProvider === 'manual' ? { ...(await (await this.settings.aiProvider()).health()) } : provider,
      generatedAt: new Date().toISOString(),
    };
  }

  private async remotionVersions(): Promise<HealthCheck> {
    const names = ['remotion', '@remotion/bundler', '@remotion/renderer'];
    const versions: string[] = [];
    try {
      for (const n of names) {
        const pkgPath = require.resolve(`${n}/package.json`, { paths: [path.dirname(require.resolve('@vf/video-engine/package.json'))] });
        versions.push(JSON.parse(await readFile(pkgPath, 'utf8')).version as string);
      }
    } catch (err) {
      return { id: 'remotion', label: 'Remotion', status: 'error', detail: (err as Error).message, hint: 'Run `pnpm install`.' };
    }
    const same = versions.every((v) => v === versions[0]);
    return {
      id: 'remotion',
      label: 'Remotion',
      status: same ? 'ok' : 'error',
      detail: same ? `v${versions[0]}` : `Mismatched versions: ${versions.join(', ')}`,
      hint: same ? null : 'All Remotion packages must use the same version.',
    };
  }

  modelDownloadState(): ModelDownloadState {
    return this.download;
  }

  async startModelDownload(model: WhisperModel): Promise<ModelDownloadState> {
    if (this.download.status === 'downloading') return this.download;
    this.downloadAbort = new AbortController();
    this.download = { model, status: 'downloading', progress: 0, error: null };
    downloadModel(this.ws.modelsDir, model, {
      signal: this.downloadAbort.signal,
      onProgress: (p) => (this.download.progress = p),
    })
      .then(() => (this.download = { model, status: 'done', progress: 1, error: null }))
      .catch((err: Error) => (this.download = { model, status: 'failed', progress: 0, error: err.message }));
    return this.download;
  }
}
