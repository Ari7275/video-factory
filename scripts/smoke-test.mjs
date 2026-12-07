#!/usr/bin/env node
/**
 * End-to-end smoke test against a real, isolated API instance:
 * two scenarios (a narrated sample with a broad edit, and a silent test pattern with no person
 * where only a title is added) → upload → analyze → plan → render → export, then verify the
 * exported artifacts, skipped stages and preserved duration. Uses Codex when signed in;
 * otherwise imports fixture plans through the manual JSON provider.
 *
 * Usage: pnpm smoke-test [--sample path/to/video.mp4] [--manual] [--keep]
 */
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const option = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};

const PORT = 4417;
const API = `http://127.0.0.1:${PORT}/api`;
const mainWorkspace = path.join(root, 'workspace');
const smokeWorkspace = path.join(mainWorkspace, 'tmp', `smoke-${Date.now()}`);
const TIMEOUT_MS = 20 * 60_000;

const log = (msg) => console.log(`\x1b[36m[smoke]\x1b[0m ${msg}`);
const fail = (msg) => {
  console.error(`\x1b[31m[smoke] FAILED:\x1b[0m ${msg}`);
  cleanup(1);
};

let server = null;
function cleanup(code) {
  if (server) server.kill('SIGTERM');
  if (!flag('--keep') && code === 0) rmSync(smokeWorkspace, { recursive: true, force: true });
  else log(`Workspace kept at ${smokeWorkspace}`);
  process.exit(code);
}
process.on('SIGINT', () => cleanup(130));

const SCRIPT =
  'Want to remember more of what you study? Here are three quick tips. ' +
  'First, use spaced repetition. Review new material after one day, then after three days, then after a week. ' +
  'Second, test yourself instead of rereading. Close the notes and explain the idea out loud. ' +
  'Third, protect your sleep, because that is when memories get stored. ' +
  'Save this video and try one tip today.';

function synthesizeSample(dir) {
  const out = path.join(dir, 'smoke-sample.mp4');
  const aiff = path.join(dir, 'speech.aiff');
  execFileSync('say', ['-v', 'Samantha', '-r', '170', '-o', aiff, SCRIPT]);
  execFileSync('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'color=c=0x1f2a44:s=1080x1920:r=30',
    '-i', aiff,
    '-vf', 'drawbox=x=380:y=620:w=320:h=440:color=0xe8c4a0:t=fill,drawbox=x=0:y=1500:w=1080:h=420:color=0x5a2a44:t=fill',
    '-shortest', '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', out,
  ]);
  return out;
}

async function http(method, url, body) {
  const res = await fetch(`${API}${url}`, {
    method,
    headers: body && !(body instanceof FormData) ? { 'content-type': 'application/json' } : undefined,
    body: body instanceof FormData ? body : body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) fail(`${method} ${url} → ${res.status}: ${data?.message ?? text}`);
  return data;
}

async function waitForApi() {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`${API}/health`);
      if (r.ok) return r.json();
    } catch {
      // not listening yet
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  fail('API did not start within 30 s');
}

function synthesizeSilentSample(dir) {
  const out = path.join(dir, 'smoke-silent.mp4');
  execFileSync('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=25:d=10',
    '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', out,
  ]);
  return out;
}

const NO_OPS = {
  captions: false, silenceRemoval: false, cuts: false, reframe: false, zooms: false, animations: false,
  illustrations: false, transitions: false, color: false, music: false,   soundEffects: false, audioEnhance: false, speed: false, layouts: false,
};

const overlay = (o) => ({ subtext: null, items: [], value: null, icon: null, placement: 'top', ...o });

