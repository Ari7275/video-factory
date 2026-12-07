import { extractJson, formatZodIssues } from './json-schema';
import {
  AiProviderError,
  type AiProvider,
  type ProviderHealth,
  type StructuredRequest,
  type StructuredResult,
} from './types';

/**
 * Offline fallback: never calls a model. Generation requests surface the prompt and schema so the
 * user can produce the JSON elsewhere (e.g. in ChatGPT) and import it.
 */
export class ManualJsonProvider implements AiProvider {
  readonly id = 'manual';
  readonly label = 'Manual JSON import';

  async health(): Promise<ProviderHealth> {
    return {
      id: this.id,
      available: true,
      authenticated: true,
      authMode: 'none',
      version: null,
      detail: 'Plans are imported manually; no AI service is contacted.',
    };
  }

  async generateStructured<T>(_req: StructuredRequest<T>): Promise<StructuredResult<T>> {
    throw new AiProviderError(
      'MANUAL_INPUT_REQUIRED',
      'Manual provider selected: paste a plan JSON generated from the provided prompt.',
      'Copy the prompt, generate the JSON in ChatGPT or another tool, then import it.',
    );
  }

  /** Parses and validates user-supplied JSON (string or already-parsed value). */
  static parse<T>(input: unknown, schema: StructuredRequest<T>['schema']): T {
    let value = input;
    if (typeof input === 'string') {
      try {
        value = extractJson(input);
      } catch (e) {
        throw new AiProviderError('INVALID_OUTPUT', `Imported text is not valid JSON: ${(e as Error).message}`);
      }
    }
    const parsed = schema.safeParse(value);
    if (!parsed.success) {
      throw new AiProviderError('INVALID_OUTPUT', `Imported plan failed validation:\n${formatZodIssues(parsed.error)}`);
    }
    return parsed.data;
  }
}
