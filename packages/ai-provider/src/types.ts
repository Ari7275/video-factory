import type { z } from 'zod';

export type AiErrorCode =
  | 'AUTH_REQUIRED'
  | 'PAID_API_BLOCKED'
  | 'UNAVAILABLE'
  | 'TIMEOUT'
  | 'CANCELLED'
  | 'RATE_LIMITED'
  | 'INVALID_OUTPUT'
  | 'MANUAL_INPUT_REQUIRED'
  | 'PROVIDER_ERROR';

const RETRYABLE: Record<AiErrorCode, boolean> = {
  AUTH_REQUIRED: false,
  PAID_API_BLOCKED: false,
  UNAVAILABLE: false,
  TIMEOUT: true,
  CANCELLED: false,
  RATE_LIMITED: true,
  INVALID_OUTPUT: true,
  MANUAL_INPUT_REQUIRED: false,
  PROVIDER_ERROR: true,
};

export class AiProviderError extends Error {
  readonly retryable: boolean;
  constructor(
    readonly code: AiErrorCode,
    message: string,
    readonly hint: string | null = null,
  ) {
    super(message);
    this.name = 'AiProviderError';
    this.retryable = RETRYABLE[code];
  }
}

export interface StructuredRequest<T> {
  /** Stable name for the schema, used in logs and file names. */
  schemaName: string;
  prompt: string;
  schema: z.ZodType<T>;
  /** Strict JSON Schema for providers that support constrained decoding. */
  jsonSchema: Record<string, unknown>;
  signal?: AbortSignal;
  timeoutMs?: number;
  onLog?: (level: 'info' | 'warn' | 'debug', message: string) => void;
  /** Bounded attempts for invalid-output recovery. */
  maxAttempts?: number;
  /** Optional local image files (e.g. a frame contact sheet) attached to the prompt. */
  images?: string[];
}

export interface StructuredResult<T> {
  data: T;
  raw: string;
  provider: string;
  model: string | null;
  durationMs: number;
  attempts: number;
}

export interface ProviderHealth {
  id: string;
  available: boolean;
  authenticated: boolean;
  authMode: 'chatgpt' | 'api-key' | 'none' | 'unknown';
  version: string | null;
  detail: string;
}

/**
 * Business-agnostic structured generation interface. Additional providers
 * (e.g. Ollama, OpenAI API) implement this same contract.
 */
export interface AiProvider {
  readonly id: string;
  readonly label: string;
  health(signal?: AbortSignal): Promise<ProviderHealth>;
  generateStructured<T>(request: StructuredRequest<T>): Promise<StructuredResult<T>>;
}
