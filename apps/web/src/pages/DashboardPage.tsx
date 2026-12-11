import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { Film, Loader2, Plus } from 'lucide-react';
import type { ProjectSummaryDto } from '@vf/contracts';
import { STAGES } from '@vf/contracts';
import { stageWords } from '@/lib/words';
import { api } from '@/lib/api';
import { formatDuration, relativeTime } from '@/lib/utils';
import { PageHeader } from '@/components/AppLayout';
import { StatusBadge } from '@/components/StatusBadge';
import { Button, EmptyState, Progress } from '@/components/ui';

function ProjectCard({ p }: { p: ProjectSummaryDto }) {
  const running = p.latestJob && (p.latestJob.status === 'running' || p.latestJob.status === 'queued');
  const stageLabel = p.latestJob?.currentStage ? STAGES.find((s) => s.name === p.latestJob!.currentStage)?.label : null;
  return (
    <Link
      to={`/projects/${p.id}`}
      className="group overflow-hidden rounded-lg border border-border bg-panel transition hover:border-primary/40"
    >
      <div className="relative aspect-[4/5] overflow-hidden bg-gradient-to-b from-muted to-background">
        {p.thumbnailUrl ? (
          <img src={p.thumbnailUrl} alt="" className="h-full w-full object-cover transition duration-500 group-hover:scale-[1.03]" />
        ) : (
          <div className="flex h-full items-center justify-center text-muted-foreground">
            <Film className="size-8" />
          </div>
        )}
        <div className="absolute right-2 top-2 rounded bg-black/70 px-1.5 py-0.5 text-[11px] text-white/90">{formatDuration(p.durationSec)}</div>
        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 to-transparent p-3 pt-8">
          <div className="flex items-center justify-between">
            <StatusBadge status={p.status} />
          </div>
          {running ? (
            <div className="mt-2">
              <Progress value={p.latestJob!.progress} className="h-1 bg-white/15" />
              <p className="mt-1 flex items-center gap-1 text-[11px] text-white/80">
                <Loader2 className="size-3 animate-spin" /> {p.latestJob?.currentStage ? stageWords(p.latestJob.currentStage, stageLabel ?? 'Working') : 'Waiting'}
              </p>
            </div>
          ) : null}
        </div>
      </div>
      <div className="px-3 py-2.5">
        <p className="truncate text-sm font-medium" dir="auto">
          {p.name}
        </p>
        <p className="mt-0.5 text-[11px] text-muted-foreground">
          {p.versionCount} version{p.versionCount === 1 ? '' : 's'} · {relativeTime(p.updatedAt)}
        </p>
      </div>
    </Link>
  );
}

export function DashboardPage() {
  const q = useQuery({ queryKey: ['projects'], queryFn: api.projects, refetchInterval: 4000 });
  return (
    <div>
      <PageHeader
        title="Videos"
        description="Start from footage, a recording, a document, or words you write."
        actions={
          <Button asChild>
            <Link to="/new">
              <Plus /> New video
            </Link>
          </Button>
        }
      />
      <div className="p-8">
        {q.isLoading ? (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" /> Loading projects…
          </div>
        ) : q.error ? (
          <p className="text-sm text-destructive">Could not reach the local API: {(q.error as Error).message}. Is `pnpm dev` running?</p>
        ) : !q.data?.length ? (
          <EmptyState
            icon={<Film />}
            title="No videos yet"
            description="Make one from footage you filmed, a voice recording, a document, or a script. Nothing is invented beyond what you provide."
            action={
              <Button asChild>
                <Link to="/new">
                  <Plus /> New video
                </Link>
              </Button>
            }
          />
        ) : (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-5">
            {q.data.map((p) => (
              <ProjectCard key={p.id} p={p} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
