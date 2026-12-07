import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { Film, Loader2, Plus } from 'lucide-react';
import type { ProjectSummaryDto } from '@vf/contracts';
import { STAGES } from '@vf/contracts';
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
      className="group overflow-hidden rounded-lg border border-border bg-panel transition hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-xl hover:shadow-black/30"
    >
      <div className="relative aspect-[4/5] overflow-hidden bg-gradient-to-b from-muted to-background">
        {p.thumbnailUrl ? (
          <img src={p.thumbnailUrl} alt="" className="h-full w-full object-cover transition duration-500 group-hover:scale-[1.03]" />
        ) : (
          <div className="flex h-full items-center justify-center text-muted-foreground">
            <Film className="size-8" />
          </div>
        )}
        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 to-transparent p-3 pt-10">
          <div className="flex items-center justify-between">
            <StatusBadge status={p.status} />
            <span className="rounded bg-black/50 px-1.5 py-0.5 font-mono text-[11px] text-white/90">{formatDuration(p.durationSec)}</span>
          </div>
          {running ? (
            <div className="mt-2">
              <Progress value={p.latestJob!.progress} className="h-1 bg-white/15" />
              <p className="mt-1 flex items-center gap-1 text-[11px] text-white/80">
                <Loader2 className="size-3 animate-spin" /> {stageLabel ?? 'Queued'}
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
        title="Projects"
        description="Upload any video, describe the edit in your own words, and get a finished MP4."
        actions={
          <Button asChild>
            <Link to="/new">
              <Plus /> New project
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
            title="No projects yet"
            description="Create your first project by uploading a video (MP4, MOV, WebM). Any content works, with or without speech."
            action={
              <Button asChild>
                <Link to="/new">
                  <Plus /> New project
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
