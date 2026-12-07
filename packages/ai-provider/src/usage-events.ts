/**
 * Codex `exec --json` usage folding.
 *
 * `turn.completed` reports that turn. A later `thread.completed` reports the
 * session total. Other events are ignored so a repeated usage object is not
 * counted twice. Missing numbers stay null; they are never treated as zero.
 */

export interface TokenUsage {
  inputTokens: number | null;
  cachedInputTokens: number | null;
  outputTokens: number | null;
  extra: Record<string, number | null>;
}

const KNOWN = ['input_tokens', 'cached_input_tokens', 'output_tokens'] as const;

export function readTokenUsage(raw: unknown): TokenUsage | null {
  if (!raw || typeof raw !== 'object') return null;
  const src = raw as Record<string, unknown>;
  const num = (key: string): number | null => (typeof src[key] === 'number' && Number.isFinite(src[key] as number) ? (src[key] as number) : null);
  const extra: Record<string, number | null> = {};
  for (const [key, value] of Object.entries(src)) {
    if ((KNOWN as readonly string[]).includes(key)) continue;
    extra[key] = typeof value === 'number' && Number.isFinite(value) ? value : null;
  }
  const usage: TokenUsage = {
    inputTokens: num('input_tokens'),
    cachedInputTokens: num('cached_input_tokens'),
    outputTokens: num('output_tokens'),
    extra,
  };
  const known = usage.inputTokens != null || usage.cachedInputTokens != null || usage.outputTokens != null;
  if (!known && Object.keys(extra).length === 0) return null;
  return usage;
}

function add(a: number | null, b: number | null): number | null {
  if (a == null || b == null) return null;
  return a + b;
}

function sum(parts: TokenUsage[]): TokenUsage {
  return parts.reduce(
    (acc, part) => ({
      inputTokens: add(acc.inputTokens, part.inputTokens),
      cachedInputTokens: add(acc.cachedInputTokens, part.cachedInputTokens),
      outputTokens: add(acc.outputTokens, part.outputTokens),
      extra: { ...acc.extra, ...part.extra },
    }),
    { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, extra: {} } as TokenUsage,
  );
}

function same(a: TokenUsage, b: TokenUsage): boolean {
  return a.inputTokens === b.inputTokens && a.cachedInputTokens === b.cachedInputTokens && a.outputTokens === b.outputTokens;
}

/** True when every known summed field is covered by an equal or larger thread total. */
function covers(total: TokenUsage, summed: TokenUsage): boolean {
  const ge = (t: number | null, s: number | null) => s == null || (t != null && t >= s);
  return ge(total.inputTokens, summed.inputTokens) && ge(total.cachedInputTokens, summed.cachedInputTokens) && ge(total.outputTokens, summed.outputTokens);
}

export interface UsageEvent {
  type?: string;
  usage?: unknown;
}

/**
 * One number per process. Per-turn totals are summed. A session total replaces
 * that sum when it matches or covers it, so a cumulative final event is not added again.
 */
export function foldCodexUsage(events: UsageEvent[]): TokenUsage | null {
  const turns: TokenUsage[] = [];
  let thread: TokenUsage | null = null;
  for (const ev of events) {
    const usage = readTokenUsage(ev.usage);
    if (!usage) continue;
    if (ev.type === 'turn.completed') turns.push(usage);
    else if (ev.type === 'thread.completed') thread = usage;
  }
  if (!turns.length) return thread;
  const summed = turns.length === 1 ? turns[0] : sum(turns);
  if (!thread) return summed;
  if (same(thread, summed) || covers(thread, summed)) return thread;
  return summed;
}

export function sessionIdFromEvent(ev: { type?: string; thread_id?: unknown; threadId?: unknown }): string | null {
  if (ev.type !== 'thread.started') return null;
  const id = ev.thread_id ?? ev.threadId;
  return typeof id === 'string' && id.length > 0 && id.length < 80 ? id : null;
}
