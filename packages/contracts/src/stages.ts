import { z } from 'zod';

export const STAGE_NAMES = [
  'probe',
  'normalize',
  'analyze_visual',
  'extract_audio',
  'transcribe',
  'detect_silence',
  'plan',
  'validate_plan',
  'motion_assets',
  'timeline',
  'captions',
  'audio_mix',
  'preview',
  'quality_review',
  'validate_render',
  'final_render',
  'export',
] as const;

export const StageNameSchema = z.enum(STAGE_NAMES);
export type StageName = z.infer<typeof StageNameSchema>;

export interface StageDescriptor {
  name: StageName;
  label: string;
  /** Relative cost used to weight overall job progress. */
  weight: number;
  /** "source" stages depend only on the uploaded media and can be shared by all versions. */
  scope: 'source' | 'version';
}

export const STAGES: readonly StageDescriptor[] = [
  { name: 'probe', label: 'Validate & probe media', weight: 1, scope: 'source' },
  { name: 'normalize', label: 'Normalize video', weight: 6, scope: 'source' },
  { name: 'analyze_visual', label: 'Analyze visuals (scenes & frames)', weight: 2, scope: 'source' },
  { name: 'extract_audio', label: 'Extract audio for analysis', weight: 1, scope: 'source' },
  { name: 'transcribe', label: 'Transcribe speech', weight: 12, scope: 'source' },
  { name: 'detect_silence', label: 'Detect silences', weight: 1, scope: 'source' },
  { name: 'plan', label: 'AI editing plan', weight: 12, scope: 'version' },
  { name: 'validate_plan', label: 'Validate editing plan', weight: 1, scope: 'version' },
  { name: 'motion_assets', label: 'Generate motion assets', weight: 2, scope: 'version' },
  { name: 'timeline', label: 'Construct timeline', weight: 1, scope: 'version' },
  { name: 'captions', label: 'Synchronize captions', weight: 1, scope: 'version' },
  { name: 'audio_mix', label: 'Assemble video & audio', weight: 5, scope: 'version' },
  { name: 'preview', label: 'Render preview & stills', weight: 14, scope: 'version' },
  { name: 'quality_review', label: 'AI quality review', weight: 6, scope: 'version' },
  { name: 'validate_render', label: 'Validate rendered result', weight: 2, scope: 'version' },
  { name: 'final_render', label: 'Render final MP4', weight: 24, scope: 'version' },
  { name: 'export', label: 'Produce export artifacts', weight: 1, scope: 'version' },
];

export const StageStatusSchema = z.enum([
  'pending',
  'running',
  'succeeded',
  'cached',
  'failed',
  'cancelled',
  'skipped',
  'awaiting_input',
]);
export type StageStatus = z.infer<typeof StageStatusSchema>;

export const JobStatusSchema = z.enum([
  'queued',
  'running',
  'succeeded',
  'failed',
  'cancelled',
  'awaiting_input',
]);
export type JobStatus = z.infer<typeof JobStatusSchema>;

export const JobKindSchema = z.enum(['generate', 'revise', 'transcribe', 'rerender']);
export type JobKind = z.infer<typeof JobKindSchema>;

export const ErrorInfoSchema = z.object({
  code: z.string(),
  message: z.string(),
  hint: z.string().nullable(),
  retryable: z.boolean(),
});
export type ErrorInfo = z.infer<typeof ErrorInfoSchema>;
