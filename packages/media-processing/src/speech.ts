import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { MediaTools } from './ffmpeg';
import type { SystemVoice } from './narration';
import { runProcess } from './process';

export const CHATTERBOX_INSTALL = [
  'English narration can use Chatterbox Multilingual V3 on this Mac. Hebrew narration uses the Mac voice, because Chatterbox did not pronounce Hebrew intelligibly here. Nothing is sent to a speech service.',
  'Install it once:',
  'brew install python@3.12',
  'python3.12 -m venv workspace/tools/chatterbox',
  'workspace/tools/chatterbox/bin/pip install -r tools/chatterbox/requirements.txt',
  'Or run `bash scripts/setup-chatterbox.sh` from the project.',
  'The first narration downloads the model weights into the local Hugging Face cache. Later narrations stay offline.',
  'If Chatterbox is not installed, Automatic uses the Mac voice. Choosing Chatterbox explicitly stops instead of switching engines.',
].join('\n');

export const SPEECH_LICENSES = [
  {
    part: 'engine' as const,
    name: 'chatterbox-tts (Python package)',
    terms: 'MIT, copyright 2025 Resemble AI. Commercial use is allowed if that copyright and permission notice stay with the software. There is no warranty and no paid tier in the license.',
  },
  {
    part: 'weights' as const,
    name: 'ResembleAI/chatterbox multilingual weights',
    terms: 'The Hugging Face card lists license: mit and includes Hebrew and English. This app speaks English with t3_mtl23ls_v3.safetensors. The same card says the model has a Llama backbone and acknowledges Llama 3. No separate Llama license file was in the downloaded weights, so the MIT field does not by itself settle commercial use of those weights. Outputs are watermarked with Perth.',
  },
  {
    part: 'voices' as const,
    name: 'Built-in Chatterbox voice and macOS voices',
    terms: 'The built-in Chatterbox voice is the conds.pt file in that MIT bundle, not a separately licensed actor. A reference clip is yours to supply; the model license does not grant someone else’s voice. Carmit, Eddy, and the other `say` voices are Apple system voices under the macOS license.',
  },
];

const NOVELTY_ENGLISH = /bad news|bahh|bells|boing|bubbles|cellos|wobble|zarvox|trinoids|whisper|organ|superstar/i;
const PREFERRED_ENGLISH = ['Eddy (English (US))', 'Samantha', 'Alex', 'Daniel'];

export function chatterboxPython(workspaceRoot: string): string | null {
  const fromEnv = process.env.VF_CHATTERBOX_PYTHON?.trim();
  const candidates = [fromEnv, path.join(workspaceRoot, 'tools', 'chatterbox', 'bin', 'python')].filter((item): item is string => !!item);
  return candidates.find((candidate) => existsSync(candidate)) ?? null;
}

/**
 * Chatterbox speaks English on this Mac. Hebrew samples from the built-in voice
 * were not the script, so Hebrew stays on the Mac voice even when Chatterbox is selected.
 */
export function chooseSpeechEngine(
  requested: 'auto' | 'chatterbox' | 'system',
  installed: boolean,
  language: 'he' | 'en',
): { engine: 'chatterbox' | 'system'; unavailable: boolean; hebrewOnMac: boolean } {
  if (requested === 'chatterbox' && !installed) return { engine: 'chatterbox', unavailable: true, hebrewOnMac: false };
  if (language === 'he') return { engine: 'system', unavailable: false, hebrewOnMac: requested !== 'system' && installed };
  if (requested === 'system') return { engine: 'system', unavailable: false, hebrewOnMac: false };
  if (requested === 'chatterbox') return { engine: 'chatterbox', unavailable: !installed, hebrewOnMac: false };
  return { engine: installed ? 'chatterbox' : 'system', unavailable: false, hebrewOnMac: false };
}

/** 165 is the Mac’s normal rate and Chatterbox’s natural pace. The result stays inside one ffmpeg atempo stage. */
export function speechTempo(rate: number): number {
  return Math.min(2, Math.max(0.5, Math.round((rate / 165) * 1000) / 1000));
}

export function speechLanguage(text: string, requested: 'auto' | 'he' | 'en' = 'auto'): 'he' | 'en' {
  if (requested === 'he' || requested === 'en') return requested;
  const hebrew = text.match(/\p{Script=Hebrew}/gu)?.length ?? 0;
  const latin = text.match(/\p{Script=Latin}/gu)?.length ?? 0;
  return hebrew > latin ? 'he' : 'en';
}

export function isNarrationVoice(voice: SystemVoice): boolean {
  const language = voiceLanguage(voice.lang);
  if (language === 'other') return false;
  return !(language === 'en' && NOVELTY_ENGLISH.test(voice.name));
}

