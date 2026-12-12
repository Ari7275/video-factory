import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import type { Timeline } from '@vf/contracts';

export const COMPOSITION_ID = 'VideoFactory';

type BundlerModule = typeof import('@remotion/bundler');
type RendererModule = typeof import('@remotion/renderer');

let bundlerMod: Promise<BundlerModule> | null = null;
let rendererMod: Promise<RendererModule> | null = null;
const loadBundler = () => (bundlerMod ??= import('@remotion/bundler'));
const loadRenderer = () => (rendererMod ??= import('@remotion/renderer'));

/** Absolute path of the Remotion entry point shipped by @vf/motion-library. */
export function motionLibraryEntry(): string {
  const pkg = require.resolve('@vf/motion-library/package.json');
  return path.join(path.dirname(pkg), 'src', 'entry.ts');
}

/**
 * Files that can change what the bundle renders. `.js` covers the compiled contracts (dist), whose
 * function bodies the composition calls: without it a logic change reused a stale bundle.
 */
const BUNDLE_INPUT = /\.(tsx?|js|css|json)$/;

async function hashDir(dir: string, h: ReturnType<typeof createHash>, root = dir) {
  const entries = (await readdir(dir, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name));
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) await hashDir(full, h, root);
    else if (BUNDLE_INPUT.test(e.name)) {
      h.update(path.relative(root, full));
      h.update(await readFile(full));
    }
  }
}

/** Content hash of a source tree as the bundle cache sees it. Exported for tests. */
export async function bundleTreeHash(dir: string): Promise<string> {
  const h = createHash('sha256');
  await hashDir(dir, h);
  return h.digest('hex').slice(0, 16);
}

async function sourceHash(entry: string): Promise<string> {
  const h = createHash('sha256');
  await hashDir(path.dirname(entry), h);
  const contractsDir = path.dirname(require.resolve('@vf/contracts/package.json'));
  const dist = path.join(contractsDir, 'dist');
  if (existsSync(dist)) await hashDir(dist, h);
  h.update(require('remotion/package.json').version as string);
  return h.digest('hex').slice(0, 16);
}

/** Hash of the composition sources; changes whenever rendering code changes. */
export function motionLibraryHash(): Promise<string> {
  return sourceHash(motionLibraryEntry());
}

const bundleLocks = new Map<string, Promise<string>>();

/** Bundles the composition once per source hash and caches the result on disk. */
export async function getBundle(cacheDir: string, onLog?: (msg: string) => void, onProgress?: (p: number) => void): Promise<string> {
  const entry = motionLibraryEntry();
  const hash = await sourceHash(entry);
  const outDir = path.join(cacheDir, `remotion-bundle-${hash}`);
  if (existsSync(path.join(outDir, 'index.html'))) return outDir;
  const existing = bundleLocks.get(outDir);
  if (existing) return existing;
  const job = (async () => {
    await mkdir(cacheDir, { recursive: true });
    const tmp = `${outDir}.tmp-${process.pid}`;
    await rm(tmp, { recursive: true, force: true });
    onLog?.(`Bundling motion library (${hash})…`);
    const { bundle } = await loadBundler();
    await bundle({
      entryPoint: entry,
      outDir: tmp,
      onProgress: (p: number) => onProgress?.(p / 100),
      enableCaching: true,
    });
    await rm(outDir, { recursive: true, force: true });
    await rename(tmp, outDir);
    onLog?.('Motion library bundle ready.');
    return outDir;
  })();
  bundleLocks.set(outDir, job);
  try {
    return await job;
  } finally {
    bundleLocks.delete(outDir);
  }
}

export interface RenderVideoOptions {
  serveUrl: string;
  timeline: Timeline;
  output: string;
  /** 1 renders at composition size (1080p); 2/3 gives 720p. */
  scale: number;
  quality: 'preview' | 'final';
  concurrency?: number | null;
  signal?: AbortSignal;
  onProgress?: (fraction: number) => void;
  onLog?: (msg: string) => void;
}

export async function renderTimelineVideo(opts: RenderVideoOptions): Promise<void> {
  const { renderMedia, selectComposition, makeCancelSignal } = await loadRenderer();
  const inputProps = opts.timeline as unknown as Record<string, unknown>;
  const composition = await selectComposition({ serveUrl: opts.serveUrl, id: COMPOSITION_ID, inputProps, logLevel: 'error' });
  const { cancelSignal, cancel } = makeCancelSignal();
  const onAbort = () => cancel();
  opts.signal?.addEventListener('abort', onAbort, { once: true });
  const tmp = `${opts.output}.part.mp4`;
  let lastLogged = -1;
  try {
    await renderMedia({
      composition,
      serveUrl: opts.serveUrl,
      codec: 'h264',
      audioCodec: 'aac',
      audioBitrate: '192k',
      pixelFormat: 'yuv420p',
      crf: opts.quality === 'final' ? 18 : 24,
      x264Preset: opts.quality === 'final' ? 'medium' : 'veryfast',
      scale: opts.scale,
      imageFormat: 'jpeg',
      jpegQuality: opts.quality === 'final' ? 92 : 80,
      outputLocation: tmp,
      inputProps,
      concurrency: opts.concurrency ?? null,
      cancelSignal,
      overwrite: true,
      logLevel: 'error',
      onProgress: ({ progress }) => {
        opts.onProgress?.(progress);
        const pct = Math.floor(progress * 10) * 10;
        if (pct !== lastLogged) {
          lastLogged = pct;
          opts.onLog?.(`Rendering ${opts.quality}: ${pct}%`);
        }
      },
    });
    await rename(tmp, opts.output);
  } catch (err) {
    await rm(tmp, { force: true });
    if (opts.signal?.aborted) throw new Error('Render cancelled');
    throw err;
  } finally {
    opts.signal?.removeEventListener('abort', onAbort);
  }
}

export async function renderTimelineStill(opts: {
  serveUrl: string;
  timeline: Timeline;
  frame: number;
  output: string;
  scale?: number;
}): Promise<void> {
  const { renderStill, selectComposition } = await loadRenderer();
  const inputProps = opts.timeline as unknown as Record<string, unknown>;
  const composition = await selectComposition({ serveUrl: opts.serveUrl, id: COMPOSITION_ID, inputProps, logLevel: 'error' });
  await renderStill({
    composition,
    serveUrl: opts.serveUrl,
    frame: Math.max(0, Math.min(composition.durationInFrames - 1, opts.frame)),
    output: opts.output,
    inputProps,
    imageFormat: 'png',
    scale: opts.scale ?? 0.5,
    overwrite: true,
    logLevel: 'error',
  });
  const s = await stat(opts.output);
  if (!s.size) throw new Error(`Still frame ${opts.frame} rendered empty`);
}

/** Downloads Chrome Headless Shell if needed (first run only). */
export async function ensureRenderBrowser(): Promise<void> {
  const { ensureBrowser } = await loadRenderer();
  await ensureBrowser();
}
