/**
 * Renders the library-catalog fixture through the production compile and Remotion renderer.
 * This is a deterministic stand-in for a model response. It does not call Codex.
 */
const { mkdir, writeFile, rm } = require('node:fs/promises');
const path = require('node:path');
const engine = require('../packages/video-engine/dist/index.js');
const media = require('../packages/media-processing/dist/index.js');
const { libraryCatalogFixture } = require('../packages/video-engine/dist/studio/fixtures/library-catalog.js');

const root = path.join(__dirname, '..');
const out = path.join(root, 'workspace', 'review-packages', 'phase-6-illustrated');
const tools = { ffmpeg: 'ffmpeg', ffprobe: 'ffprobe' };

async function main() {
  const plan = engine.ingestStudioProviderPlan(libraryCatalogFixture(), { music: true });
  await mkdir(out, { recursive: true });
  await writeFile(path.join(out, 'studio-plan.json'), JSON.stringify(plan, null, 2));
  const pieces = [];
  const sceneDurations = [];
  const words = [];
  let cursor = 0;
  for (const scene of plan.scenes) {
    const aiff = path.join(out, `${scene.id}.aiff`);
    const wav = path.join(out, `${scene.id}.wav`);
    const fitted = path.join(out, `${scene.id}-fit.wav`);
    await media.synthesizeSpeech({ text: scene.spokenText, aiffPath: aiff, voice: null, rate: 165 });
    await media.convertToWav(tools, aiff, wav);
    await rm(aiff, { force: true });
    const measured = (await media.probeMedia(tools, wav)).durationSec;
    const duration = Math.max(scene.durationSec, measured + 0.35);
    await media.fitAudioDuration(tools, wav, fitted, duration);
    pieces.push(fitted);
    sceneDurations.push({ id: scene.id, durationSec: duration });
    const aligned = engine.alignScriptToSpeech(scene.spokenText, [], { start: cursor, end: cursor + duration });
    words.push(...aligned.words);
    cursor += duration;
  }
  const voice = path.join(out, 'voice.wav');
  await media.concatAudio(tools, pieces, voice);
  const settings = {
    language: 'en',
    aspectRatio: '16:9',
    style: 'educational',
    operations: {},
    animationIntensity: 'balanced',
    animationDensity: 'automatic',
    maxAnimations: null,
    maxDurationSec: null,
    finalResolution: '720p',
    originalScript: null,
  };
  const compiled = engine.compileStudioTimeline({ plan, settings, sceneDurations, words });
  await writeFile(path.join(out, 'timeline.json'), JSON.stringify(compiled.timeline));
  await writeFile(path.join(out, 'captions.srt'), compiled.srt);
  const cache = path.join(root, 'workspace', 'cache');
  await engine.ensureRenderBrowser();
  const serveUrl = await engine.getBundle(cache, (message) => console.log(message));
  const raw = path.join(out, 'picture.mp4');
  const finalPath = path.join(out, 'catalog.mp4');
  console.log(`Rendering ${compiled.timings.durationSec.toFixed(1)}s, ${compiled.timeline.graphics.length} graphics`);
  await engine.renderTimelineVideo({
    serveUrl,
    timeline: compiled.timeline,
    output: raw,
    scale: 2 / 3,
    quality: 'preview',
    onLog: (message) => console.log(message),
    onProgress: () => undefined,
  });
  const bed = path.join(out, 'bed.m4a');
  const mix = path.join(out, 'mix.wav');
  await media.generateAmbientBed(tools, bed, compiled.timings.durationSec, 'focused');
  await media.convertToWav(tools, bed, path.join(out, 'bed.wav'));
  await media.mixVoiceWithBed(tools, voice, path.join(out, 'bed.wav'), mix, compiled.timings.durationSec);
  await media.muxAudioOntoVideo(tools, raw, mix, finalPath);
  const probe = await media.probeMedia(tools, finalPath);
  const stamps = compiled.timings.scenes.map((scene) => Number((scene.startSec + (scene.endSec - scene.startSec) * 0.72).toFixed(2)));
  for (const [index, at] of stamps.entries()) {
    await media.extractFrame(tools, finalPath, at, path.join(out, `frame-${index + 1}.png`), { width: 1280 });
  }
  console.log(JSON.stringify({
    file: finalPath,
    durationSec: probe.durationSec,
    size: probe.video,
    audio: !!probe.audio,
    graphics: compiled.timeline.graphics.length,
    frames: stamps,
  }, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
