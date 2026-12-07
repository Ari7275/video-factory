import { describe, expect, it } from 'vitest';
import { AiProviderError } from '../src/types';
import { foldCodexUsage, readTokenUsage } from '../src/usage-events';
import { parseRateLimitResult } from '../src/rate-limits';
import { classifyCodexFailure } from '../src/codex-cli';

describe('Codex usage events', () => {
  it('keeps missing token fields null', () => {
    expect(readTokenUsage({ input_tokens: 12 })).toEqual({ inputTokens: 12, cachedInputTokens: null, outputTokens: null, extra: {} });
    expect(readTokenUsage({})).toBeNull();
    expect(readTokenUsage(undefined)).toBeNull();
  });

  it('sums per-turn usage and does not add a matching session total again', () => {
    const turn = { type: 'turn.completed', usage: { input_tokens: 10, cached_input_tokens: 4, output_tokens: 3 } };
    expect(foldCodexUsage([turn])?.inputTokens).toBe(10);
    expect(foldCodexUsage([turn, { type: 'thread.completed', usage: { input_tokens: 10, cached_input_tokens: 4, output_tokens: 3 } }])?.inputTokens).toBe(10);
    expect(
      foldCodexUsage([
        { type: 'turn.completed', usage: { input_tokens: 10, cached_input_tokens: 0, output_tokens: 2 } },
        { type: 'turn.completed', usage: { input_tokens: 5, cached_input_tokens: 1, output_tokens: 1 } },
      ]),
    ).toMatchObject({ inputTokens: 15, cachedInputTokens: 1, outputTokens: 3 });
  });

  it('prefers a cumulative thread total over summing it with the turns', () => {
    const folded = foldCodexUsage([
      { type: 'turn.completed', usage: { input_tokens: 10, cached_input_tokens: 0, output_tokens: 2 } },
      { type: 'turn.completed', usage: { input_tokens: 5, cached_input_tokens: 0, output_tokens: 1 } },
      { type: 'thread.completed', usage: { input_tokens: 15, cached_input_tokens: 0, output_tokens: 3 } },
    ]);
    expect(folded?.inputTokens).toBe(15);
    expect(folded?.outputTokens).toBe(3);
  });

  it('ignores usage repeated on other events', () => {
    const usage = { input_tokens: 8, cached_input_tokens: 0, output_tokens: 1 };
    expect(foldCodexUsage([{ type: 'item.completed', usage }, { type: 'turn.completed', usage }])?.inputTokens).toBe(8);
  });

  it('does not retry quota or authentication failures', () => {
    expect(new AiProviderError(classifyCodexFailure('usage limit reached').code, 'x').retryable).toBe(false);
    expect(new AiProviderError('AUTH_REQUIRED', 'x').retryable).toBe(false);
    expect(new AiProviderError('BUDGET_EXCEEDED', 'x').retryable).toBe(false);
  });
});

describe('account rate limits', () => {
  it('parses the windows Codex actually returns', () => {
    const quota = parseRateLimitResult({
      ordinaryUsageAllowed: true,
      rateLimits: {
        planType: 'plus',
        primary: { usedPercent: 4, windowDurationMins: 300, resetsAt: 100 },
        secondary: { usedPercent: 19, windowDurationMins: 10080, resetsAt: 200 },
        credits: { hasCredits: false, unlimited: false, balance: '0' },
      },
    });
    expect(quota?.primary).toMatchObject({ usedPercent: 4, remainingPercent: 96, windowDurationMins: 300 });
    expect(quota?.secondary?.remainingPercent).toBe(81);
    expect(quota?.credits?.balance).toBe('0');
    expect(quota?.planType).toBe('plus');
  });

  it('returns null when the snapshot is missing instead of inventing zeros', () => {
    expect(parseRateLimitResult({})).toBeNull();
    expect(parseRateLimitResult({ rateLimits: { primary: {} } })?.primary).toBeNull();
    expect(parseRateLimitResult({ rateLimits: {} })?.credits).toBeNull();
  });
});
