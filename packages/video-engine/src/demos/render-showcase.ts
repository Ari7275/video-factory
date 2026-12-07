import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { ensureRenderBrowser, getBundle, renderTimelineStill, renderTimelineVideo } from '../render/remotion';
import { showcaseTimelines } from './showcase';

/**
 * Renders the deterministic graphics showcase. No model calls.
 * Run after `pnpm build:packages`: node packages/video-engine/dist/demos/render-showcase.js
 */
function media(file: string) {
  execFileSync(
    'ffmpeg',
    ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=1080x1920:rate=30', '-f', 'lavfi', '-i', 'sine=frequency=220:sample_rate=48000', '-t', '4', '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '96k', file],
    { stdio: 'inherit' },
  );
}

async function main() {
  const root = path.resolve(__dirname, '../../../..');
  const out = path.join(root, 'workspace', 'demos', 'showcase');
  mkdirSync(out, { recursive: true });
  const clip = path.join(out, 'footage.mp4');
  media(clip);
  await ensureRenderBrowser();
  const serveUrl = await getBundle(path.join(root, 'workspace', 'cache'), (m) => console.log(m));
  const name = 'footage.mp4';
  copyFileSync(clip, path.join(serveUrl, name));
  const timelines = showcaseTimelines().map((timeline) => ({ ...timeline, videoSrc: timeline.videoSrc ? name : '' }));
  const stills: string[] = [];
  for (const timeline of timelines) {
    const slug = timeline.title.toLowerCase().replace(/\s+/g, '-');
    const frame = timeline.title === 'Vehicle label' || timeline.title === 'Path follower' || timeline.title === 'Nested' ? 70 : 40;
    const still = path.join(out, `${slug}.png`);
    await renderTimelineStill({ serveUrl, timeline, frame, output: still, scale: 0.5 });
    stills.push(still);
    console.log(still);
  }
  const photon = timelines.find((timeline) => timeline.title === 'Path follower');
  if (photon) {
    const video = path.join(out, 'path-follower.mp4');
    await renderTimelineVideo({ serveUrl, timeline: photon, output: video, scale: 0.5, quality: 'preview', onLog: (m) => console.log(m) });
    console.log(video);
  }
  const sheet = path.join(out, 'contact-sheet.png');
  const top = stills.slice(0, 5).map((_, i) => `[${i}:v]`).join('');
  const bottom = stills.slice(5).map((_, i) => `[${i + 5}:v]`).join('');
  execFileSync(
    'ffmpeg',
    ['-hide_banner', '-loglevel', 'error', '-y', ...stills.flatMap((file) => ['-i', file]), '-filter_complex', `${top}hstack=inputs=5[top];${bottom}hstack=inputs=5[bot];[top][bot]vstack=inputs=2`, sheet],
    { stdio: 'inherit' },
  );
  console.log(sheet);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
