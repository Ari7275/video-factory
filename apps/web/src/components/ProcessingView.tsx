import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Circle, CircleDashed, FileJson, Loader2, RotateCcw, Square, XCircle, Zap } from 'lucide-react';
import type { JobDto, StageDto } from '@vf/contracts';
import { api } from '@/lib/api';
import { AI_STAGES, stageWords } from '@/lib/words';
import { useJobStream, type LogLine } from '@/lib/useJobStream';
import { cn, formatElapsed } from '@/lib/utils';
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, ErrorBanner, Progress } from './ui';
import { ManualPlanDialog } from './ManualPlanDialog';

function StageIcon({ s }: { s: StageDto }) {
  if (s.status === 'running') return <Loader2 className="size-4 animate-spin text-primary" />;
  if (s.status === 'succeeded') return <CheckCircle2 className="size-4 text-success" />;
  if (s.status === 'cached') return <Zap className="size-4 text-success" />;
  if (s.status === 'failed') return <XCircle className="size-4 text-destructive" />;
  if (s.status === 'cancelled') return <Square className="size-3.5 text-warning" />;
  if (s.status === 'awaiting_input') return <AlertTriangle className="size-4 text-warning" />;
  if (s.status === 'skipped') return <CircleDashed className="size-4 text-muted-foreground" />;
  return <Circle className="size-4 text-muted-foreground/50" />;
}

function useNow(active: boolean) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [active]);
  return now;
}

function stageElapsed(s: StageDto, now: number) {
  if (!s.startedAt) return null;
  const end = s.finishedAt ? new Date(s.finishedAt).getTime() : s.status === 'running' ? now : null;
  return end ? formatElapsed(end - new Date(s.startedAt).getTime()) : null;
}

function LogView({ logs }: { logs: LogLine[] }) {
  const ref = useRef<HTMLDivElement>(null);
  const [showDebug, setShowDebug] = useState(false);
  const visible = useMemo(() => (showDebug ? logs : logs.filter((l) => l.level !== 'debug')), [logs, showDebug]);
  useEffect(() => {
    const el = ref.current;
    if (el && el.scrollHeight - el.scrollTop - el.clientHeight < 120) el.scrollTop = el.scrollHeight;
  }, [visible.length]);
  return (
    <Card className="flex min-h-0 flex-col">
      <CardHeader className="flex-row items-center justify-between pb-3">
        <CardTitle>Technical details</CardTitle>
        <label className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
          <input type="checkbox" checked={showDebug} onChange={(e) => setShowDebug(e.target.checked)} /> verbose
        </label>
      </CardHeader>
      <div ref={ref} className="mx-5 mb-5 h-[420px] overflow-y-auto rounded-md border border-border bg-black/40 p-3 font-mono text-[11.5px] leading-relaxed">
        {visible.length ? (
          visible.map((l, i) => (
            <div
              key={i}
              className={cn(
                'whitespace-pre-wrap break-words',
                l.level === 'error' ? 'text-destructive' : l.level === 'warn' ? 'text-warning' : l.level === 'debug' ? 'text-muted-foreground/60' : 'text-foreground/85',
              )}
            >
              <span className="text-muted-foreground/60">{new Date(l.at).toLocaleTimeString()} </span>
              {l.stage ? <span className="text-accent">[{l.stage}] </span> : null}
              {l.message}
            </div>
          ))
        ) : (
          <p className="text-muted-foreground">Waiting for output…</p>
        )}
      </div>
    </Card>
  );
}

