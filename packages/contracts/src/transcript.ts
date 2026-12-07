import { z } from 'zod';
import { ResolvedLanguageSchema } from './settings';

export const TranscriptWordSchema = z.object({
  /** Stable index of the word inside the transcript. */
  i: z.number().int().nonnegative(),
  text: z.string().max(200),
  start: z.number().nonnegative(),
  end: z.number().nonnegative(),
  confidence: z.number().min(0).max(1).nullable(),
  /** Set when a correction was applied but should be offered for review. */
  uncertain: z.boolean().optional(),
});
export type TranscriptWord = z.infer<typeof TranscriptWordSchema>;

export const TranscriptSegmentSchema = z.object({
  startWord: z.number().int().nonnegative(),
  endWord: z.number().int().nonnegative(),
  start: z.number(),
  end: z.number(),
  text: z.string(),
});
export type TranscriptSegment = z.infer<typeof TranscriptSegmentSchema>;

export const CorrectionRecordSchema = z.object({
  id: z.string().max(48),
  startWord: z.number().int().nonnegative(),
  endWord: z.number().int().nonnegative(),
  /** Index in the corrected word list when the word is still present. */
  displayWord: z.number().int().nullable(),
  expected: z.string().nullable(),
  replacement: z.array(z.string()),
  confidence: z.enum(['high', 'uncertain']),
  reason: z.string(),
  source: z.enum(['model', 'script', 'user', 'repair']),
  status: z.enum(['applied', 'rejected', 'pending']),
  startSec: z.number().nullable(),
  endSec: z.number().nullable(),
  detail: z.string(),
});
export type CorrectionRecord = z.infer<typeof CorrectionRecordSchema>;

export const TranscriptDataSchema = z.object({
  language: ResolvedLanguageSchema,
  durationSec: z.number(),
  model: z.string(),
  words: z.array(TranscriptWordSchema),
  segments: z.array(TranscriptSegmentSchema),
  correctedFromScript: z.boolean(),
  /** How many correction patches were applied. Absent on raw Whisper output. */
  correctionCount: z.number().int().nonnegative().optional(),
  /** Provenance for model, script and repair patches. Absent on raw Whisper output. */
  corrections: z.array(CorrectionRecordSchema).optional(),
});
export type TranscriptData = z.infer<typeof TranscriptDataSchema>;

/**
 * A change to a span of raw transcript words.
 * One replacement token for several words is a merge. Several tokens for one word split the span.
 * An empty `text` array is rejected: corrections must not delete or invent speech by omission.
 */
export const TranscriptCorrectionSchema = z.object({
  startWord: z.number().int().nonnegative(),
  endWord: z.number().int().nonnegative(),
  text: z.array(z.string().max(80)).max(6),
  confidence: z.enum(['high', 'uncertain']),
  reason: z.string().max(160),
  /** Original words the model claims to be replacing. Null skips the check. */
  expected: z.string().max(200).nullable().optional(),
  source: z.enum(['model', 'script', 'user', 'repair']).nullable().optional(),
});
export type TranscriptCorrection = z.infer<typeof TranscriptCorrectionSchema>;

export const TranscriptWordEditSchema = z.object({
  i: z.number().int().nonnegative(),
  text: z.string().max(200),
});

export const TranscriptUpdateSchema = z.object({
  words: z.array(TranscriptWordEditSchema).max(50_000),
});
export type TranscriptUpdate = z.infer<typeof TranscriptUpdateSchema>;
