#!/usr/bin/env node
// Development runner: incremental package builds, API watch + restart, and the Vite dev server.
import { spawn, execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const bin = (name) => path.join(root, 'node_modules/.bin', name);
const PACKAGES = ['contracts', 'media-processing', 'transcription', 'ai-provider', 'motion-library', 'video-engine'].map((p) => `packages/${p}`);

console.log('Initial build of shared packages and API…');
execFileSync(bin('tsc'), ['-b', ...PACKAGES], { cwd: root, stdio: 'inherit' });
execFileSync(bin('tsc'), ['-p', 'apps/api/tsconfig.json'], { cwd: root, stdio: 'inherit' });

const COLORS = { packages: 35, api: 36, server: 32, web: 33 };
const children = [];
function run(name, cmd, args, cwd = root) {
  const child = spawn(cmd, args, { cwd, env: { ...process.env, FORCE_COLOR: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
  const prefix = `\x1b[${COLORS[name]}m[${name}]\x1b[0m `;
  for (const stream of [child.stdout, child.stderr]) {
    let buf = '';
    stream.on('data', (d) => {
      buf += d;
      const lines = buf.split('\n');
      buf = lines.pop();
      for (const l of lines) if (l.trim()) process.stdout.write(prefix + l + '\n');
    });
  }
  child.on('exit', (code, signal) => {
    if (!shuttingDown) {
      console.log(`${prefix}exited (${signal ?? code}); stopping.`);
      shutdown(1);
    }
  });
  children.push(child);
}

let shuttingDown = false;
function shutdown(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const c of children) c.kill('SIGTERM');
  setTimeout(() => process.exit(code), 500);
}
process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

run('packages', bin('tsc'), ['-b', '--watch', '--preserveWatchOutput', ...PACKAGES]);
run('api', bin('tsc'), ['-p', 'apps/api/tsconfig.json', '--watch', '--preserveWatchOutput']);
run('server', process.execPath, [
  '--watch-path=apps/api/dist',
  ...PACKAGES.filter((p) => !p.endsWith('motion-library')).map((p) => `--watch-path=${p}/dist`),
  '--watch-preserve-output',
  'apps/api/dist/main.js',
]);
run('web', path.join(root, 'apps/web/node_modules/.bin/vite'), ['--host', '127.0.0.1'], path.join(root, 'apps/web'));

console.log('\nVideo Factory dev: http://127.0.0.1:5317  (API on http://127.0.0.1:4317)\n');
