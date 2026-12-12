import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { CodexCliProvider, emptyCodexCwd, isToolUseEvent } from '../src/codex-cli';
import { NO_TOOLS_PREAMBLE, assertWithinInputBudget, estimatePromptTokens } from '../src/guard';
import { MockProvider } from '../src/mock';
import { AiProviderError, type AttemptObservation } from '../src/types';

const root = mkdtempSync(path.join(tmpdir(), 'vf-tool-guard-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

/**
 * A stand-in `codex` binary. It reports a ChatGPT login, then for `exec` records its cwd and stdin and
 * either tries a command (and would hang) or answers normally. No model is involved.
 */
function fakeCodex(mode: 'command' | 'answer'): string {
  const file = path.join(root, `codex-${mode}`);
  const log = path.join(root, `${mode}.log`);
  writeFileSync(
    file,
    `#!/bin/sh
case "$1" in
  --version) echo "codex-cli 0.0-test"; exit 0;;
  login) echo "Logged in using ChatGPT"; exit 0;;
esac
out=""
prev=""
for arg in "$@"; do
  if [ "$prev" = "--output-last-message" ]; then out="$arg"; fi
  prev="$arg"
done
pwd > "${log}"
cat > "${log}.stdin"
echo '{"type":"thread.started","thread_id":"t1"}'
${mode === 'command'
  ? `echo '{"type":"item.started","item":{"type":"command_execution","command":"cat ~/secret"}}'
exec sleep 20
echo '{"ok":true}' > "$out"`
  : `echo '{"ok":true}' > "$out"
echo '{"type":"turn.completed","usage":{"input_tokens":120,"output_tokens":5}}'`}
exit 0
`,
  );
  chmodSync(file, 0o755);
  return file;
}

const schema = z.object({ ok: z.boolean() });

describe('Codex tool-use guard', () => {
  it('recognizes tool events and nothing else', () => {
    expect(isToolUseEvent({ type: 'item.started', item: { type: 'command_execution' } })).toBe(true);
    expect(isToolUseEvent({ type: 'item.completed', item: { type: 'web_search' } })).toBe(true);
    expect(isToolUseEvent({ type: 'item.completed', item: { type: 'reasoning' } })).toBe(false);
    expect(isToolUseEvent({ type: 'item.completed', item: { type: 'agent_message' } })).toBe(false);
    expect(isToolUseEvent({ type: 'turn.completed' })).toBe(false);
  });

  it('runs Codex from an empty folder outside the workspace', async () => {
    const dir = await emptyCodexCwd();
    try {
      expect(dir.startsWith(tmpdir())).toBe(true);
      expect(readdirSync(dir)).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('aborts a call when the model runs a command, records one failed attempt and does not retry', async () => {
    const scratch = path.join(root, 'scratch-cmd');
    const provider = new CodexCliProvider({ binaryPath: fakeCodex('command'), scratchDir: scratch });
    const attempts: AttemptObservation[] = [];
    let before = 0;
    const started = Date.now();
    const error = await provider
      .generateStructured({
        schemaName: 'repair-patch',
        prompt: 'Return {"ok": true}.',
        schema,
        jsonSchema: {},
        maxAttempts: 3,
        beforeAttempt: () => {
          before += 1;
        },
        onAttempt: (obs) => {
          attempts.push(obs);
        },
      })
      .catch((err: unknown) => err);
    expect(error).toBeInstanceOf(AiProviderError);
    expect((error as AiProviderError).code).toBe('TOOL_USE_BLOCKED');
    expect((error as AiProviderError).retryable).toBe(false);
    expect(before).toBe(1);
    expect(attempts).toHaveLength(1);
    expect(attempts[0]!.errorCategory).toBe('TOOL_USE_BLOCKED');
    expect(Date.now() - started).toBeLessThan(15_000);
    const cwd = readFileSync(path.join(root, 'command.log'), 'utf8').trim();
    expect(cwd.startsWith(scratch)).toBe(false);
    expect(existsSync(cwd)).toBe(false);
  });

  it('prepends the no-tools rule and answers normally when no tool is used', async () => {
    const provider = new CodexCliProvider({ binaryPath: fakeCodex('answer'), scratchDir: path.join(root, 'scratch-ok') });
    const result = await provider.generateStructured({ schemaName: 'quality-review', prompt: 'PROMPT BODY', schema, jsonSchema: {}, maxAttempts: 1 });
    expect(result.data.ok).toBe(true);
    const stdin = readFileSync(path.join(root, 'answer.log.stdin'), 'utf8');
    expect(stdin.startsWith(NO_TOOLS_PREAMBLE)).toBe(true);
    expect(stdin).toContain('PROMPT BODY');
  });
});

describe('input-size guard', () => {
  it('refuses an oversized request before any attempt', async () => {
    let attempts = 0;
    const provider = new MockProvider(() => ({ ok: true }));
    const req = { schemaName: 'repair-patch', prompt: 'x'.repeat(40_000), schema, jsonSchema: {}, maxInputTokens: 5_000, beforeAttempt: () => void (attempts += 1) };
    expect(estimatePromptTokens(req.prompt)).toBe(10_000);
    expect(() => assertWithinInputBudget(req)).toThrow(AiProviderError);
    await expect(provider.generateStructured(req)).rejects.toMatchObject({ code: 'BUDGET_EXCEEDED' });
    expect(attempts).toBe(0);
    expect(provider.calls).toHaveLength(0);
  });

  it('counts images toward the estimate', () => {
    expect(estimatePromptTokens('abcd', 2)).toBe(1 + 3_000);
  });
});
