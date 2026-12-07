import { randomUUID } from 'node:crypto';
import { copyFile, mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { MediaProbeSchema, type MediaProbe, type SilenceInterval } from '@vf/contracts';
import { runProcess, ProcessError } from './process';

export interface MediaTools {
  ffmpeg: string;
  ffprobe: string;
}

export interface FfmpegRunOptions {
  signal?: AbortSignal;
  /** Expected output duration, used to compute progress fraction. */
  durationSec?: number;
  onProgress?: (fraction: number) => void;
  onLog?: (line: string) => void;
  timeoutMs?: number;
}

const BASE_ARGS = ['-hide_banner', '-nostdin', '-y'];

export async function runFfmpeg(tools: MediaTools, args: string[], opts: FfmpegRunOptions = {}) {
  const withProgress = opts.onProgress && opts.durationSec ? ['-progress', 'pipe:1', '-nostats'] : [];
  return runProcess(tools.ffmpeg, [...BASE_ARGS, ...withProgress, ...args], {
    signal: opts.signal,
    timeoutMs: opts.timeoutMs,
    onStdoutLine: (line) => {
      if (!opts.onProgress || !opts.durationSec) return;
      const m = /^out_time_(?:us|ms)=(\d+)/.exec(line);
      if (m) opts.onProgress(Math.min(1, Number(m[1]) / 1e6 / opts.durationSec));
    },
    onStderrLine: opts.onLog,
  });
}

function parseRate(rate: string | undefined): number {
  if (!rate) return 0;
  const [n, d] = rate.split('/').map(Number);
  if (!d) return n || 0;
  return n / d;
}

interface RawStream {
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
  avg_frame_rate?: string;
  r_frame_rate?: string;
  pix_fmt?: string;
  nb_frames?: string;
  sample_rate?: string;
  channels?: number;
  tags?: Record<string, string>;
  side_data_list?: Array<{ rotation?: number | string; side_data_type?: string }>;
  disposition?: { attached_pic?: number };
}

export function parseProbeJson(json: unknown): MediaProbe {
  const raw = json as { format?: Record<string, string>; streams?: RawStream[] };
  const streams = raw.streams ?? [];
  const v = streams.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic);
  const a = streams.find((s) => s.codec_type === 'audio');
  let rotation = 0;
  if (v) {
    const sd = v.side_data_list?.find((d) => d.rotation !== undefined);
    rotation = Number(sd?.rotation ?? v.tags?.rotate ?? 0) || 0;
    rotation = ((Math.round(rotation) % 360) + 360) % 360;
  }
  const swap = rotation === 90 || rotation === 270;
  const fps = v ? parseRate(v.avg_frame_rate) || parseRate(v.r_frame_rate) : 0;
  return MediaProbeSchema.parse({
    formatName: raw.format?.format_name ?? 'unknown',
    durationSec: Number(raw.format?.duration ?? 0),
    sizeBytes: Number(raw.format?.size ?? 0),
    bitRate: raw.format?.bit_rate ? Number(raw.format.bit_rate) : null,
    video: v
      ? {
          codec: v.codec_name ?? 'unknown',
          width: v.width ?? 0,
          height: v.height ?? 0,
          displayWidth: swap ? (v.height ?? 0) : (v.width ?? 0),
          displayHeight: swap ? (v.width ?? 0) : (v.height ?? 0),
          rotation,
          fps: Math.round(fps * 1000) / 1000,
          pixelFormat: v.pix_fmt ?? null,
          frameCount: v.nb_frames ? Number(v.nb_frames) : null,
        }
      : null,
    audio: a
      ? { codec: a.codec_name ?? 'unknown', sampleRate: Number(a.sample_rate ?? 0), channels: a.channels ?? 0 }
      : null,
  });
}

export async function probeMedia(tools: MediaTools, file: string, signal?: AbortSignal): Promise<MediaProbe> {
  const { stdout } = await runProcess(
    tools.ffprobe,
    ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file],
    { signal, timeoutMs: 60_000 },
  );
  let json: unknown;
  try {
    json = JSON.parse(stdout);
  } catch {
    throw new Error('ffprobe returned unreadable output; the file is probably not a valid media file.');
  }
  return parseProbeJson(json);
}

