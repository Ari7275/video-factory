#!/usr/bin/env node
/**
 * Phase 7 benchmark harness. Zero AI: nothing here calls a model, and every run records the
 * ai_invocations row count before and after as evidence.
 *
 *   node scripts/phase7-benchmark.mjs rerender-project <projectId> [--version <id>] [--name gravity]
 *        [--run phase7-wip] [--label phase7-wip] [--via engine|api] [--review none|deterministic] [--plan studio-plan.json]
 *        [--at 1,4,7]                      # also build before/after sheets against the base version
 *   node scripts/phase7-benchmark.mjs fixture <name> [--run <label>] [--at 1,2]
 *   node scripts/phase7-benchmark.mjs compare --before a.mp4 --after b.mp4 --at 1,4,7 --out <dir>
 *        [--labels before,after]
 *   node scripts/phase7-benchmark.mjs list
 *
 * Outputs go to workspace/review-packages/phase-7/ (git-ignored). Existing renders are never overwritten:
 * rerender-project writes a new VideoVersion folder, and refuses to reuse a run folder that already exists.
 * Prerequisite: `pnpm build:packages` (and `pnpm --filter @vf/api build` for --via api).
 */
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { copyFile, link, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const workspace = path.resolve(process.env.VF_WORKSPACE ?? path.join(root, 'workspace'));
const outRoot = path.join(workspace, 'review-packages', 'phase-7');
const dbPath = path.join(workspace, 'db', 'video-factory.sqlite');
const tools = { ffmpeg: 'ffmpeg', ffprobe: 'ffprobe' };
const API_PORT = Number(process.env.VF_API_PORT ?? 4317);
const API = `http://127.0.0.1:${API_PORT}/api`;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const HASH = /^[0-9a-f]{16,64}$/;
const LABEL = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

const load = (rel) => require(path.join(root, rel));
const engine = () => load('packages/video-engine/dist/index.js');
const bench = () => load('packages/video-engine/dist/benchmark/index.js');
const media = () => load('packages/media-processing/dist/index.js');
const contracts = () => load('packages/contracts/dist/index.js');

// ── paths and db ──────────────────────────────────────────────────────────────

/** Resolves inside the workspace and rejects traversal (mirrors WorkspaceService.inside). */
function inside(...segments) {
  const resolved = path.resolve(workspace, ...segments);
  if (!resolved.startsWith(workspace + path.sep)) throw new Error(`Path escapes the workspace: ${segments.join('/')}`);
  return resolved;
}
const rel = (abs) => path.relative(workspace, abs).split(path.sep).join('/');
const assertUuid = (id, what) => {
  if (!UUID.test(id ?? '')) throw new Error(`Invalid ${what}: ${id}`);
  return id;
};
const stageDir = (projectId, stage, hash) => {
  if (!/^[a-z_]{1,40}$/.test(stage) || !HASH.test(hash ?? '')) throw new Error(`Invalid stage path ${stage}/${hash}`);
  return inside('projects', assertUuid(projectId, 'project id'), 'stages', stage, hash);
};
const versionDir = (projectId, versionId) => inside('projects', assertUuid(projectId, 'project id'), 'versions', assertUuid(versionId, 'version id'));

function readDb(fn) {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    return fn(db);
  } finally {
    db.close();
  }
}

/** Evidence for "zero AI": total ai_invocations rows, and rows for one project. */
function aiCounts(projectId = null) {
  return readDb((db) => ({
    total: Number(db.prepare('select count(*) as n from ai_invocations').get().n),
    project: projectId ? Number(db.prepare('select count(*) as n from ai_invocations where projectId = ?').get(projectId).n) : null,
  }));
}

function versionRow(versionId) {
  return readDb((db) => db.prepare('select * from video_versions where id = ?').get(versionId));
}

function stageHash(versionId, name) {
  return readDb((db) => db.prepare('select inputHash from processing_stages where versionId = ? and name = ? and status in (\'succeeded\',\'cached\') order by rowid desc limit 1').get(versionId, name)?.inputHash ?? null);
}

/** The project's first finished version: the fixed visual baseline. */
function baselineVersion(projectId) {
  return readDb((db) => db.prepare('select * from video_versions where projectId = ? and status = \'succeeded\' order by number asc limit 1').get(projectId));
}

/** Snapshot of every existing render and stage folder of a project, to prove nothing was overwritten. */
function snapshotProject(projectId) {
  const dir = inside('projects', projectId, 'stages');
  const out = {};
  if (!existsSync(dir)) return out;
  for (const stage of readdirSync(dir)) {
    for (const hash of readdirSync(path.join(dir, stage))) {
      const folder = path.join(dir, stage, hash);
      for (const file of readdirSync(folder)) {
        const full = path.join(folder, file);
        const st = statSync(full);
        if (st.isFile()) out[`${stage}/${hash}/${file}`] = `${st.size}:${Math.round(st.mtimeMs)}`;
      }
    }
  }
  return out;
}

