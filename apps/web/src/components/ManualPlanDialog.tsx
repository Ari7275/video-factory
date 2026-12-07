import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Check, Copy, Upload } from 'lucide-react';
import { api } from '@/lib/api';
import { Button, Dialog, ErrorBanner, Textarea } from './ui';

/**
 * Offline / fallback path: show the exact prompt and JSON schema so the user can generate the
 * plan in ChatGPT (or anywhere), then import it. Nothing is sent to any AI service from here.
 */
export function ManualPlanDialog({ open, onOpenChange, versionId }: { open: boolean; onOpenChange: (v: boolean) => void; versionId: string }) {
  const qc = useQueryClient();
  const [prompt, setPrompt] = useState<string | null>(null);
  const [schema, setSchema] = useState<string>('');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [json, setJson] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!open) return;
    setLoadError(null);
    api
      .manualPrompt(versionId)
      .then((r) => {
        setPrompt(r.prompt);
        setSchema(JSON.stringify(r.schema, null, 2));
      })
      .catch((e: Error) => setLoadError(e.message));
  }, [open, versionId]);

  const fullPrompt = prompt ? `${prompt}\n\n# JSON Schema of the required output\n${schema}` : '';

  const copy = async () => {
    await navigator.clipboard.writeText(fullPrompt);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.importPlan(versionId, json, { note: 'Imported plan' });
      await qc.invalidateQueries({ queryKey: ['project'] });
      onOpenChange(false);
      setJson('');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Import an editing plan manually"
      description="Copy the prompt into ChatGPT (or any assistant), then paste the JSON it returns. The plan is validated before use."
      className="w-[min(900px,94vw)]"
    >
      <div className="grid gap-4 md:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-muted-foreground">Prompt + schema</span>
            <Button size="sm" variant="secondary" onClick={copy} disabled={!prompt}>
              {copied ? <Check /> : <Copy />} {copied ? 'Copied' : 'Copy'}
            </Button>
          </div>
          {loadError ? (
            <p className="rounded-md border border-border p-3 text-xs text-muted-foreground">{loadError}</p>
          ) : (
            <pre className="h-80 overflow-auto rounded-md border border-border bg-black/40 p-3 text-[11px] leading-relaxed whitespace-pre-wrap" dir="auto">
              {fullPrompt || 'Loading…'}
            </pre>
          )}
        </div>
        <div className="flex min-w-0 flex-col gap-2">
          <span className="text-xs font-medium text-muted-foreground">Plan JSON</span>
          <Textarea className="h-80 font-mono text-[11px]" value={json} onChange={(e) => setJson(e.target.value)} placeholder='{"title": "...", "segments": [...], ...}' dir="ltr" />
        </div>
      </div>
      {error ? (
        <div className="mt-4">
          <ErrorBanner title="The plan was rejected" message={error} />
        </div>
      ) : null}
      <div className="mt-4 flex justify-end">
        <Button onClick={submit} loading={busy} disabled={!json.trim()}>
          <Upload /> Validate & continue
        </Button>
      </div>
    </Dialog>
  );
}