export interface MediaValidationLimits {
  maxDurationSec: number;
  minDurationSec: number;
}

/** Returns a list of human-readable problems; empty means the media is usable. */
export function validateProbe(probe: MediaProbe, limits: MediaValidationLimits): string[] {
  const problems: string[] = [];
  if (!probe.video) problems.push('The file has no video stream.');
  if (probe.durationSec < limits.minDurationSec)
    problems.push(`The video is too short (${probe.durationSec.toFixed(1)}s, minimum ${limits.minDurationSec}s).`);
  if (probe.durationSec > limits.maxDurationSec)
    problems.push(`The video is too long (${Math.round(probe.durationSec)}s, maximum ${limits.maxDurationSec}s).`);
  if (probe.video && (probe.video.width < 160 || probe.video.height < 160))
    problems.push('The video resolution is too small.');
  return problems;
}

const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);

export function normalizedDimensions(displayWidth: number, displayHeight: number, maxLongSide = 1920) {
  const long = Math.max(displayWidth, displayHeight);
  const f = Math.min(1, maxLongSide / long);
  return { width: even(displayWidth * f), height: even(displayHeight * f) };
}

/** Keeps the source frame rate when it is a standard one (24–60), otherwise 30 fps. */
export function normalizedFps(sourceFps: number): number {
  const r = Math.round(sourceFps);
  return r >= 23 && r <= 60 ? r : 30;
}

/**
 * Re-encodes to constant-frame-rate H.264/AAC with rotation applied, even dimensions,
 * yuv420p and dense keyframes for accurate seeking. Videos without audio get a silent
 * track so every later stage can treat media uniformly.
 */
export async function normalizeVideo(
  tools: MediaTools,
  input: string,
  output: string,
  probe: MediaProbe,
  opts: FfmpegRunOptions = {},
) {
  if (!probe.video) throw new Error('No video stream to normalize');
  const { width, height } = normalizedDimensions(probe.video.displayWidth, probe.video.displayHeight);
  const fps = normalizedFps(probe.video.fps);
  const audioIn = probe.audio ? ['-map', '0:a:0'] : ['-map', '1:a:0', '-shortest'];
  await runFfmpeg(
    tools,
    [
      '-i', input,
      ...(probe.audio ? [] : ['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo']),
      '-map', '0:v:0', ...audioIn,
      '-vf', `scale=${width}:${height}:flags=lanczos,setsar=1,fps=${fps},format=yuv420p`,
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '17', '-g', String(fps), '-bf', '0',
      '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2',
      '-metadata:s:v:0', 'rotate=0',
      '-movflags', '+faststart',
      output,
    ],
    { ...opts, durationSec: probe.durationSec },
  );
}

/** 16 kHz mono PCM, the format whisper.cpp expects. */
export async function extractSpeechAudio(tools: MediaTools, input: string, output: string, opts: FfmpegRunOptions = {}) {
  await runFfmpeg(tools, ['-i', input, '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', output], opts);
}

export function parseSilenceDetect(stderr: string, totalDuration: number): SilenceInterval[] {
  const out: SilenceInterval[] = [];
  let start: number | null = null;
  for (const line of stderr.split(/\r?\n/)) {
    const s = /silence_start:\s*(-?[\d.]+)/.exec(line);
    if (s) start = Math.max(0, Number(s[1]));
    const e = /silence_end:\s*([\d.]+)/.exec(line);
    if (e && start !== null) {
      out.push({ start, end: Number(e[1]) });
      start = null;
    }
  }
  if (start !== null) out.push({ start, end: totalDuration });
  return out;
}

export async function detectSilence(
  tools: MediaTools,
  input: string,
  durationSec: number,
  opts: FfmpegRunOptions & { noiseDb?: number; minSilenceSec?: number } = {},
): Promise<SilenceInterval[]> {
  const noise = opts.noiseDb ?? -35;
  const d = opts.minSilenceSec ?? 0.3;
  const { stderr } = await runFfmpeg(
    tools,
    ['-i', input, '-af', `silencedetect=noise=${noise}dB:d=${d}`, '-f', 'null', '-'],
    { signal: opts.signal },
  );
  return parseSilenceDetect(stderr, durationSec);
}

