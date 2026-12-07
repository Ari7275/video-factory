import { createWriteStream, existsSync } from 'node:fs';
import { mkdir, rename, stat, unlink } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { WhisperModel } from '@vf/contracts';
import { modelFileName } from './whisper';

const MODEL_BASE_URL = 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main';

/** Approximate sizes, used for health checks to detect truncated downloads. */
export const MODEL_MIN_BYTES: Record<WhisperModel, number> = {
  'large-v3-turbo': 1_500_000_000,
  'large-v3': 3_000_000_000,
  medium: 1_400_000_000,
  small: 460_000_000,
  base: 140_000_000,
};

export function modelPath(modelsDir: string, model: WhisperModel): string {
  return path.join(modelsDir, modelFileName(model));
}

export async function isModelPresent(modelsDir: string, model: WhisperModel): Promise<boolean> {
  const file = modelPath(modelsDir, model);
  if (!existsSync(file)) return false;
  const s = await stat(file);
  return s.size >= MODEL_MIN_BYTES[model];
}

export async function downloadModel(
  modelsDir: string,
  model: WhisperModel,
  opts: { signal?: AbortSignal; onProgress?: (fraction: number) => void } = {},
): Promise<string> {
  await mkdir(modelsDir, { recursive: true });
  const target = modelPath(modelsDir, model);
  const part = `${target}.part`;
  const res = await fetch(`${MODEL_BASE_URL}/${modelFileName(model)}`, { signal: opts.signal, redirect: 'follow' });
  if (!res.ok || !res.body) throw new Error(`Model download failed: HTTP ${res.status}`);
  const total = Number(res.headers.get('content-length') ?? 0);
  let received = 0;
  const body = Readable.fromWeb(res.body as import('node:stream/web').ReadableStream);
  body.on('data', (chunk: Buffer) => {
    received += chunk.length;
    if (total) opts.onProgress?.(received / total);
  });
  try {
    await pipeline(body, createWriteStream(part), { signal: opts.signal });
    await rename(part, target);
  } catch (err) {
    await unlink(part).catch(() => undefined);
    throw err;
  }
  return target;
}