/** Broad edit of the narrated sample: cuts, captions, motion, zooms, transitions, music, effects. */
function speechFixturePlan(words) {
  const t = (f) => words[Math.min(words.length - 1, Math.max(0, Math.round((words.length - 1) * f)))];
  // Ranges past the end are clamped to the video by plan validation.
  const durationSec = words[words.length - 1].end + 2;
  return {
    title: 'Three study tips',
    language: 'en',
    summary: 'Smoke-test fixture plan',
    operations: { ...NO_OPS, captions: true, cuts: true, silenceRemoval: true, zooms: true, animations: true, illustrations: true, transitions: true, color: true, music: true, soundEffects: true, audioEnhance: true },
    segments: [
      { start: 0, end: t(0.45).end + 0.1, purpose: 'hook' },
      { start: t(0.55).start - 0.1, end: durationSec, purpose: 'content' },
    ],
    reframeFocus: { x: 0.5, y: 0.5 },
    overlays: [
      overlay({ type: 'hookTitle', start: t(0).start, end: t(0.1).end, headline: 'Remember more', subtext: '3 quick tips', placement: 'center' }),
      overlay({ type: 'keyPoint', start: t(0.2).start, end: t(0.38).end, headline: '1. Spaced repetition', icon: 'calendar' }),
      overlay({ type: 'illustration', start: t(0.6).start, end: t(0.7).end, headline: 'Sleep on it', icon: 'moon', placement: 'center' }),
      overlay({ type: 'callToAction', start: t(0.9).start, end: durationSec, headline: 'Save this video', placement: 'bottom' }),
    ],
    zooms: [{ at: t(0.5).start, effect: 'punchZoom', focus: { x: 0.5, y: 0.4 } }],
    transition: { style: 'fade', fadeInOut: true },
    soundEffects: [{ at: t(0.2).start, kind: 'whoosh' }, { at: t(0.6).start, kind: 'pop' }],
    progressBar: true,
    highlightWords: [words.indexOf(t(0.25)), words.indexOf(t(0.55))],
    musicMood: 'calm',
    colorGrade: 'warm',
    notes: '',
  };
}

/** Subtitles only: everything else must stay as in the source. */
function subtitlesFixturePlan() {
  return { ...silentFixturePlan(), title: 'Study tips', summary: 'Smoke-test fixture plan (subtitles only)', operations: { ...NO_OPS, captions: true }, overlays: [] };
}

function probeDuration(file) {
  return Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { encoding: 'utf8' }).trim());
}

/** Minimal edit of the silent sample: one animated title, nothing else. */
function silentFixturePlan() {
  return {
    title: 'Test pattern',
    language: 'en',
    summary: 'Smoke-test fixture plan (no speech)',
    operations: { ...NO_OPS, animations: true },
    segments: [],
    reframeFocus: { x: 0.5, y: 0.5 },
    overlays: [overlay({ type: 'hookTitle', start: 0, end: 3, headline: 'Test pattern', placement: 'center' })],
    zooms: [],
    transition: { style: 'none', fadeInOut: false },
    soundEffects: [],
    progressBar: false,
    highlightWords: [],
    musicMood: 'none',
    colorGrade: 'none',
    notes: '',
  };
}

