import { z } from 'zod';

export const SpeechEngineChoiceSchema = z.enum(['auto', 'chatterbox', 'system']);
export type SpeechEngineChoice = z.infer<typeof SpeechEngineChoiceSchema>;

export const SpeechEngineSchema = z.enum(['chatterbox', 'system']);
export type SpeechEngine = z.infer<typeof SpeechEngineSchema>;

export const SpeechPreviewSchema = z.object({
  engine: SpeechEngineChoiceSchema.default('auto'),
  voice: z.string().max(100).nullable().default(null),
  language: z.enum(['auto', 'he', 'en']).default('auto'),
  rate: z.number().int().min(80).max(280).default(165),
  text: z.string().trim().min(1).max(240),
});
export type SpeechPreviewRequest = z.infer<typeof SpeechPreviewSchema>;

export interface SpeechVoiceDto {
  id: string;
  engine: SpeechEngine;
  name: string;
  language: 'he' | 'en' | 'other';
  label: string;
}

export interface SpeechLicenseNote {
  part: 'engine' | 'weights' | 'voices';
  name: string;
  terms: string;
}

export interface SpeechStatusDto {
  /** What Automatic will use on this computer right now. */
  automatic: SpeechEngine;
  chatterboxInstalled: boolean;
  chatterboxPython: string | null;
  systemAvailable: boolean;
  voices: SpeechVoiceDto[];
  install: string;
  licenses: SpeechLicenseNote[];
}
