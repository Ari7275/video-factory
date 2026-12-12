import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ProcessError, resolveBinary, runProcess } from '@vf/media-processing';
import { NO_TOOLS_PREAMBLE, assertWithinInputBudget } from './guard';
import { extractJson, formatZodIssues } from './json-schema';
import { foldCodexUsage, sessionIdFromEvent } from './usage-events';
import {
  AiProviderError,
  type AiProvider,
  type AttemptObservation,
  type InvocationStatus,
  type ProviderHealth,
  type StructuredRequest,
  type StructuredResult,
} from './types';

export interface CodexCliOptions {
  /** Explicit path to the codex binary; otherwise resolved from PATH and known app bundles. */
  binaryPath?: string | null;
  model?: string | null;
  reasoningEffort?: 'low' | 'medium' | 'high';
  /** Directory where per-call scratch folders (schema, prompt, output) are created. */
  scratchDir: string;
  defaultTimeoutMs?: number;
  /** When false (default) `--ignore-user-config` is passed for reproducible runs; auth is unaffected. */
  useUserConfig?: boolean;
  /** API-key auth bills the OpenAI API; it is refused unless explicitly allowed. */
  allowApiKeyAuth?: boolean;
}

const KNOWN_LOCATIONS = [
  '/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin',
  '/Applications/Codex.app/Contents/Resources/codex-cli/bin',
  '/Applications/Codex.app/Contents/Resources',
];

/** Variables that would make Codex bill a paid API instead of the ChatGPT subscription. */
const STRIPPED_ENV = ['OPENAI_API_KEY', 'CODEX_API_KEY', 'OPENAI_BASE_URL', 'OPENAI_API_BASE', 'AZURE_OPENAI_API_KEY'];

export function resolveCodexBinary(explicit?: string | null): string | null {
  return resolveBinary('codex', explicit, KNOWN_LOCATIONS);
}

export function sanitizedEnv(base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...base };
  for (const key of STRIPPED_ENV) delete env[key];
  env.NO_COLOR = '1';
  return env;
}

export function buildCodexExecArgs(params: {
  workDir: string;
  schemaPath: string;
  outputPath: string;
  model?: string | null;
  reasoningEffort?: string;
  useUserConfig?: boolean;
  images?: string[];
}): string[] {
  const args = [
    'exec',
    // `--image` takes multiple values; the `=` form binds exactly one so it cannot swallow later arguments.
    ...(params.images ?? []).map((img) => `--image=${img}`),
    '--skip-git-repo-check',
    '--ephemeral',
    '--sandbox', 'read-only',
    '--cd', params.workDir,
    '--color', 'never',
    '--json',
    '--output-schema', params.schemaPath,
    '--output-last-message', params.outputPath,
    '-c', 'approval_policy="never"',
  ];
  if (params.reasoningEffort) args.push('-c', `model_reasoning_effort="${params.reasoningEffort}"`);
  if (!params.useUserConfig) args.push('--ignore-user-config');
  if (params.model) args.push('--model', params.model);
  args.push('-');
  return args;
}

/**
 * True for an event that shows the model using a tool: a shell command, a file change, a web search
 * or an MCP call. Generation needs none of them, so any of these aborts the call.
 */
export function isToolUseEvent(ev: { type?: string; item?: { type?: string } } | null | undefined): boolean {
  if (!ev || (ev.type !== 'item.started' && ev.type !== 'item.completed' && ev.type !== 'item.updated')) return false;
  const kind = ev.item?.type ?? '';
  return kind === 'command_execution' || kind === 'file_change' || kind === 'web_search' || kind === 'mcp_tool_call';
}

/** An empty folder outside the workspace. Codex starts there, so there is nothing nearby to read. */
export async function emptyCodexCwd(): Promise<string> {
  return mkdtemp(path.join(tmpdir(), 'vf-codex-'));
}

export function parseLoginStatus(text: string): ProviderHealth['authMode'] {
  if (/logged in using chatgpt/i.test(text)) return 'chatgpt';
  if (/logged in using (an )?api key/i.test(text)) return 'api-key';
  if (/not logged in/i.test(text)) return 'none';
  return 'unknown';
}

