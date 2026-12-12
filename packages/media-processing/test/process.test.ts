import { describe, expect, it } from 'vitest';
import { ProcessError, runProcess } from '../src/process';

// A background child inherits the pipes and outlives its parent, the way a tool's helper can.
// Before the fix, runProcess waited for 'close', i.e. for the helper to exit too.
const HOLDS_PIPES = ['-c', 'sleep 8 & wait'];

describe('runProcess settles after a kill', () => {
  it('rejects promptly on timeout even when a grandchild keeps stdout open', async () => {
    const started = Date.now();
    const error = await runProcess('/bin/sh', HOLDS_PIPES, { timeoutMs: 200 }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ProcessError);
    expect((error as ProcessError).code).toBe('TIMEOUT');
    expect(Date.now() - started).toBeLessThan(3000);
  });

  it('rejects promptly on cancel even when a grandchild keeps stdout open', async () => {
    const controller = new AbortController();
    const started = Date.now();
    const pending = runProcess('/bin/sh', HOLDS_PIPES, { signal: controller.signal }).catch((e: unknown) => e);
    setTimeout(() => controller.abort(), 150);
    const error = await pending;
    expect((error as ProcessError).code).toBe('CANCELLED');
    expect(Date.now() - started).toBeLessThan(3000);
  });

  it('still returns all output of a normal run', async () => {
    const result = await runProcess('/bin/sh', ['-c', 'printf "a\\nb\\n"; printf "err" 1>&2']);
    expect(result).toEqual({ exitCode: 0, stdout: 'a\nb\n', stderr: 'err' });
  });

  it('settles a normal exit whose pipes stay open, after a short grace period', async () => {
    const started = Date.now();
    const result = await runProcess('/bin/sh', ['-c', 'echo done; sleep 8 &']);
    expect(result.stdout).toBe('done\n');
    expect(Date.now() - started).toBeLessThan(5000);
  });
});