export async function extractFrame(
  tools: MediaTools,
  input: string,
  atSec: number,
  output: string,
  opts: { width?: number; signal?: AbortSignal } = {},
) {
  const vf = opts.width ? ['-vf', `scale=${opts.width}:-2`] : [];
  await runFfmpeg(
    tools,
    ['-ss', Math.max(0, atSec).toFixed(3), '-i', input, '-frames:v', '1', ...vf, output],
    { signal: opts.signal, timeoutMs: 60_000 },
  );
}

export interface AssembleSegment {
  start: number;
  end: number;
  /** Playback rate. 1 leaves timing unchanged. */
  speed?: number;
}

export interface AssembleSoundEffect {
  path: string;
  /** Output time in seconds. */
  atSec: number;
  gain?: number;
}

export interface AssembleOptions extends FfmpegRunOptions {
  musicPath?: string | null;
  /** Linear gain applied to music before ducking. */
  musicGain?: number;
  /** Loudness normalization plus light high-pass/denoise. When false, the original audio is left untouched. */
  audioEnhance: boolean;
  soundEffects?: AssembleSoundEffect[];
  /** Optional filter applied to the base video (e.g. eq=...). */
  videoFilter?: string | null;
  /** Fade the mixed audio in and out, in seconds. 0 leaves the envelope alone. */
  audioFadeSec?: number;
}

function atempoChain(speed: number): string {
  const parts: string[] = [];
  let s = speed;
  while (s > 2.0 + 1e-4) {
    parts.push('atempo=2');
    s /= 2;
  }
  while (s < 0.5 - 1e-4) {
    parts.push('atempo=0.5');
    s /= 0.5;
  }
  parts.push(`atempo=${s.toFixed(4)}`);
  return parts.join(',');
}

/**
 * Builds the filter graph that cuts segments, smooths audio joins and mixes optional music and
 * sound effects. A single full-length segment with no audio options leaves the audio unprocessed.
 */
export function buildAssembleFilter(segments: AssembleSegment[], opts: AssembleOptions): string {
  const parts: string[] = [];
  const fade = 0.012;
  const multi = segments.length > 1;
  const outLen = (s: AssembleSegment) => (s.end - s.start) / (s.speed && s.speed > 0 ? s.speed : 1);
  segments.forEach((s, k) => {
    const speed = s.speed && s.speed > 0 ? s.speed : 1;
    const changed = Math.abs(speed - 1) > 0.01;
    const len = outLen(s);
    const pts = changed ? `setpts=(PTS-STARTPTS)/${speed.toFixed(4)}` : 'setpts=PTS-STARTPTS';
    parts.push(`[0:v]trim=start=${s.start.toFixed(4)}:end=${s.end.toFixed(4)},${pts}[v${k}]`);
    const joinFades = multi ? `,afade=t=in:d=${fade},afade=t=out:st=${Math.max(0, len - fade).toFixed(4)}:d=${fade}` : '';
    const tempo = changed ? `,${atempoChain(speed)}` : '';
    parts.push(`[0:a]atrim=start=${s.start.toFixed(4)}:end=${s.end.toFixed(4)},asetpts=PTS-STARTPTS${tempo}${joinFades}[a${k}]`);
  });
  const concatInputs = segments.map((_, k) => `[v${k}][a${k}]`).join('');
  parts.push(`${concatInputs}concat=n=${segments.length}:v=1:a=1[vcat][acat]`);
  parts.push(opts.videoFilter ? `[vcat]${opts.videoFilter},format=yuv420p[vout]` : `[vcat]format=yuv420p[vout]`);
  const enhance = opts.audioEnhance ? 'highpass=f=70,afftdn=nf=-25,loudnorm=I=-14:TP=-1.5:LRA=11,' : '';
  parts.push(`[acat]${enhance}aresample=48000[main]`);

  let current = 'main';
  let input = 1;
  const total = segments.reduce((sum, s) => sum + outLen(s), 0);
  if (opts.musicPath) {
    const gain = opts.musicGain ?? 0.16;
    parts.push(
      `[${input++}:a]aresample=48000,atrim=end=${total.toFixed(3)},volume=${gain},` +
        `afade=t=in:d=1.5,afade=t=out:st=${Math.max(0, total - 2.5).toFixed(3)}:d=2.5[music]`,
    );
    parts.push(`[main]asplit=2[m1][m2]`);
    parts.push(`[music][m2]sidechaincompress=threshold=0.02:ratio=6:attack=15:release=450[ducked]`);
    parts.push(`[m1][ducked]amix=inputs=2:duration=first:normalize=0[withmusic]`);
    current = 'withmusic';
  }
  const sfx = opts.soundEffects ?? [];
  if (sfx.length) {
    const labels = sfx.map((s, k) => {
      const ms = Math.max(0, Math.round(s.atSec * 1000));
      parts.push(`[${input++}:a]aresample=48000,volume=${(s.gain ?? 0.5).toFixed(2)},adelay=${ms}|${ms}[fx${k}]`);
      return `[fx${k}]`;
    });
    parts.push(`[${current}]${labels.join('')}amix=inputs=${sfx.length + 1}:duration=first:normalize=0[withfx]`);
    current = 'withfx';
  }
  const fadeSec = opts.audioFadeSec ?? 0;
  parts.push(
    fadeSec > 0
      ? `[${current}]afade=t=in:d=${fadeSec.toFixed(3)},afade=t=out:st=${Math.max(0, total - fadeSec).toFixed(3)}:d=${fadeSec.toFixed(3)}[aout]`
      : `[${current}]anull[aout]`,
  );
  return parts.join(';');
}