export function voiceLanguage(code: string): 'he' | 'en' | 'other' {
  const lang = code.toLowerCase();
  if (lang.startsWith('he')) return 'he';
  if (lang.startsWith('en')) return 'en';
  return 'other';
}

/** An installed voice for the narration language. English never follows a Hebrew system default. */
export function pickSystemVoice(voices: SystemVoice[], language: 'he' | 'en', preferred: string | null): string {
  if (preferred) {
    if (preferred.startsWith('-') || !/^[\p{L}\p{N} .'_()-]{1,80}$/u.test(preferred)) {
      throw new Error(`The voice "${preferred}" is not a usable voice name.`);
    }
    const match = voices.find((voice) => voice.name === preferred);
    if (!match) throw new Error(`The voice "${preferred}" is not installed on this computer.`);
    const actual = voiceLanguage(match.lang);
    if (actual !== language) throw new Error(`"${preferred}" is a ${match.lang} voice, not ${language === 'he' ? 'Hebrew' : 'English'}.`);
    return match.name;
  }
  if (language === 'he') {
    const hebrew = voices.find((voice) => voiceLanguage(voice.lang) === 'he');
    if (!hebrew) {
      throw new Error('No Hebrew speaking voice is installed. In System Settings, open Accessibility → Spoken Content → System Voice → Manage Voices, and download Hebrew (Carmit).');
    }
    return hebrew.name;
  }
  for (const name of PREFERRED_ENGLISH) {
    const found = voices.find((voice) => voice.name === name);
    if (found) return found.name;
  }
  const english = voices.find((voice) => voiceLanguage(voice.lang) === 'en' && !NOVELTY_ENGLISH.test(voice.name));
  if (!english) throw new Error('No English speaking voice is installed. Download an English voice in System Settings → Accessibility → Spoken Content.');
  return english.name;
}

export function systemSpeechReady(): boolean {
  return process.platform === 'darwin' && existsSync('/usr/bin/say');
}

export async function applySpeechTempo(tools: MediaTools, input: string, output: string, rate: number, signal?: AbortSignal): Promise<void> {
  const tempo = speechTempo(rate);
  if (Math.abs(tempo - 1) < 0.03) {
    if (input !== output) {
      const { copyFile } = await import('node:fs/promises');
      await copyFile(input, output);
    }
    return;
  }
  await runProcess(tools.ffmpeg, ['-hide_banner', '-nostdin', '-y', '-i', input, '-filter:a', `atempo=${tempo.toFixed(3)}`, output], {
    signal,
    timeoutMs: 120_000,
  });
}

export interface ChatterboxSceneResult {
  id: string;
  generateSec: number;
  durationSec: number;
  wav: string;
}

export interface ChatterboxRunResult {
  engine: 'chatterbox';
  device: string;
  language: 'he' | 'en';
  loadSec: number;
  maxRssBytes: number;
  sampleRate: number;
  scenes: ChatterboxSceneResult[];
}

/** One local process for every scene, so the model loads once. A failure does not start another engine. */
export async function synthesizeChatterbox(opts: {
  python: string;
  script: string;
  language: 'he' | 'en';
  reference?: string | null;
  scenes: { id: string; text: string; wav: string }[];
  workDir: string;
  signal?: AbortSignal;
}): Promise<ChatterboxRunResult> {
  await mkdir(opts.workDir, { recursive: true });
  const job = path.join(opts.workDir, 'chatterbox-job.json');
  await writeFile(
    job,
    JSON.stringify({
      language: opts.language,
      reference: opts.reference ?? null,
      scenes: opts.scenes,
    }),
  );
  const env: NodeJS.ProcessEnv = { ...process.env, PYTHONUNBUFFERED: '1', HF_HUB_DISABLE_TELEMETRY: '1', PYTORCH_ENABLE_MPS_FALLBACK: '1' };
  for (const key of ['OPENAI_API_KEY', 'OPENAI_BASE_URL', 'ELEVENLABS_API_KEY', 'ELEVEN_API_KEY']) delete env[key];
  const { stdout, stderr } = await runProcess(opts.python, [opts.script, job], {
    signal: opts.signal,
    timeoutMs: 30 * 60_000,
    env,
  });
  const line = stdout.split('\n').map((item) => item.trim()).reverse().find((item) => item.startsWith('CHATTERBOX_RESULT '));
  if (!line) throw new Error(stderr.trim().slice(-800) || 'Chatterbox finished without a result.');
  const parsed = JSON.parse(line.slice('CHATTERBOX_RESULT '.length)) as ChatterboxRunResult;
  if (parsed.engine !== 'chatterbox' || !Array.isArray(parsed.scenes)) throw new Error('Chatterbox returned an unexpected result.');
  return parsed;
}
