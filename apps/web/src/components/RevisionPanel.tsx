import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { MessageSquareText, Sparkles } from 'lucide-react';
import type { VersionDto } from '@vf/contracts';
import { api } from '@/lib/api';
import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle, EmptyState, ErrorBanner, Textarea } from './ui';

const SUGGESTIONS = [
  'Make the hook punchier and shorten the intro.',
  'Add a bullet list summarizing the main tips.',
  'Fewer overlays, keep it cleaner.',
  'Cut it down to under 30 seconds.',
  'תוסיף קריאה לפעולה בסוף ותדגיש את המספרים',
];

export function RevisionPanel({ projectId, base, onStarted }: { projectId: string; base: VersionDto | null; onStarted: () => void }) {
  const qc = useQueryClient();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!base?.planId) {
    return <EmptyState icon={<MessageSquareText />} title="Nothing to revise yet" description="Revisions build on a completed version. Generate your first edit to unlock this." />;
  }
  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.revise(projectId, text.trim(), base.id);
      setText('');
      await qc.invalidateQueries({ queryKey: ['project', projectId] });
      onStarted();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card className="max-w-3xl">
      <CardHeader>
        <CardTitle>Revise with natural language</CardTitle>
        <CardDescription>
          Builds a new version from v{base.number} ({base.label}). The previous version is kept intact; transcription and normalization are reused from cache.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <Textarea rows={5} value={text} onChange={(e) => setText(e.target.value)} placeholder="e.g. Remove the part about sleep and make the captions highlight more keywords…" />
        <div className="flex flex-wrap gap-1.5">
          {SUGGESTIONS.map((s) => (
            <button
              key={s}
              dir="auto"
              onClick={() => setText(s)}
              className="cursor-pointer rounded-full border border-border bg-background/50 px-2.5 py-1 text-[11px] text-muted-foreground hover:border-primary/40 hover:text-foreground"
            >
              {s}
            </button>
          ))}
        </div>
        {error ? <ErrorBanner title="Could not start the revision" message={error} /> : null}
        <div className="flex justify-end">
          <Button onClick={submit} loading={busy} disabled={text.trim().length < 3}>
            <Sparkles /> Create revision
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