export async function assembleCuts(
  tools: MediaTools,
  input: string,
  output: string,
  segments: AssembleSegment[],
  opts: AssembleOptions,
) {
  if (!segments.length) throw new Error('Cannot assemble a video with no kept segments');
  const total = segments.reduce((sum, s) => sum + (s.end - s.start) / (s.speed && s.speed > 0 ? s.speed : 1), 0);
  const musicInput = opts.musicPath ? ['-stream_loop', '-1', '-i', opts.musicPath] : [];
  const sfxInputs = (opts.soundEffects ?? []).flatMap((s) => ['-i', s.path]);
  await runFfmpeg(
    tools,
    [
      '-i', input,
      ...musicInput,
      ...sfxInputs,
      '-filter_complex', buildAssembleFilter(segments, opts),
      '-map', '[vout]', '-map', '[aout]',
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '17', '-g', '30', '-bf', '0', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2',
      '-t', total.toFixed(3),
      '-movflags', '+faststart',
      output,
    ],
    { ...opts, durationSec: total },
  );
}

const MOOD_CHORDS: Record<string, number[][]> = {
  calm: [
    [220.0, 261.63, 329.63],
    [174.61, 220.0, 261.63],
    [196.0, 246.94, 293.66],
    [164.81, 196.0, 246.94],
  ],
  uplifting: [
    [261.63, 329.63, 392.0],
    [196.0, 246.94, 293.66],
    [220.0, 261.63, 329.63],
    [174.61, 220.0, 261.63],
  ],
  focused: [
    [146.83, 220.0, 293.66],
    [130.81, 196.0, 261.63],
    [146.83, 220.0, 293.66],
    [116.54, 174.61, 233.08],
  ],
  energetic: [
    [196.0, 246.94, 293.66],
    [164.81, 196.0, 246.94],
    [130.81, 164.81, 196.0],
    [146.83, 185.0, 220.0],
  ],
};

/** Builds a deterministic ambient pad expression: 4-chord progression, 8s per chord, soft envelope. */
export function ambientPadExpression(mood: string): string {
  const chords = MOOD_CHORDS[mood] ?? MOOD_CHORDS.calm;
  const pulse = mood === 'energetic' ? '(0.7+0.3*abs(sin(2*PI*1.0*t)))' : '1';
  const voices = [0, 1, 2].map((v) => {
    const f = `if(lt(mod(t,32),8),${chords[0][v]},if(lt(mod(t,32),16),${chords[1][v]},if(lt(mod(t,32),24),${chords[2][v]},${chords[3][v]})))`;
    const amp = [1, 0.7, 0.55][v];
    return `${amp}*sin(2*PI*${f}*t)`;
  });
  const env = 'min(1,min(mod(t,8)/0.8,(8-mod(t,8))/0.8))';
  return `0.11*(${voices.join('+')})*${env}*${pulse}*(0.85+0.15*sin(2*PI*0.07*t))`;
}

