import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { randomUUID } from 'node:crypto';
import { Between, type Repository } from 'typeorm';
import type { AccountQuotaDto, UsageBucket, UsageSummaryDto } from '@vf/contracts';
import {
  AiProviderError,
  CODEX_USAGE_DASHBOARD_URL,
  readAccountRateLimits,
  resolveCodexBinary,
  type AccountQuota,
  type AttemptObservation,
  type QuotaWindow,
} from '@vf/ai-provider';
import { AiInvocationEntity } from '../entities';
import { SettingsService } from '../settings/settings.service';

export interface InvocationWrite extends AttemptObservation {
  projectId: string | null;
  versionId: string | null;
  jobId: string | null;
  stage: string;
  provider: string;
  model: string | null;
  reasoningEffort: string | null;
}

@Injectable()
export class UsageService {
  private quotaCache: { at: number; value: AccountQuotaDto } | null = null;

  constructor(
    @InjectRepository(AiInvocationEntity) private readonly repo: Repository<AiInvocationEntity>,
    private readonly settings: SettingsService,
  ) {}

  async record(input: InvocationWrite): Promise<void> {
    await this.repo.save(
      this.repo.create({
        id: randomUUID(),
        projectId: input.projectId,
        versionId: input.versionId,
        jobId: input.jobId,
        stage: input.stage,
        provider: input.provider,
        model: input.model,
        reasoningEffort: input.reasoningEffort,
        attempt: input.attempt,
        startedAt: new Date(input.startedAt),
        completedAt: new Date(input.completedAt),
        durationMs: input.durationMs,
        inputTokens: input.usage?.inputTokens ?? null,
        cachedInputTokens: input.usage?.cachedInputTokens ?? null,
        outputTokens: input.usage?.outputTokens ?? null,
        extra: input.usage && Object.keys(input.usage.extra).length ? input.usage.extra : null,
        status: input.status,
        errorCategory: input.errorCategory,
        providerSessionId: input.providerSessionId,
      }),
    );
  }

  /**
   * Real attempts already recorded for a job. A retried job continues from this count instead of
   * starting a fresh budget.
   */
  async callsForJob(jobId: string): Promise<number> {
    return this.repo.count({ where: { jobId } });
  }

  /** Reported input tokens a job has spent across all its attempts. Unreported counts are not guessed. */
  async inputTokensForJob(jobId: string): Promise<number> {
    const rows = await this.repo.find({ where: { jobId }, select: { inputTokens: true } });
    return rows.reduce((sum, row) => sum + (row.inputTokens ?? 0), 0);
  }

  /** Refuses another call once a job has spent its input-token ceiling. */
  async guardJobTokens(jobId: string, limit: number): Promise<void> {
    if (!jobId || !(limit > 0)) return;
    const used = await this.inputTokensForJob(jobId);
    if (used < limit) return;
    throw new AiProviderError(
      'BUDGET_EXCEEDED',
      `This job already used ${used} input tokens, above its limit of ${limit}.`,
      'No further AI call was made. Start a new version, or re-render without AI.',
    );
  }

  /** Refuses the call when a known remaining window is under the configured pause. Unknown quota does not block. */
  async guardQuota(): Promise<void> {
    const app = await this.settings.get();
    if (app.pauseBelowPercent == null) return;
    const quota = await this.account({ force: false });
    if (!quota.available) return;
    const windows = [quota.primary, quota.secondary].filter((w): w is NonNullable<typeof w> => !!w && w.remainingPercent != null);
    const low = windows.find((w) => w.remainingPercent! < app.pauseBelowPercent!);
    if (!low) return;
    throw new AiProviderError(
      'RATE_LIMITED',
      `Remaining Codex quota is ${low.remainingPercent}%, below the pause threshold of ${app.pauseBelowPercent}%.`,
      'Wait for the window to reset, or change the pause threshold in Settings. No further AI call was made.',
    );
  }

  async account(opts: { force?: boolean } = {}): Promise<AccountQuotaDto> {
    const app = await this.settings.get();
    const fresh = this.quotaCache && Date.now() - this.quotaCache.at < 60_000 ? this.quotaCache.value : null;
    if (fresh && !opts.force) return fresh;
    const provider = await this.settings.codexProvider();
    const health = await provider.health();
    const base = {
      dashboardUrl: CODEX_USAGE_DASHBOARD_URL,
      authMode: health.authMode,
      authenticated: health.authenticated,
      model: app.codexModel,
      reasoningEffort: app.codexReasoningEffort,
      warning: null as string | null,
    };
    if (!health.authenticated || health.authMode === 'none') {
      const dto: AccountQuotaDto = { ...base, available: false, detail: health.detail, retrievedAt: null, planType: null, ordinaryUsageAllowed: null, primary: null, secondary: null, credits: null };
      return dto;
    }
    const bin = resolveCodexBinary(app.codexBinaryPath);
    if (!bin) {
      return { ...base, available: false, detail: 'Codex CLI was not found, so account limits are unavailable.', retrievedAt: null, planType: null, ordinaryUsageAllowed: null, primary: null, secondary: null, credits: null };
    }
    const read = await readAccountRateLimits(bin);
    if (!read.ok) {
      return { ...base, available: false, detail: read.reason, retrievedAt: null, planType: null, ordinaryUsageAllowed: null, primary: null, secondary: null, credits: null };
    }
    const warning = warningFor(read.quota, app.lowQuotaWarningPercent);
    const dto: AccountQuotaDto = {
      ...base,
      available: true,
      detail: 'Read from the Codex app server. This request does not start a generation.',
      retrievedAt: read.quota.retrievedAt,
      planType: read.quota.planType,
      ordinaryUsageAllowed: read.quota.ordinaryUsageAllowed,
      primary: read.quota.primary,
      secondary: read.quota.secondary,
      credits: read.quota.credits,
      warning,
    };
    this.quotaCache = { at: Date.now(), value: dto };
    return dto;
  }