async function runScenario({ name, sample, instructions, settings, fixture, expect: expectations }) {
  log(`Scenario "${name}": ${path.basename(sample)} (${(statSync(sample).size / 1024).toFixed(0)} KB)`);
  const project = await http('POST', '/projects', { name: `Smoke: ${name}`, instructions, settings });
  const form = new FormData();
  form.append('file', new Blob([readFileSync(sample)], { type: 'video/mp4' }), path.basename(sample));
  await http('POST', `/projects/${project.id}/source`, form);

  let job = await http('POST', `/projects/${project.id}/generate`, {});
  const started = Date.now();
  let lastStage = '';
  let imported = false;
  while (Date.now() - started < TIMEOUT_MS) {
    await new Promise((r) => setTimeout(r, 2000));
    job = await http('GET', `/jobs/${job.id}`);
    const running = job.stages.find((s) => s.status === 'running');
    if (running && running.name !== lastStage) {
      lastStage = running.name;
      log(`  → ${running.label}`);
    }
    if (job.status === 'awaiting_input' && !imported) {
      const words = job.stages.find((s) => s.name === 'transcribe')?.status === 'skipped'
        ? []
        : (await http('GET', `/projects/${project.id}/transcript?versionId=${job.versionId}`)).data.words;
      log(`  Transcript has ${words.length} words — importing fixture plan`);
      job = await http('POST', `/versions/${job.versionId}/plan`, { plan: fixture(words), note: 'Smoke fixture plan' });
      imported = true;
      continue;
    }
    if (job.status === 'succeeded') break;
    if (['failed', 'cancelled'].includes(job.status) || (job.status === 'awaiting_input' && imported)) {
      fail(`Job ${job.status}: ${job.error ? `${job.error.code} — ${job.error.message}` : 'no error info'}`);
    }
  }
  if (job.status !== 'succeeded') fail('Pipeline timed out');
  log(`  Pipeline finished in ${((Date.now() - started) / 1000).toFixed(0)} s`);
  const icon = { cached: '◌', skipped: '–' };
  for (const s of job.stages) log(`  ${icon[s.status] ?? '✔'} ${s.label.padEnd(34)} ${s.summary ?? ''}`);

  for (const stage of expectations.skipped ?? []) {
    if (job.stages.find((s) => s.name === stage)?.status !== 'skipped') fail(`Expected stage "${stage}" to be skipped`);
  }
  const version = await http('GET', `/versions/${job.versionId}`);
  const names = version.artifacts.map((a) => a.name);
  const missing = expectations.artifacts.filter((n) => !names.includes(n));
  if (missing.length) fail(`Missing artifacts: ${missing.join(', ')}`);
  for (const n of expectations.absent ?? []) if (names.includes(n)) fail(`Unexpected artifact: ${n}`);
  if (expectations.durationSec && Math.abs(version.durationSec - expectations.durationSec) > 0.1) {
    fail(`Expected the original duration ${expectations.durationSec}s to be preserved, got ${version.durationSec}s`);
  }
  if (expectations.onlyOperations || expectations.graphics || expectations.forbiddenOperations || expectations.provider) {
    const editPlan = await (await fetch(`${API}/versions/${version.id}/artifacts/edit-plan.json`)).json();
    const applied = Object.entries(editPlan.operations).filter(([, on]) => on).map(([id]) => id);
    if (expectations.onlyOperations && applied.join() !== expectations.onlyOperations.join()) {
      fail(`Expected only [${expectations.onlyOperations}] to be applied, got [${applied}]`);
    }
    if (expectations.onlyOperations || expectations.forbiddenOperations) {
      const mix = job.stages.find((s) => s.name === 'audio_mix')?.summary ?? '';
      if (!mix.includes('original audio untouched')) fail(`Expected the original audio to be untouched, got "${mix}"`);
    }
    for (const id of expectations.forbiddenOperations ?? []) {
      if (applied.includes(id)) fail(`Operation "${id}" was applied against the instructions`);
    }
    if (expectations.graphics) {
      const elements = (editPlan.graphics ?? []).flatMap((g) => g.elements ?? []);
      const drawn = elements.filter((e) => ['rect', 'ellipse', 'line', 'arrow', 'path', 'text', 'chart', 'math'].includes(e.type));
      if (!editPlan.graphics?.length || drawn.length < 2) fail(`Expected an original diagram in graphics, got ${editPlan.graphics?.length ?? 0} graphics`);
    }
    if (expectations.provider) {
      const summary = job.stages.find((s) => s.name === 'plan')?.summary ?? '';
      const accepted = expectations.provider.split('|');
      if (!accepted.some((id) => summary.includes(id))) fail(`Expected the plan stage to use ${expectations.provider}, got "${summary}"`);
    }
  }

  const report = await (await fetch(`${API}/versions/${version.id}/artifacts/validation-report.json`)).json();
  const failed = [...report.checks, ...(report.final ?? [])].filter((c) => !c.passed);
  if (failed.length) fail(`Render validation failed: ${failed.map((c) => `${c.name}: ${c.detail}`).join('; ')}`);

  const range = await fetch(`${API}/versions/${version.id}/artifacts/final.mp4`, { headers: { Range: 'bytes=0-99' } });
  if (range.status !== 206) fail(`Range request returned ${range.status} instead of 206`);
  log(`  \x1b[32mPASS\x1b[0m — final.mp4 ${(version.artifacts.find((a) => a.name === 'final.mp4').sizeBytes / 1e6).toFixed(1)} MB, ${version.durationSec?.toFixed(1)} s, ${report.checks.length} render checks passed`);
}

