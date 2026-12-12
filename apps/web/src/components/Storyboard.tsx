import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { StudioPlan, VersionDto } from '@vf/contracts';
import { api } from '@/lib/api';
import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle, ErrorBanner, Textarea } from './ui';

export function Storyboard({
  version,
  plan,
  onUpdated,
}: {
  version: VersionDto;
  plan: StudioPlan;
  onUpdated: () => void;
}) {
  const qc = useQueryClient();
  const [draft, setDraft] = useState(plan);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dirty = JSON.stringify(draft.scenes) !== JSON.stringify(plan.scenes);

  // Both paths make a new version from the storyboard and never call a model.
  const save = async (withEdits: boolean) => {
    setBusy(true);
    setError(null);
    try {
      await api.rerenderStudio(version.id, 'deterministic', withEdits ? draft : undefined);
      await qc.invalidateQueries({ queryKey: ['project', version.projectId] });
      onUpdated();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader className="flex-row items-start justify-between gap-3">
        <div>
          <CardTitle>Scenes</CardTitle>
          <CardDescription>
            {plan.graphics.length
              ? 'These scenes are illustrated. Changing the words renders a new version on this computer and does not call a model. The pictures stay with the scenes.'
              : 'These are your words, shown as text cards. Offline planning does not draw original illustrations. Changing the words renders a new version here, without an AI account.'}
          </CardDescription>
        </div>
        {dirty ? (
          <Button size="sm" loading={busy} onClick={() => save(true)}>
            Update the video
          </Button>
        ) : version.status === 'succeeded' ? (
          <Button size="sm" variant="outline" loading={busy} onClick={() => save(false)} title="Renders this storyboard again as a new version. Layout is checked on this computer. No AI model is called.">
            Re-render without AI
          </Button>
        ) : null}
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {plan.interpretation ? <p dir="auto" className="text-sm text-muted-foreground">{plan.interpretation}</p> : null}
        {error ? <ErrorBanner title="Could not update" message={error} /> : null}
        {draft.scenes.map((scene, index) => (
          <div key={scene.id} className="rounded-md border border-border px-3 py-3">
            <p className="text-xs text-muted-foreground">Scene {index + 1}</p>
            <input
              dir="auto"
              value={scene.title}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  scenes: draft.scenes.map((item) => (item.id === scene.id ? { ...item, title: e.target.value } : item)),
                })
              }
              className="mt-1 w-full bg-transparent text-sm font-medium outline-none"
            />
            <Textarea
              rows={3}
              dir="auto"
              className="mt-2"
              value={scene.spokenText}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  scenes: draft.scenes.map((item) => (item.id === scene.id ? { ...item, spokenText: e.target.value } : item)),
                })
              }
            />
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
