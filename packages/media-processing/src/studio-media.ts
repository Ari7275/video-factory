import type { MediaTools } from './ffmpeg';
import { runFfmpeg, type FfmpegRunOptions } from './ffmpeg';

const HEX = /^0x[0-9a-fA-F]{6}$/;

/** A flat background plate. Generated videos have no camera footage to show underneath the scenes. */
export async function renderSolidVideo(
  tools: MediaTools,
  output: string,
  spec: { width: number; height: number; fps: number; durationSec: number; color?: string },
  opts: FfmpegRunOptions = {},
) {
  const color = spec.color ?? '0x14181f';
  if (!HEX.test(color)) throw new Error('Invalid background color.');
  const width = even(spec.width);
  const height = even(spec.height);
  const duration = Math.max(0.2, spec.durationSec);
  await runFfmpeg(
    tools,
    ['-f', 'lavfi', '-i', `color=c=${color}:s=${width}x${height}:r=${spec.fps}:d=${duration.toFixed(3)}`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-an', output],
    { ...opts, durationSec: duration },
  );
}

export async function convertToWav(tools: MediaTools, input: string, output: string, opts: FfmpegRunOptions = {}) {
  await runFfmpeg(tools, ['-i', input, '-ac', '1', '-ar', '48000', '-c:a', 'pcm_s16le', output], opts);
}

export async function writeSilenceWav(tools: MediaTools, output: string, durationSec: number, opts: FfmpegRunOptions = {}) {
  const duration = Math.max(0.05, durationSec);
  await runFfmpeg(tools, ['-f', 'lavfi', '-i', `anullsrc=r=48000:cl=mono:d=${duration.toFixed(3)}`, '-c:a', 'pcm_s16le', output], {
    ...opts,
    durationSec: duration,
  });
}

/** Joins wav parts in order. Paths are arguments, not a shell concat script. */
export async function concatAudio(tools: MediaTools, parts: string[], output: string, opts: FfmpegRunOptions = {}) {
  if (!parts.length) throw new Error('No audio to join.');
  if (parts.length === 1) {
    await runFfmpeg(tools, ['-i', parts[0]!, '-c:a', 'pcm_s16le', output], opts);
    return;
  }
  const inputs = parts.flatMap((file) => ['-i', file]);
  const filter = `${parts.map((_, index) => `[${index}:a]`).join('')}concat=n=${parts.length}:v=0:a=1[a]`;
  await runFfmpeg(tools, [...inputs, '-filter_complex', filter, '-map', '[a]', '-c:a', 'pcm_s16le', output], opts);
}

/** Fits a recording to the picture length: trims the end, or pads with silence. */
export async function fitAudioDuration(tools: MediaTools, input: string, output: string, durationSec: number, opts: FfmpegRunOptions = {}) {
  const duration = Math.max(0.2, durationSec);
  await runFfmpeg(
    tools,
    ['-i', input, '-af', `apad=whole_dur=${duration.toFixed(3)}`, '-t', duration.toFixed(3), '-ac', '1', '-ar', '48000', '-c:a', 'pcm_s16le', output],
    { ...opts, durationSec: duration },
  );
}

export async function mixVoiceWithBed(tools: MediaTools, voice: string, bed: string, output: string, durationSec: number, opts: FfmpegRunOptions = {}) {
  const fadeAt = Math.max(0, durationSec - 1).toFixed(2);
  await runFfmpeg(
    tools,
    [
      '-i',
      voice,
      '-i',
      bed,
      '-filter_complex',
      `[1:a]volume=0.12,afade=t=in:d=0.4,afade=t=out:st=${fadeAt}:d=1[m];[0:a][m]amix=inputs=2:duration=first:dropout_transition=0[a]`,
      '-map',
      '[a]',
      '-c:a',
      'pcm_s16le',
      output,
    ],
    { ...opts, durationSec },
  );
}

export async function muxAudioOntoVideo(tools: MediaTools, video: string, audio: string, output: string, opts: FfmpegRunOptions = {}) {
  await runFfmpeg(
    tools,
    ['-i', video, '-i', audio, '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-shortest', '-movflags', '+faststart', output],
    opts,
  );
}

export async function scaleVideo(tools: MediaTools, input: string, output: string, filter: string, hasAudio: boolean, opts: FfmpegRunOptions = {}) {
  await runFfmpeg(
    tools,
    ['-i', input, '-vf', filter, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', ...(hasAudio ? ['-c:a', 'aac', '-b:a', '160k'] : ['-an']), '-movflags', '+faststart', output],
    opts,
  );
}

function even(value: number) {
  return Math.max(2, Math.round(value / 2) * 2);
}
