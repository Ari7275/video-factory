import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, Download, RefreshCw, XCircle } from 'lucide-react';
import type { AppSettings, HealthCheck } from '@vf/contracts';
import { api } from '@/lib/api';
import { PageHeader } from '@/components/AppLayout';
import { GenerationSettingsForm } from '@/components/GenerationSettingsForm';
import { Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, ErrorBanner, Field, Input, Progress, Segmented, Select, SwitchRow } from '@/components/ui';

function CheckRow({ c, extra }: { c: HealthCheck; extra?: React.ReactNode }) {
  const Icon = c.status === 'ok' ? CheckCircle2 : c.status === 'warning' ? AlertTriangle : XCircle;
  const color = c.status === 'ok' ? 'text-success' : c.status === 'warning' ? 'text-warning' : 'text-destructive';
  return (
    <div className="flex items-start gap-3 border-b border-border/60 py-3 last:border-0">
      <Icon className={`mt-0.5 size-4 shrink-0 ${color}`} />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium">{c.label}</p>
        <p className="break-all text-xs text-muted-foreground">{c.detail}</p>
        {c.hint ? <p className="mt-1 text-xs text-warning">{c.hint}</p> : null}
        {extra}
      </div>
    </div>
  );
}

export function SettingsPage() {
  const qc = useQueryClient();
  const health = useQuery({ queryKey: ['health'], queryFn: api.health });
  const settingsQ = useQuery({ queryKey: ['settings'], queryFn: api.settings });
  const download = useQuery({ queryKey: ['model-download'], queryFn: api.modelDownload, refetchInterval: (q) => (q.state.data?.status === 'downloading' ? 1000 : false) });
  const [draft, setDraft] = useState<AppSettings | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (settingsQ.data) setDraft(settingsQ.data);
  }, [settingsQ.data]);

  useEffect(() => {
    if (download.data?.status === 'done') void qc.invalidateQueries({ queryKey: ['health'] });
  }, [download.data?.status, qc]);

  const save = async () => {
    if (!draft) return;
    setSaving(true);
    setError(null);
    try {
      const next = await api.updateSettings(draft);
      qc.setQueryData(['settings'], next);
      await qc.invalidateQueries({ queryKey: ['health'] });
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const set = <K extends keyof AppSettings>(k: K, v: AppSettings[K]) => draft && setDraft({ ...draft, [k]: v });
  const dl = download.data;

  return (
    <div>
      <PageHeader
        title="Setup"
        description="Footage edits can use your signed-in AI account. Videos made from a document, a recording, or a script stay on this computer and do not."
        actions={
          <Button onClick={save} loading={saving} disabled={!draft}>
            {saved ? 'Saved' : 'Save settings'}
          </Button>
        }
      />
      <div className="grid gap-6 p-8 xl:grid-cols-2">
        <div className="flex flex-col gap-6">
          <Card>
            <CardHeader className="flex-row items-start justify-between">
              <div>
                <CardTitle className="flex items-center gap-2">
                  Dependency health {health.data ? <Badge tone={health.data.ok ? 'success' : 'danger'}>{health.data.ok ? 'ready' : 'action needed'}</Badge> : null}
                </CardTitle>
                <CardDescription>Same checks as `pnpm doctor`.</CardDescription>
              </div>
              <Button size="sm" variant="ghost" onClick={() => health.refetch()} loading={health.isFetching}>
                <RefreshCw /> Re-check
              </Button>
            </CardHeader>
            <CardContent className="pt-2">
              {health.data?.checks.map((c) => (
                <CheckRow
                  key={c.id}
                  c={c}
                  extra={
                    c.id === 'whisper-model' && c.status !== 'ok' ? (
                      <div className="mt-2">
                        {dl?.status === 'downloading' ? (
                          <div className="flex items-center gap-2">
                            <Progress value={dl.progress} className="flex-1" />
                            <span className="font-mono text-[11px]">{Math.round(dl.progress * 100)}%</span>
                          </div>
                        ) : (
                          <Button size="sm" variant="secondary" onClick={() => api.startModelDownload(draft?.whisperModel ?? 'large-v3-turbo').then(() => download.refetch())}>
                            <Download /> Download {draft?.whisperModel}
                          </Button>
                        )}
                        {dl?.status === 'failed' ? <p className="mt-1 text-xs text-destructive">{dl.error}</p> : null}
                      </div>
                    ) : null
                  }
                />
              )) ?? <p className="text-sm text-muted-foreground">Checking…</p>}
            </CardContent>
          </Card>

          {draft ? (
            <Card>
              <CardHeader>
                <CardTitle>AI provider</CardTitle>
                <CardDescription>Codex CLI uses your ChatGPT subscription via `codex login`. Authentication tokens are never read by Video Factory.</CardDescription>
              </CardHeader>
              <CardContent className="flex flex-col gap-4">
                <Field label="Provider">
                  <Segmented
                    value={draft.aiProvider}
                    onChange={(v) => set('aiProvider', v)}
                    options={[
                      { value: 'codex', label: 'Codex CLI (default)' },
                      { value: 'manual', label: 'Manual JSON import' },
                    ]}
                  />
                </Field>
                {health.data ? (
                  <div className="rounded-md border border-border bg-background/40 p-3 text-xs">
                    <p>
                      <span className="text-muted-foreground">Status:</span>{' '}
                      {health.data.provider.authenticated ? <span className="text-success">ready</span> : <span className="text-destructive">not ready</span>} · auth{' '}
                      {health.data.provider.authMode}
                      {health.data.provider.version ? ` · v${health.data.provider.version}` : ''}
                    </p>
                    <p className="mt-1 text-muted-foreground">{health.data.provider.detail}</p>
                  </div>
                ) : null}
                <div className="grid grid-cols-2 gap-4">
                  <Field label="Codex model override" hint="Empty = Codex default">
                    <Input value={draft.codexModel ?? ''} onChange={(e) => set('codexModel', e.target.value.trim() || null)} placeholder="default" />
                  </Field>
                  <Field label="Reasoning effort">
                    <Select
                      value={draft.codexReasoningEffort}
                      onValueChange={(v) => set('codexReasoningEffort', v)}
                      options={[
                        { value: 'low', label: 'Low (fastest)' },
                        { value: 'medium', label: 'Medium' },
                        { value: 'high', label: 'High (slowest)' },
                      ]}
                    />
                  </Field>
                  <Field label="Timeout (seconds)">
                    <Input type="number" min={30} max={1800} value={draft.codexTimeoutSec} onChange={(e) => set('codexTimeoutSec', Number(e.target.value))} />
                  </Field>
                  <Field label="Codex binary path" hint="Empty = auto-detect">
                    <Input value={draft.codexBinaryPath ?? ''} onChange={(e) => set('codexBinaryPath', e.target.value.trim() || null)} placeholder="auto" />
                  </Field>
                </div>
                <SwitchRow label="Load my ~/.codex/config.toml" description="Off = reproducible runs with --ignore-user-config (auth still works)" checked={draft.codexUseUserConfig} onCheckedChange={(v) => set('codexUseUserConfig', v)} />
                <SwitchRow label="Allow API-key authentication" description="Off refuses a session signed in with an API key. It does not stop a ChatGPT subscription from using included or purchased credits under your account settings. Video Factory never buys credits." checked={draft.allowApiKeyAuth} onCheckedChange={(v) => set('allowApiKeyAuth', v)} />
                <SwitchRow label="AI quality review" description="After the preview, ask Codex to review still frames. Off skips that call." checked={draft.qualityReview} onCheckedChange={(v) => set('qualityReview', v)} />
                <SwitchRow label="Automatic repair" description="Apply at most one corrected plan when the review finds a concrete problem." checked={draft.autoRepair} onCheckedChange={(v) => set('autoRepair', v)} />
                <SwitchRow label="Send source frames" description="Off: planning does not see the contact sheet, so it understands the picture less well." checked={draft.shareSourceFrames} onCheckedChange={(v) => set('shareSourceFrames', v)} />
                <SwitchRow label="Send preview frames" description="Off: the review does not see rendered frames and is not a visual review." checked={draft.sharePreviewFrames} onCheckedChange={(v) => set('sharePreviewFrames', v)} />
              </CardContent>
            </Card>
          ) : null}
        </div>

        {draft ? (
          <div className="flex flex-col gap-6">
            <Card>
              <CardHeader>
                <CardTitle>Processing</CardTitle>
              </CardHeader>
              <CardContent className="grid grid-cols-2 gap-4">
                <Field label="Whisper model" hint="large-v3-turbo is recommended for Hebrew">
                  <Select
                    value={draft.whisperModel}
                    onValueChange={(v) => set('whisperModel', v)}
                    options={[
                      { value: 'large-v3-turbo', label: 'large-v3-turbo (1.6 GB)' },
                      { value: 'large-v3', label: 'large-v3 (3.1 GB)' },
                      { value: 'medium', label: 'medium (1.5 GB)' },
                      { value: 'small', label: 'small (466 MB)' },
                      { value: 'base', label: 'base (142 MB)' },
                    ]}
                  />
                </Field>
                <Field label="Max upload size (MB)">
                  <Input type="number" min={10} max={10000} value={draft.maxUploadMb} onChange={(e) => set('maxUploadMb', Number(e.target.value))} />
                </Field>
                <Field label="Render concurrency" hint="Empty = automatic">
                  <Input type="number" min={1} max={16} value={draft.renderConcurrency ?? ''} onChange={(e) => set('renderConcurrency', e.target.value ? Number(e.target.value) : null)} />
                </Field>
                <Field label="whisper-cli path" hint="Empty = auto-detect">
                  <Input value={draft.whisperBinaryPath ?? ''} onChange={(e) => set('whisperBinaryPath', e.target.value.trim() || null)} placeholder="auto" />
                </Field>
                <Field label="ffmpeg path" hint="Empty = auto-detect">
                  <Input value={draft.ffmpegPath ?? ''} onChange={(e) => set('ffmpegPath', e.target.value.trim() || null)} placeholder="auto" />
                </Field>
                <Field label="ffprobe path" hint="Empty = auto-detect">
                  <Input value={draft.ffprobePath ?? ''} onChange={(e) => set('ffprobePath', e.target.value.trim() || null)} placeholder="auto" />
                </Field>
                <Field label="Max AI calls per job" hint="Planning, review, repair and retries share this">
                  <Input type="number" min={1} max={8} value={draft.maxAiInvocationsPerJob} onChange={(e) => set('maxAiInvocationsPerJob', Number(e.target.value))} />
                </Field>
                <Field label="Max repair passes" hint="Default 1. Never unbounded.">
                  <Input type="number" min={0} max={2} value={draft.maxRepairPasses} onChange={(e) => set('maxRepairPasses', Number(e.target.value))} />
                </Field>
                <Field label="Low-quota warning (%)" hint="Warns when remaining quota is below this">
                  <Input type="number" min={1} max={99} value={draft.lowQuotaWarningPercent} onChange={(e) => set('lowQuotaWarningPercent', Number(e.target.value))} />
                </Field>
                <Field label="Pause below remaining (%)" hint="Empty = do not pause">
                  <Input
                    type="number"
                    min={0}
                    max={100}
                    value={draft.pauseBelowPercent ?? ''}
                    onChange={(e) => set('pauseBelowPercent', e.target.value === '' ? null : Number(e.target.value))}
                  />
                </Field>
                <div className="col-span-2">
                  <SwitchRow
                    label="Resume interrupted jobs on startup"
                    description="Completed stages are reused from cache"
                    checked={draft.autoResumeInterruptedJobs}
                    onCheckedChange={(v) => set('autoResumeInterruptedJobs', v)}
                  />
                </div>
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>Default generation settings</CardTitle>
                <CardDescription>Applied to new projects.</CardDescription>
              </CardHeader>
              <CardContent>
                <GenerationSettingsForm value={draft.defaults} onChange={(d) => set('defaults', d)} showScript={false} />
              </CardContent>
            </Card>
            {error ? <ErrorBanner title="Settings were not saved" message={error} /> : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