/** Synthesizes a royalty-free ambient music bed locally (no network, no external assets). */
export async function generateAmbientBed(
  tools: MediaTools,
  output: string,
  durationSec: number,
  mood: string,
  opts: FfmpegRunOptions = {},
) {
  const d = Math.ceil(durationSec + 2);
  await runFfmpeg(
    tools,
    [
      '-f', 'lavfi',
      '-i', `aevalsrc='${ambientPadExpression(mood)}':s=48000:d=${d}`,
      '-af', 'lowpass=f=1600,aecho=0.8:0.6:180|360:0.3|0.2,pan=stereo|c0=c0|c1=c0,loudnorm=I=-20:TP=-3',
      '-c:a', 'aac', '-b:a', '160k',
      output,
    ],
    { ...opts, durationSec: d },
  );
}

const SFX_EXPRESSIONS: Record<string, { expr: string; d: number; filter: string }> = {
  whoosh: { expr: '(random(0)*2-1)*pow(sin(PI*t/0.5),2)', d: 0.5, filter: 'highpass=f=400,lowpass=f=5000' },
  pop: { expr: 'sin(2*PI*(900-700*t/0.09)*t)*exp(-t*38)', d: 0.12, filter: 'anull' },
  click: { expr: 'sin(2*PI*2400*t)*exp(-t*320)', d: 0.04, filter: 'anull' },
  ding: { expr: '(sin(2*PI*1318.5*t)+0.45*sin(2*PI*2637*t))*exp(-t*4.5)', d: 1.1, filter: 'anull' },
  riser: { expr: '(random(0)*2-1)*pow(t/1.2,2)', d: 1.2, filter: 'highpass=f=800,lowpass=f=9000' },
};

/** Synthesizes a short sound effect locally (no bundled or downloaded assets). */
export async function generateSoundEffect(tools: MediaTools, output: string, kind: string, opts: FfmpegRunOptions = {}) {
  const s = SFX_EXPRESSIONS[kind] ?? SFX_EXPRESSIONS.pop;
  await runFfmpeg(
    tools,
    ['-f', 'lavfi', '-i', `aevalsrc='${s.expr}':s=48000:d=${s.d}`, '-af', `${s.filter},volume=0.9,pan=stereo|c0=c0|c1=c0`, '-c:a', 'pcm_s16le', output],
    opts,
  );
}

export function parseSceneChanges(stderr: string): number[] {
  const out: number[] = [];
  for (const line of stderr.split(/\r?\n/)) {
    if (!line.includes('showinfo')) continue;
    const m = /pts_time:\s*([\d.]+)/.exec(line);
    if (m) out.push(Math.round(Number(m[1]) * 100) / 100);
  }
  return out;
}

/** Scene-change timestamps (content-agnostic; works for any footage). */
export async function detectSceneChanges(tools: MediaTools, input: string, threshold = 0.3, signal?: AbortSignal): Promise<number[]> {
  const { stderr } = await runFfmpeg(tools, ['-i', input, '-an', '-vf', `scale=240:-2,select='gt(scene,${threshold})',showinfo`, '-f', 'null', '-'], {
    signal,
  });
  return parseSceneChanges(stderr);
}

/** Extracts frames at the given times and tiles them into one contact-sheet image. */
export async function buildContactSheet(
  tools: MediaTools,
  input: string,
  times: number[],
  workDir: string,
  output: string,
  opts: { columns: number; signal?: AbortSignal; onProgress?: (f: number) => void },
) {
  const scale = "scale='if(gt(iw,ih),360,-2)':'if(gt(iw,ih),-2,360)'";
  for (let k = 0; k < times.length; k++) {
    const file = `${workDir}/frame-${String(k + 1).padStart(2, '0')}.jpg`;
    await runFfmpeg(tools, ['-ss', times[k].toFixed(3), '-i', input, '-frames:v', '1', '-vf', scale, '-q:v', '4', file], { signal: opts.signal, timeoutMs: 60_000 });
    opts.onProgress?.((k + 1) / (times.length + 1));
  }
  const rows = Math.ceil(times.length / opts.columns);
  await runFfmpeg(
    tools,
    ['-framerate', '1', '-i', `${workDir}/frame-%02d.jpg`, '-vf', `tile=${opts.columns}x${rows}:padding=6:color=black`, '-frames:v', '1', '-q:v', '4', output],
    { signal: opts.signal, timeoutMs: 60_000 },
  );
}

