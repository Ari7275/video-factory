#!/usr/bin/env node
// Runs the same dependency checks as Settings → Health, without starting the server.
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const apiDist = path.join(root, 'apps/api/dist');
const require = createRequire(path.join(root, 'apps/api/package.json'));

const color = (c, s) => (process.stdout.isTTY ? `\x1b[${c}m${s}\x1b[0m` : s);
const ICON = { ok: color(32, '✔'), warning: color(33, '!'), error: color(31, '✖') };

const [major] = process.versions.node.split('.').map(Number);
if (major < 22) {
  console.error(`${ICON.error} Node.js ${process.versions.node} is too old — Video Factory needs Node 22 or newer.`);
  process.exit(1);
}

if (!existsSync(path.join(apiDist, 'settings/health.service.js'))) {
  console.log('Building packages and API (first run)…');
  execFileSync('pnpm', ['run', 'build:packages'], { cwd: root, stdio: 'inherit' });
  execFileSync('pnpm', ['--filter', '@vf/api', 'run', 'build'], { cwd: root, stdio: 'inherit' });
}

const { WorkspaceService } = require(path.join(apiDist, 'common/workspace.service.js'));
const { SettingsService } = require(path.join(apiDist, 'settings/settings.service.js'));
const { HealthService } = require(path.join(apiDist, 'settings/health.service.js'));

const ws = new WorkspaceService();
let row = null;
if (existsSync(ws.dbPath)) {
  const Database = require('better-sqlite3');
  const db = new Database(ws.dbPath, { readonly: true, fileMustExist: true });
  try {
    const r = db.prepare("SELECT data FROM application_settings WHERE id = 'default'").get();
    if (r) row = { id: 'default', data: JSON.parse(r.data) };
  } catch {
    // Table not created yet: fall back to defaults.
  } finally {
    db.close();
  }
}
const readOnlyRepo = { findOneBy: async () => row, save: async () => row };
const health = new HealthService(new SettingsService(readOnlyRepo, ws), ws);

const report = await health.report();
console.log(`\nVideo Factory doctor — workspace ${ws.root}\n`);
for (const c of report.checks) {
  console.log(`${ICON[c.status]} ${c.label.padEnd(30)} ${c.detail}`);
  if (c.hint) console.log(`  ${color(2, '→ ' + c.hint)}`);
}
console.log(`\nAI provider: ${report.provider.id} — ${report.provider.authenticated ? 'ready' : 'not ready'} (${report.provider.detail})`);
console.log(report.ok ? color(32, '\nAll required dependencies are ready.\n') : color(31, '\nSome required dependencies are missing — see hints above.\n'));
process.exit(report.ok ? 0 : 1);
