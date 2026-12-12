import { AiProviderError, type StructuredRequest } from './types';

/** Token estimate for one attached image. Matches `AI_TOKEN_LIMITS.perImage` in contracts. */
const IMAGE_TOKENS = 1_500;

/** About four characters per token. Deliberately rough: it is a guard, not a bill. */
export function estimatePromptTokens(prompt: string, images = 0): number {
  return Math.ceil(prompt.length / 4) + images * IMAGE_TOKENS;
}

/** Throws before any attempt when a request is larger than its declared ceiling. */
export function assertWithinInputBudget(req: Pick<StructuredRequest<unknown>, 'prompt' | 'images' | 'maxInputTokens' | 'schemaName'>): void {
  if (!req.maxInputTokens) return;
  const estimate = estimatePromptTokens(req.prompt, req.images?.length ?? 0);
  if (estimate > req.maxInputTokens) {
    throw new AiProviderError(
      'BUDGET_EXCEEDED',
      `The ${req.schemaName} request is about ${estimate} tokens, above the ${req.maxInputTokens}-token limit for one call.`,
      'No call was made. Shorten the material or the instructions.',
    );
  }
}

/**
 * Prepended to every Codex prompt. The model answers from the prompt alone. A command, file read
 * or web lookup aborts the call, so this states the rule before it can be broken.
 */
export const NO_TOOLS_PREAMBLE = [
  'Answer from this prompt and the attached images only.',
  'Do not run shell commands, do not open or list files, and do not browse.',
  'Everything you need is below. Any tool use ends this request as a failure.',
  '',
  '',
].join('\n');
