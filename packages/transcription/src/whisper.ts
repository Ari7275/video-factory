import { readFile, mkdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { Language, ResolvedLanguage, TranscriptData, TranscriptWord, WhisperModel } from '@vf/contracts';
import { runProcess } from '@vf/media-processing';
import { buildSegments } from './segments';

export const WHISPER_DTW_PRESET: Record<WhisperModel, string> = {
  'large-v3-turbo': 'large.v3.turbo',
  'large-v3': 'large.v3',
  medium: 'medium',
  small: 'small',
  base: 'base',
};

export function modelFileName(model: WhisperModel): string {
  return `ggml-${model}.bin`;
}

export interface WhisperOptions {
  binary: string;
  modelPath: string;
  model: WhisperModel;
  language: Language;
  audioPath: string;
  workDir: string;
  durationSec: number;
  signal?: AbortSignal;
  onProgress?: (fraction: number) => void;
  onLog?: (line: string) => void;
  /** Optional vocabulary hint (e.g. from the original script); treated as plain text. */
  promptHint?: string | null;
}

interface WhisperToken {
  text: string;
  p?: number;
  offsets?: { from: number; to: number };
}

interface WhisperJson {
  result?: { language?: string };
  transcription?: Array<{
    offsets: { from: number; to: number };
    text: string;
    tokens?: WhisperToken[];
  }>;
}

export function mapLanguage(code: string | undefined): ResolvedLanguage {
  return code === 'he' || code === 'iw' ? 'he' : 'en';
}

/** Converts whisper.cpp word-level (-ml 1 -sow) JSON into our transcript words. */
export function parseWhisperJson(json: WhisperJson): { language: string | undefined; words: TranscriptWord[] } {
  const words: TranscriptWord[] = [];
  for (const seg of json.transcription ?? []) {
    const text = seg.text.trim();
    if (!text || /^\[.*\]$/.test(text) || /^\(.*\)$/.test(text)) continue;
    const tokens = (seg.tokens ?? []).filter((t) => !/^\[_.*\]$/.test(t.text) && t.text.trim().length > 0);
    const ps = tokens.map((t) => t.p).filter((p): p is number => typeof p === 'number');
    const confidence = ps.length ? Math.round((ps.reduce((a, b) => a + b, 0) / ps.length) * 1000) / 1000 : null;
    let start = seg.offsets.from / 1000;
    let end = seg.offsets.to / 1000;
    if (end < start) end = start;
    const prev = words[words.length - 1];
    if (prev && start < prev.end) start = prev.end;
    if (end < start) end = start;
    // Whisper sometimes emits a fragment without a leading space; glue it to the previous word.
    const glue = prev && !seg.text.startsWith(' ') && /^[\p{L}\p{N}'"׳״-]/u.test(text) && start - prev.end < 0.05;
    if (glue) {
      prev.text += text;
      prev.end = Math.max(prev.end, end);
      continue;
    }
    words.push({ i: words.length, text, start, end, confidence });
  }
  return { language: json.result?.language, words };
}

export async function transcribeWithWhisper(opts: WhisperOptions): Promise<TranscriptData> {
  await mkdir(opts.workDir, { recursive: true });
  const outBase = path.join(opts.workDir, 'whisper');
  await rm(`${outBase}.json`, { force: true });
  const threads = Math.max(2, Math.min(8, os.cpus().length - 2));
  const args = [
    '-m', opts.modelPath,
    '-f', opts.audioPath,
    '-l', opts.language === 'auto' ? 'auto' : opts.language,
    '-t', String(threads),
    '-ml', '1',
    '-sow',
    '-ojf',
    '-of', outBase,
    '-pp',
    '--dtw', WHISPER_DTW_PRESET[opts.model],
  ];
  if (opts.promptHint) args.push('--prompt', opts.promptHint.slice(0, 600));
  await runProcess(opts.binary, args, {
    signal: opts.signal,
    timeoutMs: Math.max(10 * 60_000, opts.durationSec * 20_000),
    onStderrLine: (line) => {
      const m = /progress\s*=\s*(\d+)%/.exec(line);
      if (m) opts.onProgress?.(Number(m[1]) / 100);
      else if (!/^whisper_(model_load|init|backend)|^ggml_|^\s*$/.test(line)) opts.onLog?.(line);
    },
    onStdoutLine: () => undefined,
  });
  const raw = await readFile(`${outBase}.json`, 'utf8');
  const parsed = parseWhisperJson(JSON.parse(raw) as WhisperJson);
  if (!parsed.words.length) {
    throw new Error('No speech was recognized in the audio. Check that the video contains audible speech.');
  }
  const language: ResolvedLanguage = opts.language === 'auto' ? mapLanguage(parsed.language) : opts.language;
  if (opts.language === 'auto' && parsed.language && !['he', 'iw', 'en'].includes(parsed.language)) {
    opts.onLog?.(`Detected language "${parsed.language}" is not officially supported; continuing as English layout.`);
  }
  return {
    language,
    durationSec: opts.durationSec,
    model: opts.model,
    words: parsed.words,
    segments: buildSegments(parsed.words),
    correctedFromScript: false,
  };
}

export async function whisperVersion(binary: string): Promise<string | null> {
  try {
    const { stdout, stderr } = await runProcess(binary, ['--version'], { timeoutMs: 10_000 });
    const text = `${stdout}\n${stderr}`;
    const m = /version[:\s]+v?([\d.]+)/i.exec(text);
    return m ? m[1] : text.trim().split('\n')[0]?.slice(0, 80) ?? null;
  } catch {
    return null;
  }
}
