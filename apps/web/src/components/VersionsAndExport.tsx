import { Download, FileJson, FileText, Film, GitBranch, Image, PackageOpen, ShieldCheck } from 'lucide-react';
import type { ArtifactDto, VersionDto } from '@vf/contracts';
import { cn, formatBytes, formatDuration, relativeTime } from '@/lib/utils';
import { StatusBadge } from './StatusBadge';
import { Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, EmptyState } from './ui';

export function VersionHistory({ versions, selectedId, currentId, onSelect }: { versions: VersionDto[]; selectedId: string | null; currentId: string | null; onSelect: (id: string) => void }) {
  if (!versions.length) return <EmptyState icon={<GitBranch />} title="No versions yet" description="Every generation, revision and manual edit creates a new immutable version." />;
  const byId = new Map(versions.map((v) => [v.id, v]));
  return (
    <div className="flex max-w-4xl flex-col gap-2">
      {versions.map((v) => {
        const parent = v.parentVersionId ? byId.get(v.parentVersionId) : null;
        const thumb = v.artifacts.find((a) => a.name === 'thumbnail.png');
        return (
          <button
            key={v.id}
            onClick={() => onSelect(v.id)}
            className={cn(
              'flex cursor-pointer items-center gap-4 rounded-lg border bg-panel p-3 text-left transition hover:border-primary/40',
              selectedId === v.id ? 'border-primary/60 ring-1 ring-primary/30' : 'border-border',
            )}
          >
            <div className="h-16 w-12 shrink-0 overflow-hidden rounded bg-muted">{thumb ? <img src={thumb.url} alt="" className="h-full w-full object-cover" /> : null}</div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span className="font-mono text-xs text-muted-foreground">v{v.number}</span>
                <span className="truncate text-sm font-medium" dir="auto">
                  {v.label}
                </span>
                {v.id === currentId ? <Badge tone="primary">current</Badge> : null}
              </div>
              <p className="mt-0.5 truncate text-xs text-muted-foreground" dir="auto">
                {v.revisionInstructions ? `“${v.revisionInstructions}”` : parent ? `Based on v${parent.number}` : 'Initial generation'}
              </p>
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                {v.settings.aspectRatio} · {v.settings.style} · {formatDuration(v.durationSec)} · {relativeTime(v.createdAt)}
              </p>
            </div>
            <StatusBadge status={v.status} />
          </button>
        );
      })}
    </div>
  );
}

const ARTIFACT_META: Record<string, { icon: React.ReactNode; label: string; description: string }> = {
  'final.mp4': { icon: <Film />, label: 'Final video', description: 'H.264 · AAC · yuv420p · fast-start' },
  'preview.mp4': { icon: <Film />, label: 'Preview video', description: '720p quick preview' },
  'captions.srt': { icon: <FileText />, label: 'Captions', description: 'SubRip subtitles for upload' },
  'transcript.json': { icon: <FileJson />, label: 'Transcript', description: 'Word-level timestamps' },
  'edit-plan.json': { icon: <FileJson />, label: 'Edit plan', description: 'Validated editing decisions' },
  'validation-report.json': { icon: <ShieldCheck />, label: 'Validation report', description: 'Render quality checks' },
  'thumbnail.png': { icon: <Image />, label: 'Thumbnail', description: 'Cover frame' },
  'timeline.json': { icon: <FileJson />, label: 'Timeline', description: 'Composition props' },
};

export function ExportPanel({ version }: { version: VersionDto | null }) {
  if (!version || !version.artifacts.length) {
    return <EmptyState icon={<PackageOpen />} title="Nothing to export yet" description="Artifacts appear here after the final render completes." />;
  }
  const final = version.artifacts.find((a) => a.name === 'final.mp4');
  const others = version.artifacts.filter((a) => a.name !== 'final.mp4');
  const download = (a: ArtifactDto) => `${a.url}?download=1`;
  return (
    <div className="flex max-w-4xl flex-col gap-5">
      {final ? (
        <Card className="overflow-hidden">
          <div className="flex flex-wrap items-center gap-5 bg-gradient-to-r from-primary/10 to-transparent p-5">
            <div className="rounded-lg bg-primary/15 p-3 text-primary">
              <Film className="size-6" />
            </div>
            <div className="flex-1">
              <p className="text-base font-semibold">final.mp4</p>
              <p className="text-xs text-muted-foreground">
                v{version.number} · {version.settings.finalResolution} · {version.settings.aspectRatio} · {formatDuration(version.durationSec)} · {formatBytes(final.sizeBytes)}
              </p>
            </div>
            <Button size="lg" asChild>
              <a href={download(final)}>
                <Download /> Download final video
              </a>
            </Button>
          </div>
        </Card>
      ) : null}
      <Card>
        <CardHeader>
          <CardTitle>All artifacts</CardTitle>
          <CardDescription>Stored locally in your workspace folder.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-2 sm:grid-cols-2">
          {others.map((a) => {
            const meta = ARTIFACT_META[a.name];
            return (
              <div key={a.name} className="flex items-center gap-3 rounded-md border border-border bg-background/40 p-3">
                <div className="text-muted-foreground [&_svg]:size-4">{meta?.icon}</div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{a.name}</p>
                  <p className="text-[11px] text-muted-foreground">
                    {meta?.description} · {formatBytes(a.sizeBytes)}
                  </p>
                </div>
                <Button size="icon-sm" variant="ghost" asChild>
                  <a href={download(a)} aria-label={`Download ${a.name}`}>
                    <Download />
                  </a>
                </Button>
              </div>
            );
          })}
        </CardContent>
      </Card>
    </div>
  );
}
