import { BadRequestException, HttpException, NotFoundException } from '@nestjs/common';
import type { ErrorInfo } from '@vf/contracts';
import { AiProviderError } from '@vf/ai-provider';
import { ProcessError } from '@vf/media-processing';
import type { z } from 'zod';
import { UnsafePathError } from './workspace.service';

/** A classified pipeline failure with a user-facing message and recovery hint. */
export class StageError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly hint: string | null = null,
    readonly retryable = false,
  ) {
    super(message);
    this.name = 'StageError';
  }
}

export class CancelledError extends Error {
  constructor() {
    super('Cancelled by user');
    this.name = 'CancelledError';
  }
}

export function toErrorInfo(err: unknown): ErrorInfo {
  if (err instanceof StageError) return { code: err.code, message: err.message, hint: err.hint, retryable: err.retryable };
  if (err instanceof AiProviderError) return { code: `AI_${err.code}`, message: err.message, hint: err.hint, retryable: err.retryable };
  if (err instanceof ProcessError) {
    const hint =
      err.code === 'ENOENT'
        ? 'A required tool is missing. Open Settings → Health, or run `pnpm doctor`.'
        : err.code === 'TIMEOUT'
          ? 'The operation took too long. Retry, or try a shorter video.'
          : null;
    return { code: `PROCESS_${err.code}`, message: err.message, hint, retryable: err.code !== 'ENOENT' };
  }
  if (err instanceof CancelledError) return { code: 'CANCELLED', message: 'Cancelled by user', hint: null, retryable: true };
  const message = err instanceof Error ? err.message : String(err);
  return { code: 'INTERNAL', message: message.slice(0, 1000), hint: 'Check the job log for details, then retry.', retryable: true };
}

export function parseBody<T>(schema: z.ZodType<T>, body: unknown): T {
  const result = schema.safeParse(body);
  if (!result.success) {
    throw new BadRequestException({
      message: 'Invalid request',
      issues: result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    });
  }
  return result.data;
}

export function notFound(what: string): never {
  throw new NotFoundException(`${what} not found`);
}

export function mapUnsafe(err: unknown): never {
  if (err instanceof UnsafePathError) throw new BadRequestException(err.message);
  if (err instanceof HttpException) throw err;
  throw err;
}