async function main() {
  mkdirSync(path.join(smokeWorkspace, 'samples'), { recursive: true });
  const mainModels = path.join(mainWorkspace, 'models');
  if (existsSync(mainModels)) symlinkSync(mainModels, path.join(smokeWorkspace, 'models'), 'dir');

  let sample = option('--sample');
  if (!sample) {
    try {
      log('Synthesizing a narrated sample with macOS `say` + FFmpeg…');
      sample = synthesizeSample(path.join(smokeWorkspace, 'samples'));
    } catch (e) {
      const fallback = path.join(mainWorkspace, 'samples', 'en-talk.mp4');
      if (!existsSync(fallback)) fail(`Could not synthesize a sample (${e.message}). Pass --sample <video>.`);
      sample = fallback;
    }
  }
  const silent = synthesizeSilentSample(path.join(smokeWorkspace, 'samples'));

  log(`Starting isolated API on port ${PORT}…`);
  server = spawn(process.execPath, [path.join(root, 'apps/api/dist/main.js')], {
    cwd: root,
    env: { ...process.env, VF_WORKSPACE: smokeWorkspace, VF_API_PORT: String(PORT) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stderr.on('data', (d) => process.env.VF_SMOKE_VERBOSE && process.stderr.write(d));
  server.on('exit', (code) => code && fail(`API exited with code ${code}`));
  const health = await waitForApi();

  const blocking = health.checks.filter((c) => c.status === 'error' && c.id !== 'codex');
  if (blocking.length) fail(`Missing dependencies: ${blocking.map((c) => `${c.label} (${c.hint ?? c.detail})`).join('; ')}. Run \`pnpm doctor\`.`);
  const useCodex = !flag('--manual') && health.provider.authenticated;
  log(useCodex ? `AI provider: Codex CLI (${health.provider.detail})` : 'AI provider: manual JSON import with a fixture plan');
  await http('PUT', '/settings', {
    ...(useCodex ? {} : { aiProvider: 'manual' }),
    qualityReview: flag('--review'),
    autoRepair: flag('--repair'),
    shareSourceFrames: true,
    sharePreviewFrames: flag('--review'),
  });

  const common = ['final.mp4', 'preview.mp4', 'transcript.json', 'edit-plan.json', 'validation-report.json', 'thumbnail.png'];
  const only = option('--only');
  const selected = (name) => !only || name.toLowerCase().includes(only.toLowerCase());
  if (selected('narrated, full edit')) await runScenario({
    name: 'narrated, full edit',
    sample,
    instructions:
      'Tight educational reel. Remove the pauses and the part about testing yourself, add captions, a hook title, icon cards, ' +
      'a punch zoom, soft transitions, calm music, a couple of sound effects, a warm grade and clean up the voice.',
    settings: { language: 'en', aspectRatio: '9:16', maxDurationSec: 60 },
    fixture: speechFixturePlan,
    expect: { artifacts: [...common, 'captions.srt'] },
  });
  if (selected('narrated, subtitles only')) await runScenario({
    name: 'narrated, subtitles only',
    sample,
    instructions:
      'Only add subtitles. Do not cut, crop, zoom, adjust colors, change playback speed, add music, or modify the original audio.',
    settings: { language: 'en' },
    fixture: subtitlesFixturePlan,
    expect: { artifacts: [...common, 'captions.srt'], durationSec: probeDuration(sample), onlyOperations: ['captions'], provider: useCodex ? 'codex' : 'import' },
  });
  if (selected('custom diagram')) await runScenario({
    name: 'custom diagram',
    sample,
    instructions:
      'Only add subtitles and one original animated diagram that explains spaced repetition: a timeline with markers at 1 day, 3 days and 1 week. ' +
      'Do not cut, crop, zoom, change playback speed, add music, change colors, or modify the original audio.',
    settings: { language: 'en' },
    fixture: subtitlesFixturePlan,
    expect: {
      artifacts: [...common, 'captions.srt'],
      durationSec: probeDuration(sample),
      graphics: true,
      forbiddenOperations: ['cuts', 'silenceRemoval', 'zooms', 'reframe', 'color', 'music', 'speed', 'soundEffects', 'audioEnhance', 'transitions', 'layouts'],
      provider: useCodex ? (flag('--repair') ? 'codex|repair' : 'codex') : 'import',
    },
  });
  if (selected('silent, no person, title only')) await runScenario({
    name: 'silent, no person, title only',
    sample: silent,
    instructions: 'Only add an animated title card at the start. Do not cut, crop or change anything else.',
    settings: { language: 'auto' },
    fixture: silentFixturePlan,
    expect: {
      artifacts: common,
      absent: ['captions.srt'],
      skipped: ['extract_audio', 'transcribe', 'detect_silence', 'captions'],
      durationSec: 10,
      onlyOperations: ['animations'],
    },
  });
  cleanup(0);
}

main().catch((e) => fail(e.stack ?? String(e)));
