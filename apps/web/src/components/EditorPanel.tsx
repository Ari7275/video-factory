import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Player, type PlayerRef } from '@remotion/player';
import { Clapperboard, Eye, Film, Layers, Pencil, Save, Trash2, Undo2 } from 'lucide-react';
import { VideoFactoryComposition } from '@vf/motion-library';
import { graphicLabel, OPERATION_META, type AiEditPlan, type Timeline, type TimelineGraphic, type VersionDto } from '@vf/contracts';
import { api } from '@/lib/api';
import { Storyboard } from './Storyboard';
import { cn, formatDuration } from '@/lib/utils';
import { Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, EmptyState, ErrorBanner, Input, Segmented } from './ui';

const OVERLAY_COLORS: Record<string, string> = {
  hookTitle: 'bg-amber-400/80',
  keyPoint: 'bg-sky-400/80',
  bulletList: 'bg-violet-400/80',
  stat: 'bg-emerald-400/80',
  quote: 'bg-pink-400/80',
  chapter: 'bg-orange-400/80',
  lowerThird: 'bg-cyan-400/80',
  keyword: 'bg-yellow-300/80',
  callToAction: 'bg-rose-400/80',
  illustration: 'bg-lime-400/80',
};

function AppliedOperations({ ops }: { ops: AiEditPlan['operations'] }) {
  const ids = Object.keys(ops) as (keyof typeof ops)[];
  return (
    <div className="flex flex-wrap gap-1">
      {ids.map((id) => (
        <Badge key={id} tone={ops[id] ? 'success' : 'neutral'} className={ops[id] ? '' : 'opacity-50 line-through'}>
          {OPERATION_META[id].label}
        </Badge>
      ))}
    </div>
  );
}

function overlayIndex(id: string): number {
  return Number(id.split('-').pop()) - 1;
}

