/**
 * Token ceilings for one job. Codex reports usage after a turn, so the per-call limit is checked
 * on the prompt before the call and on the reported usage after it; the per-job limit refuses later calls.
 */
export const AI_TOKEN_LIMITS = {
  /** Estimated input tokens one call may send (prompt text plus attached images). */
  perCallInput: 80_000,
  /** Reported input tokens one job may spend across all of its calls, retries included. */
  perJobInput: 400_000,
  /** Token estimate for one attached image. */
  perImage: 1_500,
} as const;

/** Rough token count of prompt text: about four characters per token, Hebrew and digits included. */
export function estimateTokens(text: string, images = 0): number {
  return Math.ceil(text.length / 4) + images * AI_TOKEN_LIMITS.perImage;
}

export interface QuotaWindowDto {
  usedPercent: number;
  remainingPercent: number | null;
  windowDurationMins: number | null;
  resetsAt: number | null;
}

export interface AccountQuotaDto {
  available: boolean;
  detail: string;
  retrievedAt: string | null;
  planType: string | null;
  ordinaryUsageAllowed: boolean | null;
  primary: QuotaWindowDto | null;
  secondary: QuotaWindowDto | null;
  credits: { hasCredits: boolean; unlimited: boolean; balance: string | null } | null;
  dashboardUrl: string;
  authMode: 'chatgpt' | 'api-key' | 'none' | 'unknown';
  authenticated: boolean;
  model: string | null;
  reasoningEffort: string | null;
  warning: string | null;
}

export interface InvocationDto {
  id: string;
  projectId: string | null;
  versionId: string | null;
  jobId: string | null;
  stage: string;
  provider: string;
  model: string | null;
  reasoningEffort: string | null;
  attempt: number;
  startedAt: string;
  completedAt: string;
  durationMs: number;
  inputTokens: number | null;
  cachedInputTokens: number | null;
  outputTokens: number | null;
  status: 'success' | 'failure' | 'cancelled' | 'timeout';
  errorCategory: string | null;
}

export interface UsageBucket {
  key: string;
  label: string;
  invocations: number;
  succeeded: number;
  failed: number;
  inputTokens: number | null;
  cachedInputTokens: number | null;
  outputTokens: number | null;
}

export interface UsageSummaryDto {
  from: string;
  to: string;
  invocations: number;
  succeeded: number;
  failed: number;
  cancelled: number;
  timedOut: number;
  /** Sum of reported tokens. Null when every invocation omitted that field. */
  inputTokens: number | null;
  cachedInputTokens: number | null;
  outputTokens: number | null;
  invocationsMissingTokens: number;
  byStage: UsageBucket[];
  byProject: UsageBucket[];
  byVersion: UsageBucket[];
  recent: InvocationDto[];
}
