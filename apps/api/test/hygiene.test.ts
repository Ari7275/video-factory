import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const root = path.resolve(__dirname, '../../..');

function tracked(): string[] {
  return execFileSync('git', ['ls-files'], { cwd: root, encoding: 'utf8' }).split('\n').filter(Boolean);
}

const FORBIDDEN = [
  /(^|\/)\.env$/,
  /(^|\/)\.env\.(?!example$).+/,
  /(^|\/)auth\.json$/,
  /\.sqlite(-wal|-shm|-journal)?$/,
  /\.(mp4|mov|m4v|webm|wav|mp3|m4a|gguf)$/,
  /^workspace\/(?!README\.md$|\.gitkeep$)/,
];

describe('repository hygiene', () => {
  it('does not track user media, secrets, databases or workspace data', () => {
    const bad = tracked().filter((file) => FORBIDDEN.some((re) => re.test(file)));
    expect(bad).toEqual([]);
  });

  it('keeps the runtime prompt templates and does not ignore them', () => {
    const files = tracked();
    expect(files).toContain('prompts/edit-plan.md');
    expect(files).toContain('pnpm-lock.yaml');
    expect(existsSync(path.join(root, 'prompts/quality-review.md'))).toBe(true);
    for (const file of ['prompts/edit-plan.md', 'prompts/quality-review.md']) {
      let ignored = false;
      try {
        execFileSync('git', ['check-ignore', '-q', file], { cwd: root });
        ignored = true;
      } catch {
        ignored = false;
      }
      expect(ignored).toBe(false);
    }
  });
});