function TimelineTracks({ timeline, frame, onSeek }: { timeline: Timeline; frame: number; onSeek: (f: number) => void }) {
  const total = timeline.durationInFrames;
  const pct = (f: number) => `${(f / total) * 100}%`;
  const ref = useRef<HTMLDivElement>(null);
  const seekFromEvent = (e: React.MouseEvent) => {
    const rect = ref.current!.getBoundingClientRect();
    onSeek(Math.round(((e.clientX - rect.left) / rect.width) * total));
  };
  const secondsMarks = Math.ceil(total / timeline.fps);
  const step = secondsMarks > 90 ? 10 : secondsMarks > 30 ? 5 : 2;
  const Track = ({ label, children }: { label: string; children: React.ReactNode }) => (
    <div className="flex items-center gap-3">
      <span className="w-20 shrink-0 text-right text-[10px] uppercase tracking-wider text-muted-foreground">{label}</span>
      <div className="relative h-7 flex-1 rounded bg-muted/40">{children}</div>
    </div>
  );
  return (
    <div className="flex flex-col gap-1.5 select-none">
      <div className="flex items-center gap-3">
        <span className="w-20 shrink-0" />
        <div className="relative h-4 flex-1 text-[9px] text-muted-foreground">
          {Array.from({ length: Math.floor(secondsMarks / step) + 1 }, (_, k) => (
            <span key={k} className="absolute -translate-x-1/2 font-mono" style={{ left: pct(k * step * timeline.fps) }}>
              {formatDuration(k * step)}
            </span>
          ))}
        </div>
      </div>
      <div ref={ref} onMouseDown={seekFromEvent} className="relative flex cursor-pointer flex-col gap-1.5">
        <Track label="Video">
          {timeline.cuts.map((c, k) => {
            const from = Math.round(c.outStart * timeline.fps);
            const len = Math.round((c.srcEnd - c.srcStart) * timeline.fps);
            return (
              <div
                key={k}
                title={`Source ${c.srcStart.toFixed(2)}–${c.srcEnd.toFixed(2)}s`}
                className={cn('absolute inset-y-0.5 rounded-sm border-r border-background', k % 2 ? 'bg-slate-500/50' : 'bg-slate-400/50')}
                style={{ left: pct(from), width: pct(len) }}
              />
            );
          })}
        </Track>
        <Track label="Graphics">
          {(timeline.graphics ?? []).map((g) => (
            <div
              key={g.id}
              title={`${graphicLabel(g)} · ${g.background}`}
              onMouseDown={(e) => {
                e.stopPropagation();
                onSeek(g.fromFrame);
              }}
              className={cn(
                'absolute inset-y-0.5 cursor-pointer overflow-hidden rounded-sm px-1 text-[10px] leading-6 font-medium text-black',
                g.enabled === false ? 'bg-slate-500/40 line-through' : g.background === 'transparent' ? 'bg-lime-300/80' : 'bg-indigo-300/90',
              )}
              style={{ left: pct(g.fromFrame), width: pct(g.durationInFrames) }}
              dir="auto"
            >
              {graphicLabel(g)}
            </div>
          ))}
        </Track>
        <Track label="Motion">
          {timeline.overlays.map((o) => (
            <div
              key={o.id}
              title={`${o.type}: ${o.headline}`}
              className={cn('absolute inset-y-0.5 overflow-hidden rounded-sm px-1 text-[10px] leading-6 font-medium text-black', OVERLAY_COLORS[o.type] ?? 'bg-primary/80')}
              style={{ left: pct(o.fromFrame), width: pct(o.durationInFrames) }}
              dir="auto"
            >
              {o.headline}
            </div>
          ))}
        </Track>
        <Track label="Zoom">
          {timeline.zooms.map((z, k) => (
            <div key={k} className="absolute inset-y-1.5 rounded-full bg-accent/60" style={{ left: pct(z.fromFrame), width: pct(z.durationInFrames) }} title={`${z.kind} ×${z.scale.toFixed(2)}`} />
          ))}
        </Track>
        <Track label="Captions">
          {timeline.captions.pages.map((p, k) => (
            <div key={k} className="absolute inset-y-2 rounded-sm bg-foreground/25" style={{ left: pct(p.fromFrame), width: `calc(${pct(p.toFrame - p.fromFrame)} - 1px)` }} />
          ))}
        </Track>
        <Track label="Effects">
          {timeline.transition && timeline.transition.style !== 'none'
            ? timeline.cuts.slice(1).map((c, k) => (
                <div
                  key={`t${k}`}
                  title={`${timeline.transition.style} transition`}
                  className="absolute inset-y-1 w-1 -translate-x-1/2 rounded-sm bg-primary/70"
                  style={{ left: pct(Math.round(c.outStart * timeline.fps)) }}
                />
              ))
            : null}
          {(timeline.soundEffects ?? []).map((s, k) => (
            <div
              key={`s${k}`}
              title={`${s.kind} sound effect`}
              className="absolute top-1/2 size-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-amber-300"
              style={{ left: pct(s.frame) }}
            />
          ))}
        </Track>
        <div className="pointer-events-none absolute inset-y-0 left-[5.75rem] right-0">
          <div className="absolute inset-y-0 w-px bg-primary shadow-[0_0_8px_var(--color-primary)]" style={{ left: pct(frame) }} />
        </div>
      </div>
    </div>
  );
}

