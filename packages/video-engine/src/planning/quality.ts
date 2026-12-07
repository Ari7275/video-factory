export type QualityState = 'processing' | 'passed' | 'unavailable' | 'unresolved' | 'repair_failed' | 'failed';

const LABELS: Record<QualityState, string> = {
  processing: 'Processing',
  passed: 'Render completed, review passed',
  unavailable: 'Render completed, review unavailable',
  unresolved: 'Render completed with unresolved quality issues',
  repair_failed: 'Render completed, repair failed',
  failed: 'Processing failed',
};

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
  coverageComplete: boolean;
  graphicCount: number;
}): { state: QualityState; label: string } {
  if (input.jobStatus === 'failed') return { state: 'failed', label: LABELS.failed };
  if (input.jobStatus === 'queued' || input.jobStatus === 'running' || input.jobStatus === 'cancelled') {
    return { state: 'processing', label: input.jobStatus === 'cancelled' ? 'Cancelled' : LABELS.processing };
  }
  if (!input.reviewEnabled || input.skipped) return { state: 'unavailable', label: LABELS.unavailable };
  if (input.repairFailed && input.blockingFindings > 0) return { state: 'repair_failed', label: LABELS.repair_failed };
  const visuallyIncomplete = input.graphicCount > 0 && !input.coverageComplete;
  if (input.blockingFindings > 0 || input.compliant === false || visuallyIncomplete) {
    return { state: 'unresolved', label: LABELS.unresolved };
  }
  return { state: 'passed', label: LABELS.passed };
}
