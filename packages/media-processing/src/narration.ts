import { existsSync } from 'node:fs';
import { rm, writeFile } from 'node:fs/promises';
import { runProcess } from './process';

const SAY = '/usr/bin/say';
const VOICE_NAME = /^[\p{L}\p{N} .'_-]{1,64}$/u;

export interface SystemVoice {
  name: string;
  lang: string;
}

export function systemSpeechAvailable(): boolean {
  return process.platform === 'darwin' && existsSync(SAY);
}

/** `say -v '?'` puts the language code just before the sample, with one or more spaces. */
export function parseSystemVoiceList(text: string): SystemVoice[] {
  const voices: SystemVoice[] = [];
  const seen = new Set<string>();
  for (const line of text.split('\n')) {
    const match = /^(.+?)\s+([A-Za-z]{2}(?:_[A-Za-z0-9]+)?)\s+#/.exec(line);
    if (!match) continue;
    const voice = { name: match[1]!.trim(), lang: match[2]! };
    const key = `${voice.name}\0${voice.lang}`;
    if (seen.has(key)) continue;
    seen.add(key);
    voices.push(voice);
  }
  return voices;
}

export async function listSystemVoices(signal?: AbortSignal): Promise<SystemVoice[]> {
  if (!systemSpeechAvailable()) return [];
  const { stdout } = await runProcess(SAY, ['-v', '?'], { signal, timeoutMs: 20_000 });
  return parseSystemVoiceList(stdout);
}

/** Picks an installed voice. A missing Hebrew voice is an error, not a silent fallback to English. */
export async function resolveSystemVoice(preferred: string | null, language: 'he' | 'en', signal?: AbortSignal): Promise<string | null> {
  const voices = await listSystemVoices(signal);
  if (preferred) {
    if (preferred.startsWith('-') || !VOICE_NAME.test(preferred) || !voices.some((voice) => voice.name === preferred)) {
      throw new Error(`The voice "${preferred}" is not installed on this computer.`);
    }
    return preferred;
  }
  if (language === 'he') {
    const hebrew = voices.find((voice) => voice.lang.toLowerCase().startsWith('he'));
    if (!hebrew) throw new Error('No Hebrew speaking voice is installed.');
    return hebrew.name;
  }
  return null;
}

/** Writes an AIFF file with the macOS `say` command. The text is passed as a file, never through a shell. */
export async function synthesizeSpeech(opts: { text: string; aiffPath: string; voice: string | null; rate: number; signal?: AbortSignal }): Promise<void> {
  if (!systemSpeechAvailable()) throw new Error('Spoken narration needs the macOS speech synthesizer, which is not available here.');
  const textFile = `${opts.aiffPath}.txt`;
  await writeFile(textFile, opts.text, 'utf8');
  const args = ['-f', textFile, '-o', opts.aiffPath, '-r', String(Math.round(opts.rate))];
  if (opts.voice) args.push('-v', opts.voice);
  try {
    await runProcess(SAY, args, { signal: opts.signal, timeoutMs: 180_000 });
  } finally {
    await rm(textFile, { force: true });
  }
}
