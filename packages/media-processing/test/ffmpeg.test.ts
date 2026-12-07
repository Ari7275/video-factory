import { describe, expect, it } from 'vitest';
import {
  buildAssembleFilter,
  normalizedDimensions,
  normalizedFps,
  parseProbeJson,
  parseSceneChanges,
  parseSignalAnalysis,
  parseSilenceDetect,
  validateProbe,
} from '../src/ffmpeg';
import { ProcessError, runProcess } from '../src/process';

const probeJson = (rotation?: number) => ({
  format: { format_name: 'mov,mp4', duration: '42.5', size: '1000', bit_rate: '2000' },
  streams: [
    {
      codec_type: 'video',
      codec_name: 'h264',
      width: 1920,
      height: 1080,
      avg_frame_rate: '30000/1001',
      pix_fmt: 'yuv420p',
      side_data_list: rotation === undefined ? [] : [{ rotation }],
    },
    { codec_type: 'audio', codec_name: 'aac', sample_rate: '48000', channels: 2 },
  ],
});

describe('parseProbeJson', () => {
  it('reads format, streams and frame rate', () => {
    const p = parseProbeJson(probeJson());
    expect(p.durationSec).toBe(42.5);
    expect(p.video).toMatchObject({ codec: 'h264', displayWidth: 1920, displayHeight: 1080, rotation: 0, fps: 29.97 });
    expect(p.audio).toMatchObject({ codec: 'aac', sampleRate: 48000, channels: 2 });
  });

  it('applies rotation metadata to display dimensions (portrait phone video)', () => {
    const p = parseProbeJson(probeJson(-90));
    expect(p.video).toMatchObject({ rotation: 270, displayWidth: 1080, displayHeight: 1920 });
  });

  it('flags unusable media', () => {
    const p = parseProbeJson({ format: { duration: '0.5' }, streams: [{ codec_type: 'video', width: 100, height: 100 }] });
    const problems = validateProbe(p, { minDurationSec: 1, maxDurationSec: 600 });
    expect(problems.join(' ')).not.toMatch(/audio/);
    expect(problems.join(' ')).toMatch(/too short/);
    expect(problems.join(' ')).toMatch(/too small/);
  });
});

describe('ffmpeg output parsers', () => {
  it('parses silencedetect output, closing an open interval at the end', () => {
    const stderr = [
      '[silencedetect @ 0x1] silence_start: 1.25',
      '[silencedetect @ 0x1] silence_end: 2.5 | silence_duration: 1.25',
      '[silencedetect @ 0x1] silence_start: 9.1',
    ].join('\n');
    expect(parseSilenceDetect(stderr, 10)).toEqual([
      { start: 1.25, end: 2.5 },
      { start: 9.1, end: 10 },
    ]);
  });

  it('parses blackdetect and volumedetect output', () => {
    const a = parseSignalAnalysis('[blackdetect @ 0x2] black_start:0 black_end:0.5 black_duration:0.5\n[Parsed_volumedetect_1 @ 0x3] mean_volume: -21.3 dB\n[Parsed_volumedetect_1 @ 0x3] max_volume: -1.2 dB');
    expect(a.meanVolumeDb).toBe(-21.3);
    expect(a.maxVolumeDb).toBe(-1.2);
    expect(a.blackIntervals).toEqual([{ start: 0, end: 0.5 }]);
  });

  it('produces even, bounded normalized dimensions', () => {
    expect(normalizedDimensions(3840, 2160)).toEqual({ width: 1920, height: 1080 });
    expect(normalizedDimensions(1081, 1921)).toEqual({ width: 1080, height: 1920 });
    expect(normalizedDimensions(720, 1280)).toEqual({ width: 720, height: 1280 });
  });

  it('builds a concat filter graph with one trim per segment', () => {
    const filter = buildAssembleFilter(
      [
        { start: 0, end: 1.5 },
        { start: 3, end: 4 },
      ],
      { audioEnhance: true },
    );
    expect(filter.match(/\btrim=/g)).toHaveLength(2);
    expect(filter.match(/\batrim=/g)).toHaveLength(2);
    expect(filter).toContain('concat=n=2:v=1:a=1');
    expect(filter).toContain('loudnorm');
    expect(filter).toContain('afade');
  });

  it('speeds a segment up and can fade the mixed audio', () => {
    const filter = buildAssembleFilter([{ start: 0, end: 4, speed: 2 }], { audioEnhance: false, audioFadeSec: 0.4 });
    expect(filter).toContain('setpts=(PTS-STARTPTS)/2.0000');
    expect(filter).toContain('atempo=2.0000');
    expect(filter).toContain('afade=t=in:d=0.400');
    expect(filter).toContain('afade=t=out:st=1.600');
  });

  it('leaves the original audio untouched when nothing audio-related is applied', () => {
    const filter = buildAssembleFilter([{ start: 0, end: 12 }], { audioEnhance: false });
    expect(filter).not.toMatch(/loudnorm|afftdn|highpass|afade|amix|volume/);
    expect(filter).toContain('[acat]aresample=48000[main]');
  });

  it('mixes ducked music and delayed sound effects on separate inputs', () => {
    const filter = buildAssembleFilter([{ start: 0, end: 10 }], {
      audioEnhance: false,
      musicPath: '/m.m4a',
      soundEffects: [
        { path: '/a.wav', atSec: 1.25 },
        { path: '/b.wav', atSec: 4 },
      ],
    });
    expect(filter).toContain('[1:a]aresample=48000');
    expect(filter).toContain('sidechaincompress');
    expect(filter).toContain('[2:a]aresample=48000,volume=0.50,adelay=1250|1250[fx0]');
    expect(filter).toContain('[3:a]');
    expect(filter).toContain('[withmusic][fx0][fx1]amix=inputs=3');
    expect(filter.endsWith('[withfx]anull[aout]')).toBe(true);
  });

  it('parses scene-change timestamps from showinfo output', () => {
    const stderr = [
      '[Parsed_showinfo_2 @ 0x1] config in time_base: 1/30',
      '[Parsed_showinfo_2 @ 0x1] n:   0 pts:    123 pts_time:4.1     duration:1',
      'frame=  2 fps=0.0',
      '[Parsed_showinfo_2 @ 0x1] n:   1 pts:    301 pts_time:10.0333 duration:1',
    ].join('\n');
    expect(parseSceneChanges(stderr)).toEqual([4.1, 10.03]);
  });

  it('keeps standard source frame rates and falls back to 30', () => {
    expect(normalizedFps(23.976)).toBe(24);
    expect(normalizedFps(25)).toBe(25);
    expect(normalizedFps(59.94)).toBe(60);
    expect(normalizedFps(120)).toBe(30);
    expect(normalizedFps(10)).toBe(30);
  });
});

describe('runProcess', () => {
  it('passes arguments without a shell (no interpolation)', async () => {
    const { stdout } = await runProcess(process.execPath, ['-e', 'process.stdout.write(process.argv[1])', '$(echo pwned); rm -rf /']);
    expect(stdout).toBe('$(echo pwned); rm -rf /');
  });

  it('reports missing binaries, non-zero exits and cancellation', async () => {
    await expect(runProcess('/nonexistent/binary', [])).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(runProcess(process.execPath, ['-e', 'process.exit(3)'])).rejects.toBeInstanceOf(ProcessError);
    const ac = new AbortController();
    const p = runProcess(process.execPath, ['-e', 'setTimeout(() => {}, 10000)'], { signal: ac.signal });
    setTimeout(() => ac.abort(), 50);
    await expect(p).rejects.toMatchObject({ code: 'CANCELLED' });
  });
});
