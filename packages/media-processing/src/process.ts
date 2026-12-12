import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';

export class ProcessError extends Error {
  constructor(
    message: string,
    readonly code: 'ENOENT' | 'TIMEOUT' | 'CANCELLED' | 'EXIT',
    readonly exitCode: number | null,
    readonly stderrTail: string,
  ) {
    super(message);
    this.name = 'ProcessError';
  }
}

export interface RunOptions {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  signal?: AbortSignal;
  timeoutMs?: number;
  stdin?: string;
  onStdoutLine?: (line: string) => void;
  onStderrLine?: (line: string) => void;
  /** Max bytes of stdout/stderr retained in memory. */
  maxBuffer?: number;
}

export interface RunResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

function lineSplitter(cb: ((line: string) => void) | undefined) {
  let buf = '';
  return {
    push(chunk: string) {
      if (!cb) return;
      buf += chunk;
      let idx: number;
      while ((idx = buf.search(/\r?\n|\r/)) >= 0) {
        const line = buf.slice(0, idx);
        const sepLen = buf[idx] === '\r' && buf[idx + 1] === '\n' ? 2 : 1;
        buf = buf.slice(idx + sepLen);
        if (line.length) cb(line);
      }
    },
    flush() {
      if (cb && buf.length) cb(buf);
      buf = '';
    },
  };
}

function appendBounded(current: string, chunk: string, max: number): string {
  const next = current + chunk;
  return next.length > max ? next.slice(next.length - max) : next;
}

/**
 * Runs a binary with an argument array (never through a shell).
 * Rejects with a classified ProcessError on spawn failure, timeout, cancellation or non-zero exit.
 */
export function runProcess(command: string, args: readonly string[], opts: RunOptions = {}): Promise<RunResult> {
  const maxBuffer = opts.maxBuffer ?? 4 * 1024 * 1024;
  return new Promise((resolve, reject) => {
    if (opts.signal?.aborted) {
      reject(new ProcessError(`${path.basename(command)} cancelled`, 'CANCELLED', null, ''));
      return;
    }
    const child = spawn(command, [...args], {
      cwd: opts.cwd,
      env: opts.env ?? process.env,
      shell: false,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    let settled = false;
    let killReason: 'TIMEOUT' | 'CANCELLED' | null = null;
    const outLines = lineSplitter(opts.onStdoutLine);
    const errLines = lineSplitter(opts.onStderrLine);

    const kill = (reason: 'TIMEOUT' | 'CANCELLED') => {
      if (killReason) return;
      killReason = reason;
      child.kill('SIGTERM');
      setTimeout(() => {
        if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
      }, 3000).unref();
    };
    const onAbort = () => kill('CANCELLED');
    opts.signal?.addEventListener('abort', onAbort, { once: true });
    const timer = opts.timeoutMs ? setTimeout(() => kill('TIMEOUT'), opts.timeoutMs) : null;

    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (c: string) => {
      stdout = appendBounded(stdout, c, maxBuffer);
      outLines.push(c);
    });
    child.stderr.on('data', (c: string) => {
      stderr = appendBounded(stderr, c, maxBuffer);
      errLines.push(c);
    });
    child.stdin.on('error', () => undefined);
    if (opts.stdin !== undefined) child.stdin.end(opts.stdin);
    else child.stdin.end();

    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onAbort);
      outLines.flush();
      errLines.flush();
      fn();
    };

    child.on('error', (err: NodeJS.ErrnoException) => {
      finish(() =>
        reject(
          new ProcessError(
            err.code === 'ENOENT' ? `Executable not found: ${command}` : `Failed to start ${command}: ${err.message}`,
            err.code === 'ENOENT' ? 'ENOENT' : 'EXIT',
            null,
            '',
          ),
        ),
      );
    });
    const settle = (code: number | null) => {
      finish(() => {
        const tail = stderr.slice(-4000);
        const name = path.basename(command);
        if (killReason === 'CANCELLED') reject(new ProcessError(`${name} cancelled`, 'CANCELLED', code, tail));
        else if (killReason === 'TIMEOUT')
          reject(new ProcessError(`${name} timed out after ${opts.timeoutMs} ms`, 'TIMEOUT', code, tail));
        else if (code !== 0)
          reject(new ProcessError(`${name} exited with code ${code}: ${lastMeaningfulLine(tail)}`, 'EXIT', code, tail));
        else resolve({ exitCode: 0, stdout, stderr });
      });
    };
    // 'close' waits for every stdio pipe to close. A grandchild that inherited the pipes (a helper the
    // tool started) can hold them open long after the process itself exited, so 'exit' also settles:
    // promptly after a kill, or after a grace period for the last output otherwise.
    child.on('close', (code) => settle(code));
    child.on('exit', (code) => {
      if (settled) return;
      setTimeout(() => {
        if (settled) return;
        settle(code);
        child.stdout.destroy();
        child.stderr.destroy();
      }, killReason ? EXIT_GRACE_AFTER_KILL_MS : EXIT_GRACE_MS);
    });
  });
}

/** How long to wait for buffered output after the process exited, before settling without 'close'. */
const EXIT_GRACE_MS = 2000;
const EXIT_GRACE_AFTER_KILL_MS = 150;

function lastMeaningfulLine(text: string): string {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  return lines.slice(-2).join(' | ').slice(0, 500);
}

const COMMON_BIN_DIRS = ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin'];

/** Resolves an executable from an explicit path, PATH, or common Homebrew locations. */
export function resolveBinary(name: string, explicit?: string | null, extraDirs: string[] = []): string | null {
  if (explicit) return existsSync(explicit) ? explicit : null;
  const dirs = [...(process.env.PATH ?? '').split(path.delimiter), ...COMMON_BIN_DIRS, ...extraDirs];
  for (const dir of dirs) {
    if (!dir) continue;
    const candidate = path.join(dir, name);
    if (existsSync(candidate)) return candidate;
  }
  return null;
}
