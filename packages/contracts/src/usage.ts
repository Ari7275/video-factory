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
