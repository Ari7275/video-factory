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

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.saveStudioPlan(version.id, draft);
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
          <CardDescription>These are the words on screen. Change them and the next version is rendered here, without an AI account. The version you have now stays in the list.</CardDescription>
        </div>
        {dirty ? (
          <Button size="sm" loading={busy} onClick={save}>
            Update the video
          </Button>
        ) : null}
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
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