/** Tiles already-rendered stills into one contact sheet, left to right, then top to bottom. */
export async function tileImages(tools: MediaTools, images: string[], output: string, columns: number, signal?: AbortSignal) {
  if (!images.length) return;
  if (images.length === 1) {
    await runFfmpeg(tools, ['-i', images[0], '-q:v', '4', output], { signal, timeoutMs: 60_000 });
    return;
  }
  const cols = Math.max(1, Math.min(columns, images.length));
  const rows = Math.ceil(images.length / cols);
  // `tile` reads frames from one input. Separate `-i` files leave every cell but the first empty.
  const work = path.join(path.dirname(output), `.tile-${randomUUID()}`);
  await mkdir(work, { recursive: true });
  try {
    for (let i = 0; i < images.length; i++) {
      await copyFile(images[i], path.join(work, `frame-${String(i + 1).padStart(2, '0')}.png`));
    }
    await runFfmpeg(
      tools,
      ['-framerate', '1', '-start_number', '1', '-i', path.join(work, 'frame-%02d.png'), '-vf', `tile=${cols}x${rows}:padding=8:color=0x111111`, '-frames:v', '1', '-q:v', '4', output],
      { signal, timeoutMs: 60_000 },
    );
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

export async function remuxFaststart(tools: MediaTools, input: string, output: string, signal?: AbortSignal) {
  await runFfmpeg(tools, ['-i', input, '-c', 'copy', '-movflags', '+faststart', output], { signal });
}

export interface SignalAnalysis {
  meanVolumeDb: number | null;
  maxVolumeDb: number | null;
  blackIntervals: SilenceInterval[];
}

export function parseSignalAnalysis(stderr: string): SignalAnalysis {
  const mean = /mean_volume:\s*(-?[\d.]+|-inf) dB/.exec(stderr);
  const max = /max_volume:\s*(-?[\d.]+|-inf) dB/.exec(stderr);
  const black: SilenceInterval[] = [];
  for (const m of stderr.matchAll(/black_start:([\d.]+)\s+black_end:([\d.]+)/g)) {
    black.push({ start: Number(m[1]), end: Number(m[2]) });
  }
  const num = (m: RegExpExecArray | null) => (m ? (m[1] === '-inf' ? -Infinity : Number(m[1])) : null);
  return { meanVolumeDb: num(mean), maxVolumeDb: num(max), blackIntervals: black };
}

export async function analyzeSignal(tools: MediaTools, input: string, signal?: AbortSignal): Promise<SignalAnalysis> {
  const { stderr } = await runFfmpeg(
    tools,
    ['-i', input, '-vf', 'blackdetect=d=1.0:pix_th=0.08', '-af', 'volumedetect', '-f', 'null', '-'],
    { signal },
  );
  return parseSignalAnalysis(stderr);
}

/** Checks whether an MP4 has its moov atom before mdat (web-optimized fast start). */
export async function hasFaststart(file: string): Promise<boolean> {
  const { open } = await import('node:fs/promises');
  const fh = await open(file, 'r');
  try {
    const buf = Buffer.alloc(8);
    let offset = 0;
    for (let i = 0; i < 32; i++) {
      const { bytesRead } = await fh.read(buf, 0, 8, offset);
      if (bytesRead < 8) return false;
      let size = buf.readUInt32BE(0);
      const type = buf.toString('latin1', 4, 8);
      if (type === 'moov') return true;
      if (type === 'mdat') return false;
      if (size === 1) {
        const big = Buffer.alloc(8);
        await fh.read(big, 0, 8, offset + 8);
        size = Number(big.readBigUInt64BE(0));
      }
      if (size < 8) return false;
      offset += size;
    }
    return false;
  } finally {
    await fh.close();
  }
}

export { ProcessError };
