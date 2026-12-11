import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { AccountQuotaDto, QuotaWindowDto, UsageBucket } from '@vf/contracts';
import { api } from '@/lib/api';
import { PageHeader } from '@/components/AppLayout';
import { Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, ErrorBanner, Progress } from '@/components/ui';

function countdown(resetsAt: number | null): string {
  if (resetsAt == null) return 'Reset time unavailable';
  const ms = resetsAt * 1000 - Date.now();
  if (ms <= 0) return 'Reset time has passed';
  const hours = Math.floor(ms / 3_600_000);
  const mins = Math.floor((ms % 3_600_000) / 60_000);
  return hours > 48 ? `Resets in ${Math.round(hours / 24)} days` : `Resets in ${hours}h ${mins}m`;
}

function WindowBar({ title, window }: { title: string; window: QuotaWindowDto | null }) {
  if (!window) return <p className="text-sm text-muted-foreground">{title}: not reported</p>;
  const remaining = window.remainingPercent;
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-baseline justify-between text-sm">
        <span>{title}</span>
        <span className="font-mono text-xs text-muted-foreground">
          {window.usedPercent}% used{remaining != null ? ` · ${remaining}% remaining` : ''}
        </span>
      </div>
      <Progress value={Math.min(1, window.usedPercent / 100)} />
      <p className="text-xs text-muted-foreground">
        {window.windowDurationMins != null ? `${window.windowDurationMins} minute window` : 'Window length unavailable'} · {countdown(window.resetsAt)}
      </p>
    </div>
  );
}

function Bars({ buckets, empty }: { buckets: UsageBucket[]; empty: string }) {
  if (!buckets.length) return <p className="text-sm text-muted-foreground">{empty}</p>;
  const max = Math.max(...buckets.map((b) => b.invocations), 1);
  return (
    <div className="flex flex-col gap-2">
      {buckets.slice(0, 8).map((b) => (
        <div key={b.key} className="grid grid-cols-[8rem_1fr_auto] items-center gap-2 text-xs">
          <span className="truncate">{b.label}</span>
          <div className="h-2 overflow-hidden rounded-full bg-muted">
            <div className="h-full bg-primary" style={{ width: `${(b.invocations / max) * 100}%` }} />
          </div>
          <span className="font-mono text-muted-foreground">{b.invocations}</span>
        </div>
      ))}
    </div>
  );
}

function tokens(n: number | null): string {
  return n == null ? 'not reported' : n.toLocaleString();
}

