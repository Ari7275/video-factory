import { spawn } from 'node:child_process';
import { sanitizedEnv } from './codex-cli';

/** Official ChatGPT page for Codex subscription usage. Not scraped; only linked. */
export const CODEX_USAGE_DASHBOARD_URL = 'https://chatgpt.com/codex/settings/usage';

export interface QuotaWindow {
  usedPercent: number;
  /** Derived from usedPercent. Null when the provider did not send a used percentage. */
  remainingPercent: number | null;
  windowDurationMins: number | null;
  /** Unix seconds, when the provider sent a reset time. */
  resetsAt: number | null;
}

export interface AccountQuota {
  retrievedAt: string;
  planType: string | null;
  ordinaryUsageAllowed: boolean | null;
  primary: QuotaWindow | null;
  secondary: QuotaWindow | null;
  credits: { hasCredits: boolean; unlimited: boolean; balance: string | null } | null;
}

export type RateLimitRead = { ok: true; quota: AccountQuota } | { ok: false; reason: string };

function windowOf(raw: unknown): QuotaWindow | null {
  if (!raw || typeof raw !== 'object') return null;
  const src = raw as Record<string, unknown>;
  if (typeof src.usedPercent !== 'number' || !Number.isFinite(src.usedPercent)) return null;
  return {
    usedPercent: src.usedPercent,
    remainingPercent: Math.max(0, Math.min(100, 100 - src.usedPercent)),
    windowDurationMins: typeof src.windowDurationMins === 'number' ? src.windowDurationMins : null,
    resetsAt: typeof src.resetsAt === 'number' ? src.resetsAt : null,
  };
}

/** Parses an `account/rateLimits/read` result. Unknown windows stay null. */
export function parseRateLimitResult(result: unknown): AccountQuota | null {
  if (!result || typeof result !== 'object') return null;
  const root = result as Record<string, unknown>;
  const limits = root.rateLimits;
  if (!limits || typeof limits !== 'object') return null;
  const src = limits as Record<string, unknown>;
  const creditsRaw = src.credits;
  let credits: AccountQuota['credits'] = null;
  if (creditsRaw && typeof creditsRaw === 'object') {
    const c = creditsRaw as Record<string, unknown>;
    if (typeof c.hasCredits === 'boolean' && typeof c.unlimited === 'boolean') {
      credits = { hasCredits: c.hasCredits, unlimited: c.unlimited, balance: typeof c.balance === 'string' ? c.balance : null };
    }
  }
  return {
    retrievedAt: new Date().toISOString(),
    planType: typeof src.planType === 'string' ? src.planType : null,
    ordinaryUsageAllowed: typeof root.ordinaryUsageAllowed === 'boolean' ? root.ordinaryUsageAllowed : null,
    primary: windowOf(src.primary),
    secondary: windowOf(src.secondary),
    credits,
  };
}

interface RpcMessage {
  id?: number;
  method?: string;
  result?: unknown;
  error?: { message?: string };
}

/**
 * Reads account limits through the Codex app server.
 * This does not start a generation turn and does not read auth files.
 */
export async function readAccountRateLimits(bin: string, timeoutMs = 12_000, baseEnv: NodeJS.ProcessEnv = process.env): Promise<RateLimitRead> {
  const env = sanitizedEnv(baseEnv);
  const messages: RpcMessage[] = [];
  let buf = '';
  const consume = (chunk: string) => {
    buf += chunk;
    let nl = buf.indexOf('\n');
    while (nl >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      nl = buf.indexOf('\n');
      if (!line.startsWith('{')) continue;
      try {
        messages.push(JSON.parse(line) as RpcMessage);
      } catch {
        /* ignore non-JSON noise */
      }
    }
  };
  const child = spawn(bin, ['app-server'], { env, stdio: ['pipe', 'pipe', 'pipe'] });
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', consume);
  const send = (msg: unknown) => child.stdin.write(`${JSON.stringify(msg)}\n`);
  const waitFor = (id: number) =>
    new Promise<RpcMessage>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('timeout')), timeoutMs);
      const tick = () => {
        const found = messages.find((m) => m.id === id);
        if (found) {
          clearTimeout(timer);
          resolve(found);
          return;
        }
        if (child.exitCode != null) {
          clearTimeout(timer);
          reject(new Error('app-server exited'));
          return;
        }
        setTimeout(tick, 30);
      };
      tick();
    });
  try {
    send({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { clientInfo: { name: 'video-factory', version: '0.1.0' }, capabilities: { experimentalApi: true } },
    });
    const hello = await waitFor(1);
    if (hello.error) return { ok: false, reason: hello.error.message ?? 'Codex refused the app-server handshake.' };
    send({ jsonrpc: '2.0', method: 'initialized' });
    send({ jsonrpc: '2.0', id: 2, method: 'account/rateLimits/read', params: { excludeResetCreditDetails: true } });
    const reply = await waitFor(2);
    if (reply.error) return { ok: false, reason: reply.error.message ?? 'Codex did not return account limits.' };
    const quota = parseRateLimitResult(reply.result);
    if (!quota) return { ok: false, reason: 'Codex returned account data without a rate-limit snapshot.' };
    return { ok: true, quota };
  } catch (err) {
    const reason = (err as Error).message;
    if (reason === 'timeout') return { ok: false, reason: 'Timed out waiting for Codex account limits.' };
    return { ok: false, reason: `Could not read Codex account limits (${reason}).` };
  } finally {
    child.kill();
  }
}
