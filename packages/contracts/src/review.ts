import { z } from 'zod';

export const ReviewSeveritySchema = z.enum(['info', 'warning', 'error']);
export type ReviewSeverity = z.infer<typeof ReviewSeveritySchema>;

export const ReviewTargetKindSchema = z.enum(['graphic', 'element', 'caption', 'interval', 'operation', 'layout']);
export type ReviewTargetKind = z.infer<typeof ReviewTargetKindSchema>;

export const ReviewFindingSchema = z.object({
  severity: ReviewSeveritySchema,
  /** What in the frames, plan or transcript supports this finding. */
  evidence: z.string(),
  timestampSec: z.number().nullable(),
  sceneId: z.string().nullable(),
  /** Stable target so a repair can change one scene instead of the whole plan. */
  targetKind: ReviewTargetKindSchema.nullable().default(null),
  targetId: z.string().nullable().default(null),
  elementId: z.string().nullable().default(null),
  wordIndex: z.number().int().nullable().default(null),
  description: z.string(),
  suggestedCorrection: z.string(),
  repairable: z.boolean(),
});
export type ReviewFinding = z.infer<typeof ReviewFindingSchema>;

/**
 * Post-render review. Factual notes are suspicions, not verified corrections.
 * The model must not claim a statement was independently checked.
 */
export const QualityReviewSchema = z.object({
  compliant: z.boolean(),
  findings: z.array(ReviewFindingSchema),
  factualNotes: z.array(z.string()),
  summary: z.string(),
});
export type QualityReview = z.infer<typeof QualityReviewSchema>;

/** Targeted check of scenes a repair changed. It is not a second full review. */
export const RepairVerificationSchema = z.object({
  resolved: z.boolean(),
  summary: z.string(),
  findings: z
    .array(
      z.object({
        severity: ReviewSeveritySchema,
        sceneId: z.string().nullable(),
        description: z.string(),
        introduced: z.boolean(),
      }),
    )
    .max(12),
  /** One verdict per original finding id. Older verifications have none. */
  checks: z
    .array(
      z.object({
        findingId: z.string(),
        status: z.enum(['resolved', 'unresolved', 'unclear']),
        note: z.string(),
      }),
    )
    .max(16)
    .default([]),
});
export type RepairVerification = z.infer<typeof RepairVerificationSchema>;

/**
 * A problem found by geometry or pixel checks, without a model.
 * Times are timeline seconds. These feed the reviewer's ISSUES block and pick the frames it sees.
 */
export const DeterministicIssueSchema = z.object({
  code: z.string().max(40),
  /** Graphic (scene) id. Null for a whole-frame issue. */
  graphicId: z.string().max(80).nullable(),
  elementId: z.string().max(32).nullable().default(null),
  fromSec: z.number().nonnegative(),
  toSec: z.number().nonnegative(),
  message: z.string().max(400),
  severity: ReviewSeveritySchema,
});
export type DeterministicIssue = z.input<typeof DeterministicIssueSchema>;

/** How a studio render may judge its picture. `none` and `deterministic` never call a model. */
export const StudioReviewModeSchema = z.enum(['ai', 'deterministic', 'none']);
export type StudioReviewMode = z.infer<typeof StudioReviewModeSchema>;

const cut = (value: string, max: number) => value.slice(0, max);

/** Stores a bounded review. A long summary used to reject the whole response. */
export function clampQualityReview(review: QualityReview): QualityReview {
  return {
    compliant: review.compliant,
    summary: cut(review.summary, 1600),
    factualNotes: review.factualNotes.slice(0, 8).map((note) => cut(note, 400)),
    findings: review.findings.slice(0, 12).map((f) => ({
      ...f,
      evidence: cut(f.evidence, 500),
      sceneId: f.sceneId === null ? null : cut(f.sceneId, 80),
      targetId: f.targetId === null ? null : cut(f.targetId, 80),
      elementId: f.elementId === null ? null : cut(f.elementId, 32),
      description: cut(f.description, 800),
      suggestedCorrection: cut(f.suggestedCorrection, 800),
    })),
  };
}