export function UsagePage() {
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const account = useQuery({ queryKey: ['usage-account'], queryFn: api.accountUsage, refetchInterval: 60_000 });
  const summary = useQuery({ queryKey: ['usage', from, to], queryFn: () => api.usage(from || undefined, to || undefined) });
  const quota: AccountQuotaDto | undefined = account.data;

  return (
    <div>
      <PageHeader
        title="Usage"
        description="Videos made from a document, a recording, or a script do not appear here, because they do not call a model. These numbers are only the AI calls this app made. They are not your subscription balance, and they are not a count of videos left."
        actions={
          <Button size="sm" variant="secondary" onClick={() => { void account.refetch(); void summary.refetch(); }} loading={account.isFetching || summary.isFetching}>
            Refresh
          </Button>
        }
      />
      <div className="grid gap-6 p-8 xl:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              Codex account
              {quota ? <Badge tone={quota.available ? 'success' : 'warning'}>{quota.available ? quota.planType ?? 'signed in' : 'unavailable'}</Badge> : null}
            </CardTitle>
            <CardDescription>Read with account/rateLimits/read. This does not start a generation.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            {account.isLoading ? <p className="text-sm text-muted-foreground">Loading account limits…</p> : null}
            {account.error ? <ErrorBanner title="Account limits were not loaded" message={(account.error as Error).message} /> : null}
            {quota && !quota.available ? (
              <div className="flex flex-col gap-2 text-sm">
                <p>{quota.detail}</p>
                <a className="text-primary underline" href={quota.dashboardUrl} target="_blank" rel="noreferrer">
                  Open the Codex usage dashboard
                </a>
              </div>
            ) : null}
            {quota?.available ? (
              <>
                <p className="text-xs text-muted-foreground">
                  Auth {quota.authMode}
                  {quota.authenticated ? '' : ' (not authenticated)'} · model {quota.model || 'Codex default'} · effort {quota.reasoningEffort}
                  {quota.retrievedAt ? ` · refreshed ${new Date(quota.retrievedAt).toLocaleTimeString()}` : ''}
                </p>
                {quota.warning ? <p className="text-sm text-warning">{quota.warning}</p> : null}
                <WindowBar title="Primary window" window={quota.primary} />
                <WindowBar title="Secondary window" window={quota.secondary} />
                <p className="text-xs text-muted-foreground">
                  Credits:{' '}
                  {quota.credits
                    ? quota.credits.unlimited
                      ? 'unlimited'
                      : quota.credits.hasCredits
                        ? `balance ${quota.credits.balance ?? 'reported without a number'}`
                        : quota.credits.balance != null
                          ? `no credits (balance ${quota.credits.balance})`
                          : 'no credits reported'
                    : 'not reported'}
                  {quota.ordinaryUsageAllowed == null ? '' : quota.ordinaryUsageAllowed ? ' · ordinary usage allowed' : ' · ordinary usage not allowed'}
                </p>
                <a className="text-xs text-primary underline" href={quota.dashboardUrl} target="_blank" rel="noreferrer">
                  Open the Codex usage dashboard
                </a>
              </>
            ) : null}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>This app</CardTitle>
            <CardDescription>Cached stages, manual edits and re-exports are absent here because they do not call the AI.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <div className="flex gap-3 text-sm">
              <label className="flex flex-col gap-1">
                From
                <input className="rounded-md border border-border bg-background px-2 py-1" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
              </label>
              <label className="flex flex-col gap-1">
                To
                <input className="rounded-md border border-border bg-background px-2 py-1" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
              </label>
            </div>
            {summary.isLoading ? <p className="text-sm text-muted-foreground">Loading invocations…</p> : null}
            {summary.error ? <ErrorBanner title="Usage was not loaded" message={(summary.error as Error).message} /> : null}
            {summary.data && summary.data.invocations === 0 ? <p className="text-sm text-muted-foreground">No AI calls in this range.</p> : null}
            {summary.data && summary.data.invocations > 0 ? (
              <>
                <div className="grid grid-cols-2 gap-3 text-sm">
                  <p>{summary.data.invocations} invocations</p>
                  <p>{summary.data.succeeded} succeeded</p>
                  <p>{summary.data.failed} failed</p>
                  <p>{summary.data.timedOut} timed out · {summary.data.cancelled} cancelled</p>
                </div>
                <p className="text-xs text-muted-foreground">
                  Input tokens {tokens(summary.data.inputTokens)} · cached {tokens(summary.data.cachedInputTokens)} · output {tokens(summary.data.outputTokens)}
                  {summary.data.invocationsMissingTokens ? ` · ${summary.data.invocationsMissingTokens} invocations reported no tokens` : ''}
                </p>
                <div>
                  <p className="mb-2 text-xs uppercase tracking-wide text-muted-foreground">By stage</p>
                  <Bars buckets={summary.data.byStage} empty="No stages" />
                </div>
                <div>
                  <p className="mb-2 text-xs uppercase tracking-wide text-muted-foreground">By project</p>
                  <Bars buckets={summary.data.byProject} empty="No projects" />
                </div>
              </>
            ) : null}
          </CardContent>
        </Card>

        <Card className="xl:col-span-2">
          <CardHeader>
            <CardTitle>Recent invocations</CardTitle>
          </CardHeader>
          <CardContent>
            {summary.data && summary.data.recent.length === 0 ? <p className="text-sm text-muted-foreground">Nothing recorded yet.</p> : null}
            <div className="flex flex-col">
              {summary.data?.recent.map((row) => (
                <div key={row.id} className="grid grid-cols-[7rem_6rem_1fr_auto] gap-3 border-b border-border/60 py-2 text-xs">
                  <span>{new Date(row.startedAt).toLocaleString()}</span>
                  <span>{row.stage}</span>
                  <span className="truncate text-muted-foreground">
                    {row.status}
                    {row.errorCategory ? ` · ${row.errorCategory}` : ''} · attempt {row.attempt}
                    {row.model ? ` · ${row.model}` : ''}
                  </span>
                  <span className="font-mono">
                    {row.inputTokens == null ? 'tokens n/a' : `${row.inputTokens} in / ${row.outputTokens ?? 'n/a'} out`}
                  </span>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
