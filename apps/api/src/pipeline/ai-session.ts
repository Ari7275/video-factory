import type { StageName } from '@vf/contracts';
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

/** Reserves one slot of the job budget, then runs the provider. A refused call is not recorded. */
export async function runStructured<T>(ctx: StageContext, session: AiSession, stage: StageName, provider: AiProvider, req: StructuredRequest<T>): Promise<StructuredResult<T>> {
  return provider.generateStructured({
    ...req,
    beforeAttempt: async () => {
      await ctx.usage.guardQuota();
      if (session.calls.n >= ctx.app.maxAiInvocationsPerJob) {
        throw new AiProviderError(
          'BUDGET_EXCEEDED',
          `This job reached its limit of ${ctx.app.maxAiInvocationsPerJob} AI calls.`,
          'Raise “Maximum AI calls per job” in Settings, or import a plan manually. No further call was made.',
        );
      }
      session.calls.n += 1;
    },
    onAttempt: (obs) => session.record(stage, provider.id, obs),
  });
}