export function classifyCodexFailure(text: string): { code: AiProviderError['code']; hint: string | null } {
  if (/not logged in|please (log|sign) in|unauthori[sz]ed|\b401\b|authenticat|token (has )?expired|refresh token/i.test(text))
    return { code: 'AUTH_REQUIRED', hint: 'Run `codex login` in a terminal and sign in with your ChatGPT account.' };
  if (/usage limit|rate.?limit|\b429\b|quota|too many requests/i.test(text))
    return { code: 'RATE_LIMITED', hint: 'Your ChatGPT plan usage limit was reached. Wait and retry, or import a plan manually.' };
  if (/model .*(not (found|supported)|does not exist)|unknown model/i.test(text))
    return { code: 'PROVIDER_ERROR', hint: 'The configured Codex model is not available. Clear the model override in Settings.' };
  return { code: 'PROVIDER_ERROR', hint: null };
}

interface CodexEvent {
  type?: string;
  thread_id?: string;
  threadId?: string;
  message?: string;
  error?: { message?: string };
  item?: { type?: string; text?: string; command?: string };
  usage?: Record<string, unknown>;
}

export class CodexCliProvider implements AiProvider {
  readonly id = 'codex';
  readonly label = 'Codex CLI (ChatGPT account)';

  constructor(private readonly options: CodexCliOptions) {}

  private binary(): string {
    const bin = resolveCodexBinary(this.options.binaryPath);
    if (!bin) {
      throw new AiProviderError(
        'UNAVAILABLE',
        'Codex CLI was not found.',
        'Install it with `npm i -g @openai/codex` (or the ChatGPT desktop app), then run `codex login`. You can also import a plan manually.',
      );
    }
    return bin;
  }

  async health(signal?: AbortSignal): Promise<ProviderHealth> {
    const bin = resolveCodexBinary(this.options.binaryPath);
    if (!bin) {
      return {
        id: this.id,
        available: false,
        authenticated: false,
        authMode: 'none',
        version: null,
        detail: 'Codex CLI not found on PATH or in known application bundles.',
      };
    }
    const env = sanitizedEnv();
    let version: string | null = null;
    try {
      const v = await runProcess(bin, ['--version'], { env, signal, timeoutMs: 20_000 });
      version = /codex-cli\s+(\S+)/.exec(v.stdout)?.[1] ?? v.stdout.trim().split('\n').pop() ?? null;
    } catch (err) {
      return {
        id: this.id,
        available: false,
        authenticated: false,
        authMode: 'unknown',
        version: null,
        detail: `Codex CLI failed to start: ${(err as Error).message}`,
      };
    }
    let statusText = '';
    try {
      const s = await runProcess(bin, ['login', 'status'], { env, signal, timeoutMs: 20_000 });
      statusText = `${s.stdout}\n${s.stderr}`;
    } catch (err) {
      statusText = err instanceof ProcessError ? err.stderrTail || err.message : String(err);
    }
    const authMode = parseLoginStatus(statusText);
    const authenticated = authMode === 'chatgpt' || (authMode === 'api-key' && !!this.options.allowApiKeyAuth);
    const detail =
      authMode === 'chatgpt'
        ? 'Signed in with a ChatGPT account.'
        : authMode === 'api-key'
          ? this.options.allowApiKeyAuth
            ? 'Signed in with an API key (usage is billed to the OpenAI API).'
            : 'Codex is signed in with an API key, which bills the paid API. Sign in with ChatGPT (`codex login`) or allow API-key auth in Settings.'
          : authMode === 'none'
            ? 'Not signed in. Run `codex login` in a terminal.'
            : `Could not determine login state: ${statusText.trim().slice(0, 200)}`;
    return { id: this.id, available: true, authenticated, authMode, version, detail };
  }