export function ProcessingView({ projectId, initialJob }: { projectId: string; initialJob: JobDto }) {
  const { job: live, logs, connected } = useJobStream(initialJob.id, projectId);
  const job = live ?? initialJob;
  const active = job.status === 'running' || job.status === 'queued';
  const now = useNow(active);
  const [busy, setBusy] = useState<'cancel' | 'retry' | null>(null);
  const [manualOpen, setManualOpen] = useState(false);
  const elapsed = job.startedAt ? (job.finishedAt && !active ? new Date(job.finishedAt).getTime() : now) - new Date(job.startedAt).getTime() : 0;
  const failedStage = job.stages.find((s) => s.status === 'failed' || s.status === 'awaiting_input');
  const planProblem = failedStage && ['plan', 'validate_plan'].includes(failedStage.name);
  const running = job.stages.find((s) => s.status === 'running');

  const act = async (kind: 'cancel' | 'retry') => {
    setBusy(kind);
    try {
      await (kind === 'cancel' ? api.cancelJob(job.id) : api.retryJob(job.id));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="flex flex-col gap-5">
      <Card>
        <CardContent className="flex flex-wrap items-center gap-6">
          <div className="min-w-56 flex-1">
            <div className="flex items-center gap-2">
              <p className="text-sm font-semibold">
                {job.status === 'succeeded'
                  ? job.kind === 'studio'
                    ? 'Your video is ready'
                    : (job.quality?.label ?? 'The video is ready')
                  : job.status === 'failed'
                    ? 'Something stopped the video'
                    : job.status === 'cancelled'
                      ? 'Cancelled'
                      : job.status === 'awaiting_input'
                        ? 'The edit needs a plan from you'
                        : running
                          ? stageWords(running.name, running.label)
                          : 'Waiting to start'}
              </p>
              {!connected && active ? <Badge tone="neutral">Reconnecting</Badge> : null}
            </div>
            <Progress value={job.progress} className="mt-3 h-2" indicatorClassName={job.status === 'failed' ? 'bg-destructive' : undefined} />
            <p className="mt-2 text-xs text-muted-foreground">
              {Math.round(job.progress * 100)}% of the work is finished · {formatElapsed(elapsed)} elapsed. This is not a time estimate.
            </p>
          </div>
          <div className="flex gap-2">
            {active ? (
              <Button variant="secondary" onClick={() => act('cancel')} loading={busy === 'cancel'}>
                <Square /> Cancel
              </Button>
            ) : null}
            {['failed', 'cancelled', 'awaiting_input'].includes(job.status) ? (
              <Button onClick={() => act('retry')} loading={busy === 'retry'}>
                <RotateCcw /> Try again
              </Button>
            ) : null}
            {planProblem || job.status === 'awaiting_input' ? (
              <Button variant="secondary" onClick={() => setManualOpen(true)}>
                <FileJson /> Import a saved plan
              </Button>
            ) : null}
          </div>
        </CardContent>
      </Card>

      <p className="text-sm text-muted-foreground">
        {job.kind === 'studio'
          ? 'Offline planning stays on this computer and does not rewrite your source. AI planning, review, and repair use your signed-in account, and they stop at the budget for the profile you chose. A step that says it used your account did.'
          : 'Deciding the edit, and reviewing it, can use your signed-in AI account. A step marked Reused was not called again.'}
      </p>

      {job.error && job.status !== 'cancelled' ? (
        <ErrorBanner title={job.status === 'awaiting_input' ? 'Manual plan required' : `Failed at “${failedStage?.label ?? job.currentStage}”`} message={job.error.message} hint={job.error.hint}>
          {planProblem || job.status === 'awaiting_input' ? (
            <Button size="sm" variant="secondary" onClick={() => setManualOpen(true)}>
              <FileJson /> Get prompt & import plan manually
            </Button>
          ) : null}
        </ErrorBanner>
      ) : null}

      {job.status === 'succeeded' && job.quality ? (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2">
              Editorial review <Badge tone={job.quality.state === 'passed' ? 'success' : job.quality.state === 'repair_failed' ? 'danger' : 'warning'}>{job.quality.label}</Badge>
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-2 text-sm">
            {job.quality.summary ? <p>{job.quality.summary}</p> : null}
            {job.quality.coverage ? <p className="text-xs text-muted-foreground">{job.quality.coverage.note}</p> : null}
            {job.quality.repair ? (
              <p className="text-xs text-muted-foreground">
                Repair {job.quality.repair.attempted ? (job.quality.repair.applied ? 'applied' : 'not applied') : 'not needed'}: {job.quality.repair.outcome}
              </p>
            ) : null}
            {job.quality.findings.length ? (
              <ul className="flex flex-col gap-1.5 text-xs">
                {job.quality.findings.map((f, i) => (
                  <li key={i} className={f.severity === 'error' ? 'text-destructive' : f.severity === 'warning' ? 'text-warning' : 'text-muted-foreground'}>
                    {f.severity}
                    {f.timestampSec !== null ? ` · ${f.timestampSec.toFixed(1)}s` : ''}
                    {f.targetId ? ` · ${f.targetId}` : ''}: {f.description}
                  </li>
                ))}
              </ul>
            ) : null}
          </CardContent>
        </Card>
      ) : null}

      <div className="flex flex-col gap-5">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle>What’s happening</CardTitle>
          </CardHeader>
          <ol className="px-3 pb-3">
            {job.stages.map((s, i) => (
              <li key={s.id} className={cn('rounded-md px-2 py-2', s.status === 'running' && 'bg-primary/5')}>
                <div className="flex items-center gap-2.5">
                  <StageIcon s={s} />
                  <span className="w-5 text-right font-mono text-[10px] text-muted-foreground">{i + 1}</span>
                  <span className={cn('flex-1 text-sm', s.status === 'pending' && 'text-muted-foreground')}>
                    {stageWords(s.name, s.label)}
                    {(job.kind !== 'studio' ? AI_STAGES.has(s.name) : /AI account|Uses your/.test(s.summary ?? '')) && !['pending', 'skipped'].includes(s.status) ? (
                      <span className="ml-2 text-[11px] text-muted-foreground">Uses your AI account</span>
                    ) : null}
                  </span>
                  {s.cached ? <Badge tone="success">Reused</Badge> : null}
                  <span className="font-mono text-[11px] text-muted-foreground">{stageElapsed(s, now)}</span>
                </div>
                {s.status === 'running' ? <Progress value={s.progress} className="ml-[3.25rem] mt-1.5 h-1 w-auto" /> : null}
                {s.summary && s.status !== 'running' ? <p className="ml-[3.25rem] mt-0.5 text-[11px] text-muted-foreground">{s.summary}</p> : null}
                {s.error ? <p className="ml-[3.25rem] mt-0.5 text-[11px] text-destructive">{s.error.message.slice(0, 220)}</p> : null}
              </li>
            ))}
          </ol>
        </Card>
        <details className="min-w-0">
          <summary className="cursor-pointer text-sm text-muted-foreground">Technical details</summary>
          <div className="mt-3">
            <LogView logs={logs} />
          </div>
        </details>
      </div>
      <ManualPlanDialog open={manualOpen} onOpenChange={setManualOpen} versionId={job.versionId} />
    </div>
  );
}
