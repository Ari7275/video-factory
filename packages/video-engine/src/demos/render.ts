import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { ensureRenderBrowser, getBundle, renderTimelineStill, renderTimelineVideo } from '../render/remotion';
import { hebrewCaptionTimeline, relativityTimeline, waterCycleTimeline } from './stories';

/**
 * Renders the two motion-engine demonstrations and a Hebrew caption check.
 * Run after `pnpm build:packages`: node packages/video-engine/dist/demos/render.js
 *
 * Remotion serves OffthreadVideo sources from the bundle directory, so each
 * clip is copied there and referenced by file name.
 */
function media(file: string, video: string, audio: string, seconds: number) {
  execFileSync(
    'ffmpeg',
    ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', video, '-f', 'lavfi', '-i', audio, '-t', String(seconds), '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '128k', file],
    { stdio: 'inherit' },
  );
}

function publish(serveUrl: string, file: string, name: string): string {
  copyFileSync(file, path.join(serveUrl, name));
  return name;
}

async function main() {
  const root = path.resolve(__dirname, '../../../..');
  const out = path.join(root, 'workspace', 'demos');
  mkdirSync(out, { recursive: true });
  const wide = path.join(out, 'background-wide.mp4');
  const tall = path.join(out, 'background-tall.mp4');
  media(wide, 'color=c=0x0b1220:s=1280x720:r=30', 'anullsrc=r=48000:cl=stereo', 30);
  media(tall, 'testsrc2=size=1080x1920:rate=30', 'sine=frequency=220:sample_rate=48000', 6);
  await ensureRenderBrowser();
  const serveUrl = await getBundle(path.join(root, 'workspace', 'cache'), (m) => console.log(m));
  const wideName = publish(serveUrl, wide, 'background-wide.mp4');
  const tallName = publish(serveUrl, tall, 'background-tall.mp4');
  const jobs = [
    { name: 'relativity', timeline: relativityTimeline(wideName), stills: [70, 220, 400, 560, 760] },
    { name: 'water-cycle', timeline: waterCycleTimeline(wideName), stills: [80, 280] },
    { name: 'hebrew-captions', timeline: hebrewCaptionTimeline(tallName), stills: [40, 100] },
  ];
  for (const job of jobs) {
    const file = path.join(out, `${job.name}.mp4`);
    console.log(`Rendering ${job.name}…`);
    await renderTimelineVideo({
      serveUrl,
      timeline: job.timeline,
      output: file,
      scale: 1,
      quality: 'preview',
      onLog: (m) => console.log(`  ${m}`),
    });
    for (const frame of job.stills) {
      const still = path.join(out, `${job.name}-${frame}.png`);
      await renderTimelineStill({ serveUrl, timeline: job.timeline, frame, output: still, scale: 1 });
      console.log(`  still ${still}`);
    }
    console.log(`  video ${file}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