function SceneList({ timeline, plan, draft, setDraft, onSeek }: {
  timeline: Timeline;
  plan: AiEditPlan | null;
  draft: AiEditPlan | null;
  setDraft: (p: AiEditPlan) => void;
  onSeek: (f: number) => void;
}) {
  const [editing, setEditing] = useState<number | null>(null);
  if (!timeline.overlays.length) return <p className="text-xs text-muted-foreground">No motion scenes in this version.</p>;
  return (
    <div className="flex flex-col gap-1.5">
      {timeline.overlays.map((o) => {
        const idx = overlayIndex(o.id);
        const current = draft?.overlays[idx];
        const removed = draft && !current;
        const changed = plan && current && (current.headline !== plan.overlays[idx]?.headline || current.subtext !== plan.overlays[idx]?.subtext);
        return (
          <div key={o.id} className={cn('rounded-md border border-border bg-background/40 p-2.5', removed && 'opacity-40')}>
            <div className="flex items-center gap-2">
              <span className={cn('size-2 rounded-full', OVERLAY_COLORS[o.type])} />
              <button className="cursor-pointer font-mono text-[11px] text-muted-foreground hover:text-foreground" onClick={() => onSeek(o.fromFrame + 5)}>
                {formatDuration(o.fromFrame / timeline.fps)}
              </button>
              <Badge>{o.type}</Badge>
              {changed ? <Badge tone="warning">edited</Badge> : null}
              <div className="ml-auto flex gap-1">
                {draft && current ? (
                  <>
                    <Button size="icon-sm" variant="ghost" onClick={() => setEditing(editing === idx ? null : idx)} aria-label="Edit">
                      <Pencil />
                    </Button>
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      aria-label="Remove"
                      onClick={() => setDraft({ ...draft, overlays: draft.overlays.map((x, k) => (k === idx ? (null as never) : x)) })}
                    >
                      <Trash2 />
                    </Button>
                  </>
                ) : null}
              </div>
            </div>
            {editing === idx && current && draft ? (
              <div className="mt-2 flex flex-col gap-1.5">
                <Input
                  value={current.headline}
                  dir="auto"
                  onChange={(e) => setDraft({ ...draft, overlays: draft.overlays.map((x, k) => (k === idx ? { ...x, headline: e.target.value } : x)) })}
                />
                <Input
                  value={current.subtext ?? ''}
                  placeholder="Subtext"
                  dir="auto"
                  onChange={(e) => setDraft({ ...draft, overlays: draft.overlays.map((x, k) => (k === idx ? { ...x, subtext: e.target.value || null } : x)) })}
                />
              </div>
            ) : (
              <p className="mt-1 text-sm" dir="auto">
                {current?.headline ?? o.headline}
                {(current?.subtext ?? o.subtext) ? <span className="text-muted-foreground"> — {current?.subtext ?? o.subtext}</span> : null}
              </p>
            )}
          </div>
        );
      })}
    </div>
  );
}

function graphicKind(g: TimelineGraphic): string {
  if (g.background === 'solid') return 'Full-screen';
  if (g.background === 'dim') return 'Dimmed footage';
  return 'Transparent overlay';
}

function GraphicList({ timeline, draft, setDraft, onSeek }: {
  timeline: Timeline;
  draft: AiEditPlan | null;
  setDraft: (p: AiEditPlan) => void;
  onSeek: (f: number) => void;
}) {
  const graphics = timeline.graphics ?? [];
  if (!graphics.length) return <p className="text-xs text-muted-foreground">No custom graphics in this version.</p>;
  return (
    <div className="flex flex-col gap-1.5">
      {graphics.map((g) => {
        const planned = draft?.graphics.find((x) => x.id === g.id);
        const removed = draft ? !planned : false;
        const disabled = planned ? planned.enabled === false : g.enabled === false;
        const tracks = g.elements.reduce((n, e) => n + e.tracks.length, 0);
        const start = g.fromFrame / timeline.fps;
        const dur = g.durationInFrames / timeline.fps;
        return (
          <div key={g.id} className={cn('rounded-md border border-border bg-background/40 p-2.5', (removed || disabled) && 'opacity-50')}>
            <div className="flex items-center gap-2">
              <button className="cursor-pointer font-mono text-[11px] text-muted-foreground hover:text-foreground" onClick={() => onSeek(g.fromFrame)}>
                {formatDuration(start)}–{formatDuration(start + dur)}
              </button>
              <Badge>{graphicKind(g)}</Badge>
              <Badge tone="neutral">{g.background}</Badge>
              {disabled ? <Badge tone="warning">disabled</Badge> : null}
              {draft && planned ? (
                <div className="ml-auto flex gap-1">
                  <Button size="sm" variant="ghost" onClick={() => setDraft({ ...draft, graphics: draft.graphics.map((x) => (x.id === g.id ? { ...x, enabled: x.enabled === false } : x)) })}>
                    {disabled ? 'Enable' : 'Disable'}
                  </Button>
                  <Button size="icon-sm" variant="ghost" aria-label="Remove graphic" onClick={() => setDraft({ ...draft, graphics: draft.graphics.filter((x) => x.id !== g.id) })}>
                    <Trash2 />
                  </Button>
                </div>
              ) : null}
            </div>
            <p className="mt-1 text-sm" dir="auto">
              {graphicLabel(planned ?? g)}
            </p>
            <p className="text-[11px] text-muted-foreground">
              {dur.toFixed(1)}s · {g.elements.length} elements{tracks ? ` · ${tracks} animation tracks` : ''}
              {g.color ? ` · ${g.color}` : ''}
            </p>
          </div>
        );
      })}
    </div>
  );
}

