import type { z } from 'zod';
import type { TokenUsage } from './usage-events';

export type InvocationStatus = 'success' | 'failure' | 'cancelled' | 'timeout';

/** One real provider attempt. Token fields are null when the provider did not report them. */
export interface AttemptObservation {
  attempt: number;
  startedAt: string;
  completedAt: string;
  durationMs: number;
  status: InvocationStatus;
  errorCategory: string | null;
  usage: TokenUsage | null;
  providerSessionId: string | null;
}

export type AiErrorCode =
  | 'AUTH_REQUIRED'
  | 'PAID_API_BLOCKED'
  | 'UNAVAILABLE'
  | 'TIMEOUT'
  | 'CANCELLED'
  | 'RATE_LIMITED'
  | 'BUDGET_EXCEEDED'
  | 'INVALID_OUTPUT'
  | 'TOOL_USE_BLOCKED'
  | 'MANUAL_INPUT_REQUIRED'
  | 'PROVIDER_ERROR';

const RETRYABLE: Record<AiErrorCode, boolean> = {
  AUTH_REQUIRED: false,
  PAID_API_BLOCKED: false,
  UNAVAILABLE: false,
  TIMEOUT: true,
  CANCELLED: false,
  RATE_LIMITED: false,
  BUDGET_EXCEEDED: false,
  INVALID_OUTPUT: true,
  // Retrying would repeat the same agent loop and spend another call.
  TOOL_USE_BLOCKED: false,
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
  /**
   * Refuses the call before it starts when the estimated prompt (text plus images) is larger.
   * A refused call is not an attempt and is not counted.
   */
  maxInputTokens?: number;
  /** Called before the provider process starts. Throw to refuse the attempt without recording usage. */
  beforeAttempt?: (attempt: number) => void | Promise<void>;
  /** Called after each real attempt, including failures that already consumed quota. */
  onAttempt?: (observation: AttemptObservation) => void | Promise<void>;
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