  async summary(fromIso?: string, toIso?: string): Promise<UsageSummaryDto> {
    const to = toIso ? new Date(toIso.length === 10 ? `${toIso}T23:59:59.999` : toIso) : new Date();
    const from = fromIso ? new Date(fromIso) : new Date(to.getFullYear(), to.getMonth(), 1);
    const rows = await this.repo.find({ where: { startedAt: Between(from, to) }, order: { startedAt: 'DESC' } });
    const count = (status: AiInvocationEntity['status']) => rows.filter((r) => r.status === status).length;
    const known = (pick: (r: AiInvocationEntity) => number | null) => {
      const values = rows.map(pick).filter((n): n is number => n != null);
      return values.length ? values.reduce((a, b) => a + b, 0) : null;
    };
    return {
      from: from.toISOString(),
      to: to.toISOString(),
      invocations: rows.length,
      succeeded: count('success'),
      failed: count('failure'),
      cancelled: count('cancelled'),
      timedOut: count('timeout'),
      inputTokens: known((r) => r.inputTokens),
      cachedInputTokens: known((r) => r.cachedInputTokens),
      outputTokens: known((r) => r.outputTokens),
      invocationsMissingTokens: rows.filter((r) => r.inputTokens == null && r.outputTokens == null).length,
      byStage: buckets(rows, (r) => r.stage, (r) => r.stage),
      byProject: buckets(rows, (r) => r.projectId ?? 'none', (r) => r.projectId ?? 'Outside a project'),
      byVersion: buckets(rows, (r) => r.versionId ?? 'none', (r) => r.versionId ?? 'No version'),
      recent: rows.slice(0, 40).map(toDto),
    };
  }
}

function warningFor(quota: AccountQuota, threshold: number): string | null {
  const lows = [quota.primary, quota.secondary].filter((w): w is QuotaWindow => !!w && w.remainingPercent != null && w.remainingPercent < threshold);
  if (!lows.length) return null;
  return lows.map((w) => `${w.remainingPercent}% remaining in a ${w.windowDurationMins ?? 'unknown'}-minute window`).join('; ');
}

function buckets(rows: AiInvocationEntity[], key: (r: AiInvocationEntity) => string, label: (r: AiInvocationEntity) => string): UsageBucket[] {
  const map = new Map<string, UsageBucket>();
  for (const row of rows) {
    const id = key(row);
    const bucket = map.get(id) ?? { key: id, label: label(row), invocations: 0, succeeded: 0, failed: 0, inputTokens: null, cachedInputTokens: null, outputTokens: null };
    bucket.invocations += 1;
    if (row.status === 'success') bucket.succeeded += 1;
    if (row.status === 'failure' || row.status === 'timeout') bucket.failed += 1;
    bucket.inputTokens = addKnown(bucket.inputTokens, row.inputTokens);
    bucket.cachedInputTokens = addKnown(bucket.cachedInputTokens, row.cachedInputTokens);
    bucket.outputTokens = addKnown(bucket.outputTokens, row.outputTokens);
    map.set(id, bucket);
  }
  return [...map.values()].sort((a, b) => b.invocations - a.invocations);
}

function addKnown(sum: number | null, value: number | null): number | null {
  if (value == null) return sum;
  return (sum ?? 0) + value;
}

function toDto(row: AiInvocationEntity) {
  return {
    id: row.id,
    projectId: row.projectId,
    versionId: row.versionId,
    jobId: row.jobId,
    stage: row.stage,
    provider: row.provider,
    model: row.model,
    reasoningEffort: row.reasoningEffort,
    attempt: row.attempt,
    startedAt: row.startedAt.toISOString(),
    completedAt: row.completedAt.toISOString(),
    durationMs: row.durationMs,
    inputTokens: row.inputTokens,
    cachedInputTokens: row.cachedInputTokens,
    outputTokens: row.outputTokens,
    status: row.status,
    errorCategory: row.errorCategory,
  };
}
