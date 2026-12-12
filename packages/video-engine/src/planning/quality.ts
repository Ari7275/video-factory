export type QualityState = 'processing' | 'passed' | 'unavailable' | 'unresolved' | 'repair_failed' | 'failed' | 'verified' | 'unverified';

const LABELS: Record<QualityState, string> = {
  processing: 'Processing',
  passed: 'Render completed, review passed',
  unavailable: 'Render completed, review unavailable',
  unresolved: 'Render completed with unresolved quality issues',
  repair_failed: 'Render completed, repair failed',
  failed: 'Processing failed',
  verified: 'Repaired and verified',
  unverified: 'Repaired but not reverified',
};

const ROLLED_BACK_LABEL = 'Render completed with unresolved issues, repair rolled back';

export function qualityLabel(state: QualityState): string {
  return LABELS[state];
}

/**
 * Separates a finished encode from the editorial review.
 * A playable file with open findings is not a passed review, and a suggestion
 * that was not repaired does not fail the render.
 */
export function resolveQualityState(input: {
  jobStatus: string;
  reviewEnabled: boolean;
  skipped?: boolean;
  compliant?: boolean;
  blockingFindings: number;
  repairAttempted: boolean;
  repairApplied: boolean;
  repairFailed: boolean;
  /** True when a targeted check confirmed the repair. Null when that check did not run. */
  verified?: boolean | null;
  coverageComplete: boolean;
  graphicCount: number;
  /** A repair was tried, failed its check, and the earlier plan shipped instead. */
  rolledBack?: boolean;
}): { state: QualityState; label: string } {
  if (input.jobStatus === 'failed') return { state: 'failed', label: LABELS.failed };
  if (input.jobStatus === 'queued' || input.jobStatus === 'running' || input.jobStatus === 'cancelled') {
    return { state: 'processing', label: input.jobStatus === 'cancelled' ? 'Cancelled' : LABELS.processing };
  }
  if (!input.reviewEnabled || input.skipped) return { state: 'unavailable', label: LABELS.unavailable };
  if (input.rolledBack) return { state: 'unresolved', label: ROLLED_BACK_LABEL };
  if (input.repairFailed && input.blockingFindings > 0) return { state: 'repair_failed', label: LABELS.repair_failed };
  if (input.repairApplied && input.verified === true && input.blockingFindings === 0 && input.compliant !== false) {
    return { state: 'verified', label: LABELS.verified };
  }
  if (input.repairApplied && input.verified === false) return { state: 'unresolved', label: LABELS.unresolved };
  if (input.repairApplied && input.verified == null) return { state: 'unverified', label: LABELS.unverified };
  const visuallyIncomplete = input.graphicCount > 0 && !input.coverageComplete;
  if (input.blockingFindings > 0 || input.compliant === false || visuallyIncomplete) {
    return { state: 'unresolved', label: LABELS.unresolved };
  }
  return { state: 'passed', label: LABELS.passed };
}