  async generateStructured<T>(req: StructuredRequest<T>): Promise<StructuredResult<T>> {
    const bin = this.binary();
    const health = await this.health(req.signal);
    if (health.authMode === 'api-key' && !this.options.allowApiKeyAuth) {
      throw new AiProviderError('PAID_API_BLOCKED', health.detail, 'Run `codex logout` then `codex login` with ChatGPT.');
    }
    if (!health.authenticated) {
      throw new AiProviderError('AUTH_REQUIRED', health.detail, 'Run `codex login` in a terminal, then retry. Or import a plan manually.');
    }

    const maxAttempts = Math.max(1, Math.min(req.maxAttempts ?? 2, 4));
    const started = Date.now();
    assertWithinInputBudget(req);
    let prompt = NO_TOOLS_PREAMBLE + req.prompt;
    let lastError: AiProviderError | null = null;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      if (req.signal?.aborted) throw new AiProviderError('CANCELLED', 'Generation cancelled');
      try {
        await req.beforeAttempt?.(attempt);
      } catch (err) {
        if (err instanceof AiProviderError) throw err;
        throw err;
      }
      const attemptStarted = new Date();
      const events: CodexEvent[] = [];
      let providerSessionId: string | null = null;
      const observe = async (status: InvocationStatus, errorCategory: string | null) => {
        const obs: AttemptObservation = {
          attempt,
          startedAt: attemptStarted.toISOString(),
          completedAt: new Date().toISOString(),
          durationMs: Date.now() - attemptStarted.getTime(),
          status,
          errorCategory,
          usage: foldCodexUsage(events),
          providerSessionId,
        };
        await req.onAttempt?.(obs);
      };
      // Prompt, schema and output are kept for inspection. Codex itself runs in an empty folder.
      const workDir = path.join(this.options.scratchDir, `${req.schemaName}-${Date.now()}-${randomUUID().slice(0, 8)}`);
      await mkdir(workDir, { recursive: true });
      const cwd = await emptyCodexCwd();
      const schemaPath = path.join(workDir, 'schema.json');
      const outputPath = path.join(workDir, 'output.json');
      await writeFile(schemaPath, JSON.stringify(req.jsonSchema, null, 2));
      await writeFile(path.join(workDir, 'prompt.md'), prompt);

      const args = buildCodexExecArgs({
        workDir: cwd,
        schemaPath,
        outputPath,
        model: this.options.model,
        reasoningEffort: this.options.reasoningEffort,
        useUserConfig: this.options.useUserConfig,
        images: req.images,
      });
      req.onLog?.('info', `Codex attempt ${attempt}/${maxAttempts} started`);
      const errors: string[] = [];
      const stop = new AbortController();
      const onOuterAbort = () => stop.abort();
      // A signal that is already aborted never fires 'abort', so carry its state over first.
      if (req.signal?.aborted) stop.abort();
      else req.signal?.addEventListener('abort', onOuterAbort, { once: true });
      let toolUse: string | null = null;
      try {
        await runProcess(bin, args, {
          env: sanitizedEnv(),
          cwd,
          stdin: prompt,
          signal: stop.signal,
          timeoutMs: req.timeoutMs ?? this.options.defaultTimeoutMs ?? 420_000,
          onStdoutLine: (line) => {
            const ev = this.handleEvent(line, errors, req.onLog);
            if (!ev) return;
            events.push(ev);
            providerSessionId = sessionIdFromEvent(ev) ?? providerSessionId;
            if (!toolUse && isToolUseEvent(ev)) {
              toolUse = `${ev.item?.type ?? 'tool'}${ev.item?.command ? `: ${ev.item.command.slice(0, 200)}` : ''}`;
              req.onLog?.('warn', `Codex tried to use a tool (${toolUse}). The call was stopped.`);
              stop.abort();
            }
          },
          onStderrLine: (line) => {
            if (/^WARNING: proceeding, even though/.test(line)) return;
            req.onLog?.('debug', `codex: ${line.slice(0, 400)}`);
          },
        });
      } catch (err) {
        if (err instanceof ProcessError) {
          if (err.code === 'CANCELLED' && toolUse && !req.signal?.aborted) {
            await observe('failure', 'TOOL_USE_BLOCKED');
            throw new AiProviderError(
              'TOOL_USE_BLOCKED',
              `Codex tried to use a tool (${toolUse}), so the call was stopped.`,
              'The request was not retried. The model must answer from the prompt alone.',
            );
          }
          if (err.code === 'CANCELLED') {
            await observe('cancelled', 'CANCELLED');
            throw new AiProviderError('CANCELLED', 'Generation cancelled');
          }
          if (err.code === 'TIMEOUT') {
            lastError = new AiProviderError('TIMEOUT', `Codex did not respond within ${Math.round((req.timeoutMs ?? 420_000) / 1000)}s.`, 'Increase the Codex timeout in Settings or retry.');
            await observe('timeout', 'TIMEOUT');
            continue;
          }
          if (err.code === 'ENOENT') throw new AiProviderError('UNAVAILABLE', err.message);
          const text = `${errors.join('\n')}\n${err.stderrTail}`;
          const { code, hint } = classifyCodexFailure(text);
          lastError = new AiProviderError(code, `Codex failed: ${(errors[errors.length - 1] ?? err.message).slice(0, 400)}`, hint);
          await observe('failure', code);
          if (!lastError.retryable) throw lastError;
          await sleep(3000 * attempt, req.signal);
          continue;
        }
        await observe('failure', 'PROVIDER_ERROR');
        throw err;
      } finally {
        req.signal?.removeEventListener('abort', onOuterAbort);
        await rm(cwd, { recursive: true, force: true }).catch(() => undefined);
      }
      if (toolUse) {
        // The process ended on its own before the abort landed. The answer is still not trusted.
        await observe('failure', 'TOOL_USE_BLOCKED');
        throw new AiProviderError('TOOL_USE_BLOCKED', `Codex tried to use a tool (${toolUse}), so the call was stopped.`, 'The request was not retried. The model must answer from the prompt alone.');
      }

      if (!existsSync(outputPath)) {
        lastError = new AiProviderError('INVALID_OUTPUT', 'Codex finished without producing a final message.');
        await observe('failure', 'INVALID_OUTPUT');
        continue;
      }
      const raw = await readFile(outputPath, 'utf8');
      let json: unknown;
      try {
        json = extractJson(raw);
      } catch (e) {
        lastError = new AiProviderError('INVALID_OUTPUT', `Codex returned non-JSON output: ${(e as Error).message}`);
        await observe('failure', 'INVALID_OUTPUT');
        prompt = `${NO_TOOLS_PREAMBLE}${req.prompt}\n\nIMPORTANT: Your previous answer was not valid JSON. Reply with only the JSON object.`;
        continue;
      }
      const parsed = req.schema.safeParse(json);
      if (parsed.success) {
        req.onLog?.('info', `Codex produced a valid ${req.schemaName} in ${Math.round((Date.now() - started) / 1000)}s`);
        const reported = foldCodexUsage(events)?.inputTokens ?? null;
        if (req.maxInputTokens && reported != null && reported > req.maxInputTokens) {
          req.onLog?.('warn', `Codex reported ${reported} input tokens for ${req.schemaName}, above the ${req.maxInputTokens}-token limit for one call. It counts toward the job's token ceiling.`);
        }
        await observe('success', null);
        return {
          data: parsed.data,
          raw,
          provider: this.id,
          model: this.options.model ?? null,
          durationMs: Date.now() - started,
          attempts: attempt,
        };
      }
      const issues = formatZodIssues(parsed.error);
      req.onLog?.('warn', `Codex output failed validation:\n${issues}`);
      lastError = new AiProviderError('INVALID_OUTPUT', `Codex output failed schema validation:\n${issues}`);
      await observe('failure', 'INVALID_OUTPUT');
      prompt = `${NO_TOOLS_PREAMBLE}${req.prompt}\n\nIMPORTANT: Your previous answer failed validation with these issues:\n${issues}\nReturn a corrected JSON object that satisfies every constraint.`;
    }
    throw lastError ?? new AiProviderError('PROVIDER_ERROR', 'Codex generation failed');
  }

  private handleEvent(line: string, errors: string[], onLog: StructuredRequest<unknown>['onLog']): CodexEvent | null {
    let ev: CodexEvent;
    try {
      ev = JSON.parse(line) as CodexEvent;
    } catch {
      onLog?.('debug', `codex: ${line.slice(0, 300)}`);
      return null;
    }
    switch (ev.type) {
      case 'error':
        errors.push(ev.message ?? 'unknown error');
        onLog?.('warn', `Codex error: ${ev.message}`);
        break;
      case 'turn.failed':
        errors.push(ev.error?.message ?? 'turn failed');
        onLog?.('warn', `Codex turn failed: ${ev.error?.message}`);
        break;
      case 'item.completed':
        if (ev.item?.type === 'reasoning' && ev.item.text) onLog?.('debug', `Codex reasoning: ${ev.item.text.slice(0, 300)}`);
        else if (ev.item?.type === 'command_execution') onLog?.('warn', `Codex attempted a command (blocked): ${(ev.item.command ?? '').slice(0, 200)}`);
        break;
      case 'turn.completed':
        if (ev.usage && typeof ev.usage.input_tokens === 'number') {
          onLog?.('info', `Codex usage: ${ev.usage.input_tokens} input / ${typeof ev.usage.output_tokens === 'number' ? ev.usage.output_tokens : 'unknown'} output tokens`);
        }
        break;
      default:
        break;
    }
    return ev;
  }
}

function sleep(ms: number, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(t);
        reject(new AiProviderError('CANCELLED', 'Generation cancelled'));
      },
      { once: true },
    );
  });
}
