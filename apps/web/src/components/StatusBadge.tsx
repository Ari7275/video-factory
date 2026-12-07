import { Badge } from './ui';

const MAP: Record<string, { tone: 'neutral' | 'success' | 'warning' | 'danger' | 'info' | 'primary'; label: string }> = {
  draft: { tone: 'neutral', label: 'Draft' },
  ready: { tone: 'info', label: 'Ready' },
  processing: { tone: 'primary', label: 'Processing' },
  queued: { tone: 'neutral', label: 'Queued' },
  running: { tone: 'primary', label: 'Running' },
  completed: { tone: 'success', label: 'Completed' },
  rendered: { tone: 'info', label: 'Rendered' },
  passed: { tone: 'success', label: 'Review passed' },
  unavailable: { tone: 'warning', label: 'Review unavailable' },
  unresolved: { tone: 'warning', label: 'Quality issues' },
  repair_failed: { tone: 'danger', label: 'Repair failed' },
  verified: { tone: 'success', label: 'Repaired and verified' },
  unverified: { tone: 'warning', label: 'Repaired, not reverified' },
  succeeded: { tone: 'success', label: 'Done' },
  cached: { tone: 'success', label: 'Cached' },
  failed: { tone: 'danger', label: 'Failed' },
  cancelled: { tone: 'warning', label: 'Cancelled' },
  awaiting_input: { tone: 'warning', label: 'Needs plan' },
  pending: { tone: 'neutral', label: 'Pending' },
  skipped: { tone: 'neutral', label: 'Skipped' },
};

export function StatusBadge({ status }: { status: string }) {
  const m = MAP[status] ?? { tone: 'neutral' as const, label: status };
  return (
    <Badge tone={m.tone}>
      {status === 'running' || status === 'processing' ? <span className="size-1.5 animate-pulse rounded-full bg-current" /> : null}
      {m.label}
    </Badge>
  );
}
