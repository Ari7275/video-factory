import { z } from 'zod';

export const ReviewSeveritySchema = z.enum(['info', 'warning', 'error']);
export type ReviewSeverity = z.infer<typeof ReviewSeveritySchema>;

export const ReviewFindingSchema = z.object({
  severity: ReviewSeveritySchema,
  /** What in the frames, plan or transcript supports this finding. */
  evidence: z.string().max(500),
  timestampSec: z.number().nullable(),
  sceneId: z.string().max(80).nullable(),
  description: z.string().max(800),
  suggestedCorrection: z.string().max(800),
  repairable: z.boolean(),
});
export type ReviewFinding = z.infer<typeof ReviewFindingSchema>;

/**
 * Post-render review. Factual notes are suspicions, not verified corrections.
 * The model must not claim a statement was independently checked.
 */
export const QualityReviewSchema = z.object({
  compliant: z.boolean(),
  findings: z.array(ReviewFindingSchema).max(12),
  factualNotes: z.array(z.string().max(400)).max(8),
  summary: z.string().max(600),
});
export type QualityReview = z.infer<typeof QualityReviewSchema>;
