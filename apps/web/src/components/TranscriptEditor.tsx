import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { FileText, RotateCcw, Save } from 'lucide-react';
import type { TranscriptWord } from '@vf/contracts';
import { api } from '@/lib/api';
import { cn, formatDuration } from '@/lib/utils';
import { Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, EmptyState, ErrorBanner } from './ui';

/**
 * Word-level transcript correction. Word count and timings stay fixed so the edit plan
 * remains valid; corrected words flow into captions, SRT and future AI plans.
 */
export function TranscriptEditor({ projectId, versionId, canRerender }: { projectId: string; versionId: string | null; canRerender: boolean }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['transcript', projectId, versionId], queryFn: () => api.transcript(projectId, versionId ?? undefined), retry: false });
  const [edits, setEdits] = useState<Map<number, string>>(new Map());
  const [editing, setEditing] = useState<number | null>(null);
  const [busy, setBusy] = useState<false | 'save' | 'render'>(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => setEdits(new Map()), [q.data?.id]);

  const words = q.data?.data.words ?? [];
  const rtl = q.data?.data.language === 'he';
  const lowConfidence = useMemo(() => new Set(words.filter((w) => w.confidence !== null && w.confidence < 0.5).map((w) => w.i)), [words]);

  if (q.isLoading) return <p className="text-sm text-muted-foreground">Loading transcript…</p>;
  if (!q.data) {
    return (
      <EmptyState
        icon={<FileText />}
        title="No transcript"
        description="A transcript is created during the “Transcribe speech” stage. It is skipped when the video has no audio or transcription is turned off in the generation settings."
      />
    );
  }

  const textOf = (w: TranscriptWord) => edits.get(w.i) ?? w.text;
  const save = async (rerender: boolean) => {
    setBusy(rerender ? 'render' : 'save');
    setError(null);
    try {
      await api.updateTranscript(projectId, [...edits].map(([i, text]) => ({ i, text })), rerender);
      setEdits(new Map());
      await qc.invalidateQueries({ queryKey: ['transcript', projectId] });
      await qc.invalidateQueries({ queryKey: ['project', projectId] });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader className="flex-row flex-wrap items-start justify-between gap-3">
        <div>
          <CardTitle className="flex items-center gap-2">
            Transcript <Badge>{q.data.origin}</Badge> <Badge tone="info">{q.data.data.language === 'he' ? 'Hebrew' : 'English'}</Badge>
            {q.data.data.correctedFromScript ? <Badge tone="success">script-corrected</Badge> : null}
          </CardTitle>
          <CardDescription>
            Click a word to fix its spelling. {words.length} words · model {q.data.data.model} · underlined words have low recognition confidence.
          </CardDescription>
        </div>
        <div className="flex gap-2">
          {edits.size ? (
            <Button size="sm" variant="ghost" onClick={() => setEdits(new Map())}>
              <RotateCcw /> Discard ({edits.size})
            </Button>
          ) : null}
          <Button size="sm" variant="secondary" disabled={!edits.size} loading={busy === 'save'} onClick={() => save(false)}>
            <Save /> Save corrections
          </Button>
          {canRerender ? (
            <Button size="sm" disabled={!edits.size} loading={busy === 'render'} onClick={() => save(true)}>
              Save & re-render
            </Button>
          ) : null}
        </div>
      </CardHeader>
      <CardContent>
        {error ? <ErrorBanner title="Could not save the transcript" message={error} /> : null}
        {(q.data.data.corrections ?? []).filter((c) => c.status !== 'applied').length ? (
          <div className="mb-3 flex flex-col gap-2">
            {(q.data.data.corrections ?? []).filter((c) => c.status !== 'applied').map((c) => (
              <div key={c.id} className="flex flex-wrap items-center gap-2 rounded-md border border-border px-3 py-2 text-sm">
                <Badge tone={c.status === 'pending' ? 'warning' : 'neutral'}>{c.status}</Badge>
                <span dir="auto">{c.expected ?? '…'} → {c.replacement.join(' ') || '…'}</span>
                <span className="text-muted-foreground">{c.detail}</span>
                {c.status === 'pending' && c.displayWord !== null && c.replacement[0] ? (
                  <Button size="sm" variant="secondary" onClick={() => setEdits(new Map(edits).set(c.displayWord as number, c.replacement.join(' ')))}>
                    Apply
                  </Button>
                ) : null}
              </div>
            ))}
          </div>
        ) : null}
        <div className="flex max-h-[60vh] flex-col gap-3 overflow-y-auto pr-2">
          {q.data.data.segments.map((seg) => (
            <div key={seg.startWord} className="flex gap-3">
              <span className="w-12 shrink-0 pt-0.5 text-right font-mono text-[11px] text-muted-foreground">{formatDuration(seg.start)}</span>
              <p dir={rtl ? 'rtl' : 'ltr'} className="flex-1 leading-8">
                {words.slice(seg.startWord, seg.endWord + 1).map((w) =>
                  editing === w.i ? (
                    <input
                      key={w.i}
                      autoFocus
                      defaultValue={textOf(w)}
                      dir="auto"
                      className="mx-0.5 w-auto rounded border border-primary/60 bg-background px-1 text-sm outline-none"
                      size={Math.max(3, textOf(w).length + 1)}
                      onBlur={(e) => {
                        const v = e.target.value.trim();
                        const next = new Map(edits);
                        if (v === w.text) next.delete(w.i);
                        else next.set(w.i, v);
                        setEdits(next);
                        setEditing(null);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === 'Tab') (e.target as HTMLInputElement).blur();
                        if (e.key === 'Escape') setEditing(null);
                      }}
                    />
                  ) : (
                    <span
                      key={w.i}
                      onClick={() => setEditing(w.i)}
                      title={`${w.start.toFixed(2)}–${w.end.toFixed(2)}s${w.confidence !== null ? ` · confidence ${(w.confidence * 100).toFixed(0)}%` : ''}`}
                      className={cn(
                        'mx-[1px] cursor-text rounded px-0.5 text-sm hover:bg-muted',
                        edits.has(w.i) && 'bg-primary/15 text-primary',
                        lowConfidence.has(w.i) && !edits.has(w.i) && 'underline decoration-warning/70 decoration-dotted underline-offset-4',
                        !textOf(w) && 'text-muted-foreground line-through',
                      )}
                    >
                      {textOf(w) || w.text}
                    </span>
                  ),
                )}
              </p>
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}
