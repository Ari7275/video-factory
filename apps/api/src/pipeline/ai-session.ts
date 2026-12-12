import { AI_TOKEN_LIMITS, type StageName } from '@vf/contracts';
import { AiProviderError, type AiProvider, type AttemptObservation, type StructuredRequest, type StructuredResult } from '@vf/ai-provider';
import type { StageContext } from './types';

export interface AiSession {
  calls: { n: number };
  record(stage: StageName, provider: string, obs: AttemptObservation): Promise<void>;
}

export function aiSession(ctx: StageContext): AiSession {
  return {
    calls: ctx.aiCalls,
    record: async (stage, provider, obs) => {
      try {
        await ctx.usage.record({
          ...obs,
          projectId: ctx.project.id,
          versionId: ctx.version.id,
          jobId: ctx.job.id,
          stage,
          provider,
          model: ctx.app.codexModel,
          reasoningEffort: ctx.app.codexReasoningEffort,
        });
      } catch (err) {
        ctx.log('warn', `Usage was not saved: ${(err as Error).message}`);
      }
    },
  };
}

/** Reserves one slot of the shared job budget. A refused call does not increment the counter. */
export function claimAiCall(used: number, max: number): number {
  if (used >= max) {
    throw new AiProviderError(
      'BUDGET_EXCEEDED',
      `This job reached its limit of ${max} AI calls.`,
      'Raise “Maximum AI calls per job” in Settings, or import a plan manually. No further call was made.',
    );
  }
  return used + 1;
}

/** Reserves one slot of the job budget, then runs the provider. A refused call is not recorded. */
export async function runStructured<T>(ctx: StageContext, session: AiSession, stage: StageName, provider: AiProvider, req: StructuredRequest<T>): Promise<StructuredResult<T>> {
  return provider.generateStructured({
    ...req,
    maxInputTokens: req.maxInputTokens ?? AI_TOKEN_LIMITS.perCallInput,
    beforeAttempt: async () => {
      await ctx.usage.guardQuota();
      await guardJobTokens(ctx.usage, ctx.job.id);
      session.calls.n = claimAiCall(session.calls.n, ctx.app.maxAiInvocationsPerJob);
    },
    onAttempt: (obs) => session.record(stage, provider.id, obs),
  });
}

/** Applies the per-job token ceiling when the usage service supports it (the real one does). */
export async function guardJobTokens(usage: object, jobId: string, limit: number = AI_TOKEN_LIMITS.perJobInput): Promise<void> {
  const guard = (usage as { guardJobTokens?: (jobId: string, limit: number) => Promise<void> }).guardJobTokens;
  if (typeof guard === 'function') await guard.call(usage, jobId, limit);
}

/** Calls a job already made, so a retry continues the same budget instead of starting over. */
export async function initialCallCount(usage: object, jobId: string): Promise<number> {
  const count = (usage as { callsForJob?: (jobId: string) => Promise<number> }).callsForJob;
  if (typeof count !== 'function') return 0;
  try {
    return Math.max(0, await count.call(usage, jobId));
  } catch {
    return 0;
  }
}