function diffSnapshots(before, after) {
  const changed = Object.keys(before).filter((key) => after[key] !== before[key]);
  const added = Object.keys(after).filter((key) => !(key in before));
  return { changed, added };
}

// ── small utilities ───────────────────────────────────────────────────────────

function parseArgs(argv) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith('--')) {
      const key = arg.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) flags[key] = true;
      else {
        flags[key] = next;
        i += 1;
      }
    } else positional.push(arg);
  }
  return { positional, flags };
}

const log = (...parts) => console.log(`[phase7] ${parts.join(' ')}`);
const writeJson = (file, value) => writeFile(file, `${JSON.stringify(value, null, 2)}\n`);
const seconds = (ms) => Math.round(ms / 100) / 10;
const stamp = () => new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '-');

async function linkOrCopy(from, to) {
  await rm(to, { force: true });
  try {
    await link(from, to);
  } catch {
    await copyFile(from, to);
  }
}

/** Runs a binary with an argument array (no shell) and collects stdout as a Buffer. */
function run(command, args, { onStdout } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { shell: false, stdio: ['ignore', 'pipe', 'pipe'] });
    const chunks = [];
    let stderr = '';
    child.stdout.on('data', (chunk) => (onStdout ? onStdout(chunk) : chunks.push(chunk)));
    child.stderr.on('data', (chunk) => {
      stderr = (stderr + chunk.toString()).slice(-4000);
    });
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve(Buffer.concat(chunks)) : reject(new Error(`${command} exited ${code}: ${stderr}`))));
  });
}

async function probe(file) {
  return media().probeMedia(tools, file);
}