export function EditorPanel({ version, onStudioEdit }: { version: VersionDto; onStudioEdit?: () => void }) {
  const qc = useQueryClient();
  const ready = version.artifacts.some((a) => a.name === 'final.mp4' || a.name === 'preview.mp4');
  const timelineQ = useQuery({ queryKey: ['timeline', version.id], queryFn: () => api.timeline(version.id), enabled: ready });
  const planQ = useQuery({ queryKey: ['plan', version.id], queryFn: () => api.plan(version.id), enabled: !!version.planId });
  const studioQ = useQuery({ queryKey: ['studio-plan', version.id], queryFn: () => api.studioPlan(version.id), enabled: ready && !version.planId, retry: false });
  const playerRef = useRef<PlayerRef>(null);
  const [frame, setFrame] = useState(0);
  const [mode, setMode] = useState<'live' | 'preview' | 'final'>('live');
  const [draft, setDraft] = useState<AiEditPlan | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    setDraft(planQ.data ? structuredClone(planQ.data.plan) : null);
  }, [planQ.data]);

  useEffect(() => {
    const p = playerRef.current;
    if (!p) return;
    const onFrame = (e: { detail: { frame: number } }) => setFrame(e.detail.frame);
    p.addEventListener('frameupdate', onFrame);
    return () => p.removeEventListener('frameupdate', onFrame);
  }, [timelineQ.data, mode]);

  useEffect(() => {
    if (!studioQ.data || mode !== 'live') return;
    const p = playerRef.current;
    if (!p) return;
    p.seekTo(Math.min(45, Math.floor((timelineQ.data?.fps ?? 30) * 1.2)));
  }, [studioQ.data, timelineQ.data, mode]);

  const dirty = useMemo(() => JSON.stringify(draft) !== JSON.stringify(planQ.data?.plan ?? null), [draft, planQ.data]);
  const seek = (f: number) => {
    setFrame(f);
    playerRef.current?.seekTo(f);
  };

  const applyChanges = async () => {
    if (!draft) return;
    setSaving(true);
    setSaveError(null);
    try {
      const cleaned: AiEditPlan = { ...draft, overlays: draft.overlays.filter(Boolean) };
      await api.importPlan(version.id, cleaned, { note: 'Timeline adjustments' });
      await qc.invalidateQueries({ queryKey: ['project', version.projectId] });
    } catch (e) {
      setSaveError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  if (!ready) {
    return <EmptyState icon={<Clapperboard />} title="No preview yet" description="The preview appears here once the pipeline has rendered this version." />;
  }
  const t = timelineQ.data;
  const aspect = t ? t.width / t.height : 9 / 16;
  const videoUrl = version.artifacts.find((a) => a.name === (mode === 'final' ? 'final.mp4' : 'preview.mp4'))?.url;

  return (
    <div className="grid gap-5 2xl:grid-cols-[minmax(0,auto)_minmax(0,1fr)] xl:grid-cols-[minmax(0,440px)_minmax(0,1fr)]">
      <div className="flex flex-col gap-3">
        <Segmented
          value={mode}
          onChange={setMode}
          options={[
            { value: 'live', label: (<span className="inline-flex items-center gap-1"><Layers className="size-3.5" /> Live composition</span>) },
            { value: 'preview', label: (<span className="inline-flex items-center gap-1"><Eye className="size-3.5" /> 720p preview</span>) },
            { value: 'final', label: (<span className="inline-flex items-center gap-1"><Film className="size-3.5" /> Final MP4</span>) },
          ]}
        />
        <div className="mx-auto w-full overflow-hidden rounded-lg border border-border bg-black shadow-2xl" style={{ maxWidth: aspect < 1 ? 440 : '100%' }}>
          {mode === 'live' && t ? (
            <Player
              ref={playerRef}
              component={VideoFactoryComposition}
              inputProps={t}
              durationInFrames={t.durationInFrames}
              compositionWidth={t.width}
              compositionHeight={t.height}
              fps={t.fps}
              controls
              clickToPlay
              style={{ width: '100%', aspectRatio: `${t.width} / ${t.height}` }}
            />
          ) : videoUrl ? (
            <video key={videoUrl} src={videoUrl} controls className="w-full" style={{ aspectRatio: t ? `${t.width} / ${t.height}` : undefined }} />
          ) : (
            <div className="flex aspect-[9/16] items-center justify-center text-sm text-muted-foreground">Loading…</div>
          )}
        </div>
        {version.stills.length ? (
          <div className="flex gap-2 overflow-x-auto pb-1">
            {version.stills.map((s) => (
              <img key={s} src={s} alt="" className="h-24 rounded border border-border object-cover" />
            ))}
          </div>
        ) : null}
      </div>

      <div className="flex min-w-0 flex-col gap-5">
        {t ? (
          <Card>
            <CardHeader>
              <CardTitle>Timeline</CardTitle>
              <CardDescription>
                {studioQ.data
                  ? `${formatDuration(t.durationInFrames / t.fps)} · ${t.overlays.length} scene${t.overlays.length === 1 ? '' : 's'} · click to jump`
                  : `${formatDuration(t.durationInFrames / t.fps)} · ${t.cuts.length} cuts · ${(t.graphics ?? []).filter((g) => g.enabled !== false).length} graphics · ${t.overlays.length} scenes · click to jump`}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <TimelineTracks timeline={t} frame={frame} onSeek={seek} />
            </CardContent>
          </Card>
        ) : null}
        {studioQ.data ? <Storyboard version={version} plan={studioQ.data.plan} onUpdated={() => onStudioEdit?.()} /> : null}
        {!studioQ.data ? <Card>
          <CardHeader className="flex-row items-start justify-between">
            <div>
              <CardTitle>Scenes</CardTitle>
              <CardDescription>Inspect, disable, or remove a graphic or motion scene, then apply to render a new version.</CardDescription>
            </div>
            {dirty ? (
              <div className="flex gap-2">
                <Button size="sm" variant="ghost" onClick={() => setDraft(planQ.data ? structuredClone(planQ.data.plan) : null)}>
                  <Undo2 /> Reset
                </Button>
                <Button size="sm" onClick={applyChanges} loading={saving}>
                  <Save /> Apply as new version
                </Button>
              </div>
            ) : null}
          </CardHeader>
          <CardContent>
            {saveError ? <ErrorBanner title="Could not apply changes" message={saveError} /> : null}
            {t ? (
              <div className="flex flex-col gap-4">
                <div>
                  <p className="mb-1.5 text-xs font-medium uppercase tracking-wider text-muted-foreground">Custom graphics</p>
                  <GraphicList timeline={t} draft={draft} setDraft={setDraft} onSeek={seek} />
                </div>
                <div>
                  <p className="mb-1.5 text-xs font-medium uppercase tracking-wider text-muted-foreground">Motion scenes</p>
                  <SceneList timeline={t} plan={planQ.data?.plan ?? null} draft={draft} setDraft={setDraft} onSeek={seek} />
                </div>
              </div>
            ) : null}
          </CardContent>
        </Card> : null}
        {planQ.data ? (
          <Card>
            <CardHeader>
              <CardTitle>Editing plan</CardTitle>
              <CardDescription>
                via {planQ.data.provider}
                {planQ.data.model ? ` (${planQ.data.model})` : ''} · kept {planQ.data.report.keptDurationSec.toFixed(1)}s of {planQ.data.report.sourceDurationSec.toFixed(1)}s
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-2 text-sm">
              <p dir="auto" className="font-medium">
                {planQ.data.plan.title}
              </p>
              <p className="text-muted-foreground">{planQ.data.plan.summary}</p>
              {planQ.data.plan.operations ? <AppliedOperations ops={planQ.data.plan.operations} /> : null}
              {planQ.data.plan.notes ? <p className="text-xs text-muted-foreground">{planQ.data.plan.notes}</p> : null}
              {planQ.data.report.issues.length ? (
                <ul className="mt-1 flex flex-col gap-1 text-xs">
                  {planQ.data.report.issues.map((i, k) => (
                    <li key={k} className={i.level === 'warning' ? 'text-warning' : i.level === 'error' ? 'text-destructive' : 'text-muted-foreground'}>
                      • {i.message}
                    </li>
                  ))}
                </ul>
              ) : null}
            </CardContent>
          </Card>
        ) : null}
      </div>
    </div>
  );
}