/** Decodes one frame at `t` to rgb24 at the given width. */
async function frameRgb(file, t, width, height) {
  const data = await run(tools.ffmpeg, ['-v', 'error', '-ss', t.toFixed(3), '-i', file, '-frames:v', '1', '-vf', `scale=${width}:${height}:flags=area`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1']);
  const { createImage } = bench();
  if (data.length < width * height * 3) {
    const blank = createImage(width, height, [40, 0, 0]);
    return blank;
  }
  return { width, height, data: new Uint8Array(data.buffer, data.byteOffset, width * height * 3) };
}

async function writePng(img, file) {
  await new Promise((resolve, reject) => {
    const child = spawn(tools.ffmpeg, ['-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${img.width}x${img.height}`, '-i', 'pipe:0', '-frames:v', '1', file], { shell: false, stdio: ['pipe', 'ignore', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (chunk) => (stderr += chunk.toString()));
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg png: ${stderr}`))));
    child.stdin.end(Buffer.from(img.data.buffer, img.data.byteOffset, img.data.length));
  });
}

async function extractFrames(file, times, dir, width = 720) {
  await mkdir(dir, { recursive: true });
  const out = [];
  for (const t of times) {
    const name = `t${t.toFixed(2).padStart(7, '0')}.png`;
    await media().extractFrame(tools, file, t, path.join(dir, name), { width });
    out.push(name);
  }
  return out;
}

// ── compare ───────────────────────────────────────────────────────────────────

/** Per-second motion energy of a video (mean abs diff of consecutive gray frames at 96 px width, 0..255). */
async function motionEnergy(file) {
  const info = await probe(file);
  const w = 96;
  const h = Math.max(2, Math.round((w * info.video.displayHeight) / info.video.displayWidth / 2) * 2);
  const fps = 30;
  const { MotionEnergyMeter, summarizeEnergy } = bench();
  const meter = new MotionEnergyMeter(fps);
  const frameSize = w * h;
  let pending = Buffer.alloc(0);
  await run(tools.ffmpeg, ['-v', 'error', '-i', file, '-vf', `fps=${fps},scale=${w}:${h}:flags=area,format=gray`, '-f', 'rawvideo', '-pix_fmt', 'gray', 'pipe:1'], {
    onStdout: (chunk) => {
      pending = pending.length ? Buffer.concat([pending, chunk]) : chunk;
      while (pending.length >= frameSize) {
        meter.push(new Uint8Array(pending.subarray(0, frameSize)));
        pending = pending.subarray(frameSize);
      }
    },
  });
  const perSecond = meter.perSecond();
  return { perSecond, summary: summarizeEnergy(perSecond) };
}

async function compare({ before, after, at, out, labels = ['before', 'after'] }) {
  const { createImage, blit, drawText, stripTimes, formatStamp } = bench();
  for (const file of [before, after]) if (!existsSync(file)) throw new Error(`Missing video: ${file}`);
  await mkdir(out, { recursive: true });
  const [pb, pa] = [await probe(before), await probe(after)];
  const aspect = pb.video.displayWidth / pb.video.displayHeight;
  const portrait = aspect < 1;
  const cellW = portrait ? 432 : 768;
  const cellH = Math.round(cellW / aspect / 2) * 2;
  const head = 44;
  const pad = 12;
  const started = Date.now();
  const sheets = [];
  for (const t of at) {
    const tag = t.toFixed(2).padStart(6, '0');
    // Side-by-side sheet.
    const sheet = createImage(pad * 3 + cellW * 2, head + cellH + pad);
    for (const [index, [file, label]] of [[before, labels[0]], [after, labels[1]]].entries()) {
      const img = await frameRgb(file, t, cellW, cellH);
      const x = pad + index * (cellW + pad);
      blit(sheet, img, x, head);
      drawText(sheet, `${label} ${formatStamp(t)}`, x, 12, 3, index ? [125, 211, 252] : [253, 186, 116]);
    }
    const sheetFile = path.join(out, `sheet-${tag}.png`);
    await writePng(sheet, sheetFile);
    // Motion strip: 4 frames at 0.25 s spacing, before row over after row.
    const sw = Math.round(cellW * 0.5 / 2) * 2;
    const sh = Math.round(sw / aspect / 2) * 2;
    const strip = createImage(pad + 4 * (sw + pad) + 70, head + 2 * (sh + pad));
    drawText(strip, `MOTION ${formatStamp(t)} +0.25S STEPS`, pad, 12, 3);
    for (const [row, file] of [before, after].entries()) {
      const duration = row ? pa.durationSec : pb.durationSec;
      const y = head + row * (sh + pad);
      drawText(strip, row ? 'AFT' : 'BEF', pad, y + Math.round(sh / 2) - 7, 2, row ? [125, 211, 252] : [253, 186, 116]);
      for (const [col, ts] of stripTimes(t, duration).entries()) {
        blit(strip, await frameRgb(file, ts, sw, sh), 70 + pad + col * (sw + pad), y);
      }
    }
    const stripFile = path.join(out, `motion-${tag}.png`);
    await writePng(strip, stripFile);
    sheets.push({ t, sheet: path.basename(sheetFile), motion: path.basename(stripFile) });
  }
  // One overview of all side-by-sides (small cells), for a quick scan.
  const thumbW = portrait ? 180 : 320;
  const thumbH = Math.round(thumbW / aspect / 2) * 2;
  const perRow = portrait ? 6 : 4;
  const rows = Math.ceil(at.length / perRow);
  const blockW = thumbW * 2 + 6;
  const overview = createImage(pad + perRow * (blockW + pad), pad + rows * (thumbH + 30 + pad));
  for (const [i, t] of at.entries()) {
    const x = pad + (i % perRow) * (blockW + pad);
    const y = pad + Math.floor(i / perRow) * (thumbH + 30 + pad);
    drawText(overview, `${t.toFixed(1)}S  B | A`, x, y + 4, 2);
    blit(overview, await frameRgb(before, t, thumbW, thumbH), x, y + 26);
    blit(overview, await frameRgb(after, t, thumbW, thumbH), x + thumbW + 6, y + 26);
  }
  await writePng(overview, path.join(out, 'overview.png'));
  const [eb, ea] = [await motionEnergy(before), await motionEnergy(after)];
  const energy = { before: eb, after: ea };
  await writeJson(path.join(out, 'motion-energy.json'), energy);
  const csv = ['second,before,after', ...Array.from({ length: Math.max(eb.perSecond.length, ea.perSecond.length) }, (_, s) => `${s},${eb.perSecond[s] ?? ''},${ea.perSecond[s] ?? ''}`)].join('\n');
  await writeFile(path.join(out, 'motion-energy.csv'), `${csv}\n`);
  const result = {
    before: path.resolve(before),
    after: path.resolve(after),
    labels,
    timestamps: at,
    durations: { before: pb.durationSec, after: pa.durationSec },
    sheets,
    overview: 'overview.png',
    motion: { before: eb.summary, after: ea.summary },
    elapsedSec: seconds(Date.now() - started),
  };
  await writeJson(path.join(out, 'compare.json'), result);
  log(`compare -> ${out} (${at.length} timestamps, ${result.elapsedSec}s)`);
  log(`motion energy mean before ${eb.summary.mean} / after ${ea.summary.mean}; static share ${eb.summary.staticShare} / ${ea.summary.staticShare}`);
  return result;
}

// ── shared render tail (production compile output -> mp4) ─────────────────────

async function renderCompiled({ compiled, dir, voice, reuseMix, music, style }) {
  const e = engine();
  const m = media();
  const timeline = { ...compiled.timeline, videoSrc: '' };
  const durationSec = timeline.durationInFrames / timeline.fps;
  const timings = {};
  // Audio exactly like studio_compose: ambient bed (mood from style) mixed under the voice.
  let t0 = Date.now();
  let mix = null;
  let mixSource = 'none';
  if (reuseMix && existsSync(reuseMix) && Math.abs((await probe(reuseMix)).durationSec - durationSec) < 0.08) {
    mix = reuseMix;
    mixSource = 'reused original studio_compose mix.wav';
  } else if (music) {
    const bed = path.join(dir, 'bed.m4a');
    await m.generateAmbientBed(tools, bed, durationSec, bench().bedMoodFor(style));
    await m.convertToWav(tools, bed, path.join(dir, 'bed.wav'));
    mix = path.join(dir, 'mix.wav');
    if (voice) await m.mixVoiceWithBed(tools, voice, path.join(dir, 'bed.wav'), mix, durationSec);
    else await m.fitAudioDuration(tools, path.join(dir, 'bed.wav'), mix, durationSec);
    await rm(bed, { force: true });
    await rm(path.join(dir, 'bed.wav'), { force: true });
    mixSource = voice ? 'voice + generated ambient bed' : 'generated ambient bed';
  } else if (voice) {
    mix = voice;
    mixSource = 'voice only';
  }
  timings.audioSec = seconds(Date.now() - t0);
  t0 = Date.now();
  await e.ensureRenderBrowser();
  const serveUrl = await e.getBundle(inside('cache'), (message) => log(message));
  timings.bundleSec = seconds(Date.now() - t0);
  const raw = path.join(dir, 'render.mp4');
  const final = path.join(dir, 'final.mp4');
  t0 = Date.now();
  let lastPct = -10;
  await e.renderTimelineVideo({
    serveUrl,
    timeline,
    output: raw,
    scale: 1,
    quality: 'final',
    onProgress: (fraction) => {
      const pct = Math.floor(fraction * 100);
      if (pct >= lastPct + 10) {
        lastPct = pct;
        log(`render ${pct}%`);
      }
    },
    onLog: () => undefined,
  });
  timings.renderSec = seconds(Date.now() - t0);
  if (mix) await m.muxAudioOntoVideo(tools, raw, mix, final);
  else await copyFile(raw, final);
  await rm(raw, { force: true });
  const info = await probe(final);
  return { final, durationSec: info.durationSec, width: info.video?.displayWidth, height: info.video?.displayHeight, hasAudio: !!info.audio, mixSource, timings, expectedSec: durationSec };
}

function sceneStamps(compiled, share = 0.72) {
  return compiled.timings.scenes.map((scene) => Number((scene.startSec + (scene.endSec - scene.startSec) * share).toFixed(2)));
}

async function packageDir(name, runLabel) {
  if (!LABEL.test(name) || !LABEL.test(runLabel)) throw new Error('Names and run labels use letters, digits, dot, dash and underscore.');
  let dir = path.join(outRoot, name, runLabel);
  // Never overwrite a previous run: suffix a timestamp when the folder is taken.
  if (existsSync(dir)) dir = path.join(outRoot, name, `${runLabel}-${stamp()}`);
  await mkdir(dir, { recursive: true });
  return dir;
}

// ── mode: rerender-project ────────────────────────────────────────────────────

async function rerenderProject(projectId, flags) {
  assertUuid(projectId, 'project id');
  const via = flags.via === 'api' ? 'api' : 'engine';
  const label = typeof flags.label === 'string' ? flags.label : 'phase7-wip';
  if (!LABEL.test(label)) throw new Error('Invalid --label');
  const base = typeof flags.version === 'string' ? versionRow(assertUuid(flags.version, 'version id')) : baselineVersion(projectId);
  if (!base || base.projectId !== projectId) throw new Error('Base version not found for this project.');
  const project = readDb((db) => db.prepare('select id, name from projects where id = ?').get(projectId));
  const name = typeof flags.name === 'string' ? flags.name : projectId.slice(0, 8);
  const pkg = await packageDir(name, typeof flags.run === 'string' ? flags.run : label);
  const baseArtifacts = JSON.parse(base.artifacts || '{}');
  const baseFinal = baseArtifacts['final.mp4'] ? inside(baseArtifacts['final.mp4']) : null;
  const snapBefore = snapshotProject(projectId);
  const aiBefore = aiCounts(projectId);
  log(`${via} re-render of "${project?.name}" from version ${base.number} (${base.id}); ai_invocations total=${aiBefore.total} project=${aiBefore.project}`);
  const started = Date.now();
  const result = via === 'api' ? await rerenderViaApi(projectId, base, label, flags) : await rerenderInProcess(projectId, base, label, pkg);
  const wallSec = seconds(Date.now() - started);
  const aiAfter = aiCounts(projectId);
  const snapAfter = snapshotProject(projectId);
  const diff = diffSnapshots(snapBefore, snapAfter);
  const newVersion = versionRow(result.versionId);
  const artifacts = JSON.parse(newVersion.artifacts || '{}');
  const final = inside(artifacts['final.mp4']);
  await linkOrCopy(final, path.join(pkg, 'final.mp4'));
  for (const file of ['timeline.json', 'preflight.json', 'studio-plan.json']) {
    if (artifacts[file] && existsSync(inside(artifacts[file]))) await linkOrCopy(inside(artifacts[file]), path.join(pkg, file));
  }
  if (baseFinal) await linkOrCopy(baseFinal, path.join(pkg, 'original.mp4'));
  const timeline = JSON.parse(await readFile(inside(artifacts['timeline.json']), 'utf8'));
  const stamps = [...new Set([...(result.sceneStamps ?? []), ...parseAt(flags.at)])].sort((a, b) => a - b);
  await extractFrames(final, stamps, path.join(pkg, 'frames'));
  const manifest = {
    mode: 'rerender-project',
    via,
    project: { id: projectId, name: project?.name },
    base: { id: base.id, number: base.number, label: base.label, final: baseFinal ? rel(baseFinal) : null },
    version: { id: newVersion.id, number: newVersion.number, label: newVersion.label, status: newVersion.status, parentVersionId: newVersion.parentVersionId, final: rel(final) },
    output: { final: rel(path.join(pkg, 'final.mp4')), durationSec: newVersion.durationSec, size: `${timeline.width}x${timeline.height}` },
    aiInvocations: { before: aiBefore, after: aiAfter, newCalls: aiAfter.total - aiBefore.total },
    existingOutputs: { files: Object.keys(snapBefore).length, changed: diff.changed, added: diff.added.length },
    ...result.report,
    wallSec,
  };
  await writeJson(path.join(pkg, 'run.json'), manifest);
  log(`new version ${newVersion.number} (${newVersion.id}) -> ${rel(final)}`);
  log(`ai_invocations ${aiBefore.total} -> ${aiAfter.total} (new calls: ${manifest.aiInvocations.newCalls}); existing files changed: ${diff.changed.length}`);
  if (manifest.aiInvocations.newCalls !== 0) throw new Error('AI invocations changed during a zero-AI re-render.');
  if (diff.changed.length) throw new Error(`Existing outputs changed: ${diff.changed.slice(0, 5).join(', ')}`);
  if (parseAt(flags.at).length && baseFinal) {
    manifest.compare = await compare({ before: baseFinal, after: path.join(pkg, 'final.mp4'), at: parseAt(flags.at), out: path.join(pkg, 'compare'), labels: ['before', 'after'] });
    await writeJson(path.join(pkg, 'run.json'), manifest);
  }
  log(`package -> ${pkg}`);
  return manifest;
}

/**
 * Same work as the API's zero-AI re-render, but it reuses the base version's narration (beats + voice)
 * read-only, so the voice and every timestamp stay identical to the baseline. The API path re-runs
 * studio_narrate because its cache key chains from the plan stage hash, which an override changes.
 */
async function rerenderInProcess(projectId, base, label, pkg) {
  const e = engine();
  const c = contracts();
  const artifacts = JSON.parse(base.artifacts || '{}');
  if (!artifacts['studio-plan.json']) throw new Error('The base version has no saved storyboard.');
  const plan = c.StudioPlanSchema.parse(JSON.parse(await readFile(inside(artifacts['studio-plan.json']), 'utf8')));
  const settings = c.GenerationSettingsSchema.parse(JSON.parse(base.settings));
  const brief = JSON.parse(await readFile(inside('projects', projectId, 'studio', 'brief.json'), 'utf8'));
  const narrateHash = stageHash(base.id, 'studio_narrate');
  const composeHash = stageHash(base.id, 'studio_compose');
  if (!narrateHash) throw new Error('The base version has no narration stage to reuse.');
  const narrateDir = stageDir(projectId, 'studio_narrate', narrateHash);
  const beats = JSON.parse(await readFile(path.join(narrateDir, 'beats.json'), 'utf8'));
  const voice = beats.audioFile ? path.join(narrateDir, beats.audioFile) : null;
  const reuseMix = composeHash ? path.join(stageDir(projectId, 'studio_compose', composeHash), 'mix.wav') : null;
  const timings = {};
  let t0 = Date.now();
  const compiled = e.compileStudioTimeline({ plan, settings, audience: brief.audience ?? '', sceneDurations: beats.sceneDurations, words: beats.words ?? [] });
  timings.compileSec = seconds(Date.now() - t0);
  const versionId = randomUUID();
  const dir = versionDir(projectId, versionId);
  if (existsSync(dir)) throw new Error('Version folder already exists.');
  await mkdir(dir, { recursive: true });
  const durationSec = compiled.timeline.durationInFrames / compiled.timeline.fps;
  await writeJson(path.join(dir, 'timeline.json'), compiled.timeline);
  await writeJson(path.join(dir, 'preflight.json'), compiled.preflight ?? { issues: [], report: null });
  await writeJson(path.join(dir, 'studio-plan.json'), plan);
  await writeJson(path.join(dir, 'studio-timings.json'), { ...compiled.timings, narration: [] });
  if (compiled.srt.trim()) await writeFile(path.join(dir, 'captions.srt'), compiled.srt);
  const rendered = await renderCompiled({ compiled, dir, voice, reuseMix, music: plan.operations.includes('music'), style: settings.style });
  Object.assign(timings, rendered.timings);
  t0 = Date.now();
  const m = media();
  const previewFilter = rendered.width >= rendered.height ? 'scale=-2:720' : 'scale=720:-2';
  await m.scaleVideo(tools, rendered.final, path.join(dir, 'preview.mp4'), previewFilter, rendered.hasAudio);
  await m.extractFrame(tools, rendered.final, Math.min(1, rendered.durationSec / 3), path.join(dir, 'thumbnail.png'), { width: 540 });
  timings.previewSec = seconds(Date.now() - t0);
  const names = ['final.mp4', 'preview.mp4', 'thumbnail.png', 'timeline.json', 'studio-plan.json', 'studio-timings.json', 'preflight.json', ...(existsSync(path.join(dir, 'captions.srt')) ? ['captions.srt'] : [])];
  await writeJson(path.join(dir, 'benchmark.json'), { harness: 'phase7-benchmark', from: base.id, narration: rel(narrateDir), mix: rendered.mixSource, review: 'none (compile-time deterministic preflight only)' });
  insertVersion({ base, versionId, label, durationSec: rendered.durationSec, artifacts: Object.fromEntries(names.map((n) => [n, rel(path.join(dir, n))])) });
  const issues = compiled.preflight?.issues ?? [];
  return {
    versionId,
    sceneStamps: sceneStamps(compiled),
    report: {
      narration: { reused: rel(narrateDir), ttsRun: false, voice: voice ? rel(voice) : null },
      audio: rendered.mixSource,
      preflight: { issues: issues.length, errors: issues.filter((i) => i.severity === 'error').length },
      durations: { expectedSec: Number(durationSec.toFixed(2)), renderedSec: rendered.durationSec },
      timings,
    },
  };
}

/** Registers the in-process render as a VideoVersion exactly like StudioService.createVersion, already finished. */
function insertVersion({ base, versionId, label, durationSec, artifacts }) {
  const db = new DatabaseSync(dbPath);
  try {
    db.exec('BEGIN IMMEDIATE');
    const last = db.prepare('select max(number) as n from video_versions where projectId = ?').get(base.projectId).n ?? 0;
    db.prepare(
      `insert into video_versions (id, projectId, number, parentVersionId, label, instructions, revisionInstructions, settings,
        transcriptOverrideId, planOverride, planNonce, planId, transcriptId, status, durationSec, artifacts, stills, createdAt)
       values (?, ?, ?, ?, ?, ?, null, ?, null, null, null, null, null, 'succeeded', ?, ?, '[]', datetime('now'))`,
    ).run(versionId, base.projectId, last + 1, base.id, label, base.instructions ?? '', base.settings, durationSec, JSON.stringify(artifacts));
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  } finally {
    db.close();
  }
}

/** The production path: POST versions/:id/studio/rerender, then poll the job. */
async function rerenderViaApi(projectId, base, label, flags) {
  const review = flags.review === 'none' ? 'none' : 'deterministic';
  let server = null;
  if (typeof flags.adopt !== 'string' && !(await apiUp())) {
    const main = path.join(root, 'apps', 'api', 'dist', 'main.js');
    if (!existsSync(main)) throw new Error('Build the API first: pnpm --filter @vf/api build');
    log('starting the API on 127.0.0.1 …');
    server = spawn(process.execPath, [main], { cwd: root, shell: false, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env } });
    server.stdout.on('data', () => undefined);
    server.stderr.on('data', (chunk) => process.stderr.write(chunk));
    for (let i = 0; i < 120 && !(await apiUp()); i++) await new Promise((r) => setTimeout(r, 500));
    if (!(await apiUp())) throw new Error('The API did not start.');
  }
  try {
    const started = Date.now();
    let job;
    if (typeof flags.adopt === 'string') {
      // Package a version an earlier API run already rendered (e.g. after the harness itself failed).
      const row = readDb((db) => db.prepare('select id, versionId, status from render_jobs where versionId = ? order by createdAt desc limit 1').get(assertUuid(flags.adopt, 'version id')));
      if (!row) throw new Error('No job for that version.');
      job = { id: row.id, versionId: row.versionId, status: row.status };
    } else {
      const res = await fetch(`${API}/versions/${base.id}/studio/rerender`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(flags.plan ? { review, plan: readPlanFile(flags.plan) } : { review }) });
      job = await res.json();
      if (!res.ok) throw new Error(`rerender failed: ${res.status} ${JSON.stringify(job)}`);
    }
    log(`job ${job.id} for version ${job.versionId} (${review})`);
    let state = job;
    let lastStage = '';
    while (['queued', 'running'].includes(state.status)) {
      await new Promise((r) => setTimeout(r, 2000));
      state = await (await fetch(`${API}/jobs/${job.id}`)).json();
      if (state.currentStage !== lastStage) {
        lastStage = state.currentStage;
        log(`stage ${lastStage} (${Math.round((state.progress ?? 0) * 100)}%)`);
      }
    }
    if (state.status !== 'succeeded') throw new Error(`job ${state.status}: ${JSON.stringify(state.error)}`);
    const versionId = job.versionId;
    // Rename the "Re-render" label so benchmark versions are easy to tell apart.
    const db = new DatabaseSync(dbPath);
    try {
      db.prepare('update video_versions set label = ? where id = ?').run(label, versionId);
    } finally {
      db.close();
    }
    const stages = readDb((db) => db.prepare('select name, status, cached, startedAt, finishedAt from processing_stages where versionId = ? order by rowid').all(versionId));
    const narrate = stages.find((s) => s.name === 'studio_narrate');
    const timeline = JSON.parse(await readFile(inside(JSON.parse(versionRow(versionId).artifacts)['timeline.json']), 'utf8'));
    const sceneStampsApi = (timeline.graphics ?? []).map((g) => Number(((g.fromFrame + g.durationInFrames * 0.72) / timeline.fps).toFixed(2)));
    return {
      versionId,
      sceneStamps: sceneStampsApi,
      report: {
        jobId: job.id,
        review,
        stages,
        narration: { reused: !!narrate?.cached, ttsRun: !narrate?.cached },
        timings: { jobSec: seconds(Date.now() - started) },
      },
    };
  } finally {
    if (server) server.kill('SIGTERM');
  }
}

async function apiUp() {
  try {
    const res = await fetch(`${API}/settings`, { signal: AbortSignal.timeout(1500) });
    return res.ok;
  } catch {
    return false;
  }
}

function parseAt(value) {
  return typeof value === 'string' ? bench().parseTimestamps(value) : [];
}

// ── mode: fixture ─────────────────────────────────────────────────────────────

async function renderFixture(name, flags) {
  const b = bench();
  const e = engine();
  const m = media();
  const fixture = b.loadBenchmarkFixture(name);
  const runLabel = typeof flags.run === 'string' ? flags.run : stamp();
  const pkg = await packageDir(name, runLabel);
  const aiBefore = aiCounts();
  const timings = {};
  let t0 = Date.now();
  const plan = b.ingestBenchmarkFixture(fixture);
  timings.ingestSec = seconds(Date.now() - t0);
  await writeJson(path.join(pkg, 'studio-plan.json'), plan);
  // Narration.
  t0 = Date.now();
  let sceneDurations = [];
  let words = [];
  let voice = null;
  const notes = [];
  if (fixture.narration.mode === 'reuse') {
    const { projectId, versionId } = fixture.narration;
    const hash = stageHash(versionId, 'studio_narrate');
    if (!hash) throw new Error(`Version ${versionId} has no narration stage.`);
    const dir = stageDir(projectId, 'studio_narrate', hash);
    const beats = JSON.parse(await readFile(path.join(dir, 'beats.json'), 'utf8'));
    let spoken = null;
    const job = path.join(dir, 'chatterbox-job.json');
    if (existsSync(job)) spoken = Object.fromEntries(JSON.parse(await readFile(job, 'utf8')).scenes.map((s) => [s.id, s.text]));
    notes.push(...b.narrationMismatches(plan, beats, spoken));
    sceneDurations = beats.sceneDurations;
    words = beats.words ?? [];
    voice = beats.audioFile ? path.join(dir, beats.audioFile) : null;
    timings.narration = `reused ${rel(dir)}`;
  } else if (fixture.narration.mode === 'system') {
    // The local speech path production uses for macOS voices: say -> wav -> fit -> concat; words aligned to each window.
    const tmp = path.join(pkg, 'narration');
    await mkdir(tmp, { recursive: true });
    const pieces = [];
    let cursor = 0;
    for (const scene of plan.scenes) {
      const aiff = path.join(tmp, `${scene.id}.aiff`);
      const wav = path.join(tmp, `${scene.id}.wav`);
      const fitted = path.join(tmp, `${scene.id}-fit.wav`);
      let duration = scene.durationSec;
      if (scene.spokenText.trim()) {
        await m.synthesizeSpeech({ text: scene.spokenText, aiffPath: aiff, voice: fixture.narration.voice, rate: fixture.narration.rate });
        await m.convertToWav(tools, aiff, wav);
        await rm(aiff, { force: true });
        await rm(`${aiff}.txt`, { force: true });
        duration = Math.max(scene.durationSec, (await probe(wav)).durationSec + 0.35);
        await m.fitAudioDuration(tools, wav, fitted, duration);
        words.push(...e.alignScriptToSpeech(scene.spokenText, [], { start: cursor, end: cursor + duration }).words);
      } else {
        await m.writeSilenceWav(tools, fitted, duration);
      }
      pieces.push(fitted);
      sceneDurations.push({ id: scene.id, durationSec: duration });
      cursor += duration;
    }
    voice = path.join(tmp, 'voice.wav');
    await m.concatAudio(tools, pieces, voice);
    timings.narration = 'macOS say';
  }
  timings.narrationSec = seconds(Date.now() - t0);
  t0 = Date.now();
  const compiled = e.compileStudioTimeline({ plan, settings: fixture.settings, audience: fixture.audience, sceneDurations, words });
  timings.compileSec = seconds(Date.now() - t0);
  await writeJson(path.join(pkg, 'timeline.json'), compiled.timeline);
  await writeJson(path.join(pkg, 'preflight.json'), compiled.preflight ?? { issues: [], report: null });
  if (compiled.srt.trim()) await writeFile(path.join(pkg, 'captions.srt'), compiled.srt);
  const rendered = await renderCompiled({ compiled, dir: pkg, voice, reuseMix: null, music: plan.operations.includes('music'), style: fixture.settings.style });
  Object.assign(timings, rendered.timings);
  const stamps = [...new Set([...sceneStamps(compiled), ...fixture.frames, ...parseAt(flags.at)])].filter((t) => t < rendered.durationSec).sort((a, b) => a - b);
  await extractFrames(rendered.final, stamps, path.join(pkg, 'frames'), rendered.width >= rendered.height ? 1280 : 720);
  const aiAfter = aiCounts();
  // What the Phase 7 fields became after ingest (proves they survived; rendering them is the renderer's job).
  const carried = plan.graphics.map((g) => ({
    id: g.id,
    stage: g.stage ?? null,
    camera: g.camera ? g.camera.tracks.map((t) => t.prop) : null,
    finish: g.finish ?? null,
    transition: g.transition ?? null,
    focus: g.focus?.length ?? 0,
    cues: g.cues?.length ?? 0,
    elements: g.elements.length,
    choreographed: g.elements.filter((el) => el.choreo).length,
    characters: g.elements.filter((el) => el.type === 'character').length,
  }));
  const issues = compiled.preflight?.issues ?? [];
  const manifest = {
    mode: 'fixture',
    fixture: name,
    description: fixture.description,
    output: { final: rel(rendered.final), durationSec: rendered.durationSec, expectedSec: rendered.expectedSec, size: `${rendered.width}x${rendered.height}`, audio: rendered.hasAudio, mix: rendered.mixSource },
    narration: fixture.narration.mode,
    notes,
    cast: plan.cast?.length ?? 0,
    carried,
    preflight: { issues: issues.length, errors: issues.filter((i) => i.severity === 'error').length },
    frames: stamps,
    aiInvocations: { before: aiBefore.total, after: aiAfter.total, newCalls: aiAfter.total - aiBefore.total },
    timings,
  };
  await writeJson(path.join(pkg, 'run.json'), manifest);
  log(`fixture ${name} -> ${pkg} (${rendered.durationSec.toFixed(1)}s, render ${timings.renderSec}s, ai calls ${manifest.aiInvocations.newCalls})`);
  if (notes.length) log(`notes: ${notes.join('; ')}`);
  return manifest;
}

// ── main ──────────────────────────────────────────────────────────────────────

async function main() {
  const { positional, flags } = parseArgs(process.argv.slice(2));
  const [mode, arg] = positional;
  if (mode === 'rerender-project' && arg) return rerenderProject(arg, flags);
  if (mode === 'fixture' && arg) return renderFixture(arg, flags);
  if (mode === 'compare' && typeof flags.before === 'string' && typeof flags.after === 'string') {
    const out = typeof flags.out === 'string' ? path.resolve(flags.out) : path.join(outRoot, 'compare', stamp());
    const labels = typeof flags.labels === 'string' ? flags.labels.split(',').slice(0, 2) : ['before', 'after'];
    return compare({ before: path.resolve(flags.before), after: path.resolve(flags.after), at: parseAt(flags.at), out, labels });
  }
  if (mode === 'list') {
    console.log(bench().listBenchmarkFixtures().join('\n'));
    return null;
  }
  console.error(`Usage:
  node scripts/phase7-benchmark.mjs rerender-project <projectId> [--version <id>] [--name <n>] [--run <label>] [--label phase7-wip] [--via engine|api] [--review none|deterministic] [--at 1,4,7]
  node scripts/phase7-benchmark.mjs fixture <name> [--run <label>] [--at 1,2]
  node scripts/phase7-benchmark.mjs compare --before a.mp4 --after b.mp4 --at 1,4,7 [--out dir] [--labels before,after]
  node scripts/phase7-benchmark.mjs list`);
  process.exitCode = 2;
  return null;
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

/** A saved plan file to render instead of the version's own plan (for example the plan from before an AI repair). */
function readPlanFile(file) {
  const raw = JSON.parse(readFileSync(path.resolve(file), 'utf8'));
  return raw.plan ?? raw;
}
