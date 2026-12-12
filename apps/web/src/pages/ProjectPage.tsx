import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Activity, Clapperboard, Download, FileText, GitBranch, Loader2, MessageSquareText, SlidersHorizontal, Sparkles, Trash2 } from 'lucide-react';
import type { GenerationSettings } from '@vf/contracts';
import { api } from '@/lib/api';
import { formatBytes, formatDuration } from '@/lib/utils';
import { PageHeader } from '@/components/AppLayout';
import { EditorPanel } from '@/components/EditorPanel';
import { GenerationSettingsForm } from '@/components/GenerationSettingsForm';
import { ProcessingView } from '@/components/ProcessingView';
import { RevisionPanel } from '@/components/RevisionPanel';
import { StatusBadge } from '@/components/StatusBadge';
import { TranscriptEditor } from '@/components/TranscriptEditor';
import { ExportPanel, VersionHistory } from '@/components/VersionsAndExport';
import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle, EmptyState, ErrorBanner, Select, SwitchRow, Tabs, TabsContent, TabsList, TabsTrigger, Textarea } from '@/components/ui';

const TABS = ['processing', 'preview', 'transcript', 'revise', 'versions', 'export', 'setup'] as const;
type Tab = (typeof TABS)[number];

function SetupTab({ projectId, instructions, settings, hasSource, studio, onStarted }: { projectId: string; instructions: string; settings: GenerationSettings; hasSource: boolean; studio: boolean; onStarted: () => void }) {
  const qc = useQueryClient();
  const [text, setText] = useState(instructions);
  const [s, setS] = useState(settings);
  const [fresh, setFresh] = useState(false);
  const [busy, setBusy] = useState<false | 'save' | 'gen'>(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setText(instructions);
    setS(settings);
  }, [instructions, settings]);

  const run = async (generate: boolean) => {
    setBusy(generate ? 'gen' : 'save');
    setError(null);
    try {
      if (generate) {
        await api.updateProject(projectId, { instructions: text, settings: s });
        if (studio && !hasSource) await api.generateStudio(projectId);
        else await api.generate(projectId, { instructions: text, settings: s, regeneratePlan: fresh });
        onStarted();
      } else await api.updateProject(projectId, { instructions: text, settings: s });
      await qc.invalidateQueries({ queryKey: ['project', projectId] });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid max-w-6xl gap-5 xl:grid-cols-2">
      <Card>
        <CardHeader>
          <CardTitle>{studio && !hasSource ? 'Notes' : 'What should change?'}</CardTitle>
          <CardDescription>
            {studio && !hasSource
              ? 'Making this video again uses the same material and does not call an AI account. Edit scenes from the Video tab when you want different words.'
              : 'Used the next time the footage is edited. Ask for a specific change from the Changes tab.'}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <Textarea rows={8} value={text} onChange={(e) => setText(e.target.value)} placeholder="Describe the edit…" />
          {studio && !hasSource ? null : <SwitchRow label="Plan the edit again" description="Ignore a saved plan and ask the AI account for a new one" checked={fresh} onCheckedChange={setFresh} />}
          {error ? <ErrorBanner title="Could not start" message={error} /> : null}
          <div className="flex justify-end gap-2">
            <Button variant="secondary" loading={busy === 'save'} onClick={() => run(false)}>
              Save
            </Button>
            <Button loading={busy === 'gen'} disabled={!hasSource && !studio} onClick={() => run(true)}>
              <Sparkles /> {studio && !hasSource ? 'Make the video' : 'Edit the footage'}
            </Button>
          </div>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Generation settings</CardTitle>
        </CardHeader>
        <CardContent>
          <GenerationSettingsForm value={s} onChange={setS} />
        </CardContent>
      </Card>
    </div>
  );
}

export function ProjectPage() {
  const { id = '', tab: tabParam } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const studioQ = useQuery({ queryKey: ['studio', id], queryFn: () => api.studio(id), enabled: !!id });
  const q = useQuery({
    queryKey: ['project', id],
    queryFn: () => api.project(id),
    refetchInterval: (query) => (query.state.data?.jobs.some((j) => j.status === 'running' || j.status === 'queued') ? 5000 : false),
  });
  const [selectedVersion, setSelectedVersion] = useState<string | null>(null);
  const p = q.data;
  const latestJob = p?.jobs[0] ?? null;
  const defaultTab: Tab = !p
    ? 'processing'
    : !latestJob
      ? 'setup'
      : latestJob.status === 'succeeded' && latestJob.kind !== 'transcribe'
        ? 'preview'
        : 'processing';
  const tab: Tab = (TABS as readonly string[]).includes(tabParam ?? '') ? (tabParam as Tab) : defaultTab;
  const setTab = (t: string) => navigate(`/projects/${id}/${t}`, { replace: true });

  useEffect(() => {
    if (p && (!selectedVersion || !p.versions.some((v) => v.id === selectedVersion))) setSelectedVersion(p.currentVersionId);
  }, [p, selectedVersion]);

  if (q.isLoading) {
    return (
      <div className="flex items-center gap-2 p-8 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" /> Loading project…
      </div>
    );
  }
  if (!p) return <div className="p-8 text-sm text-destructive">Project not found.</div>;

  const version = p.versions.find((v) => v.id === selectedVersion) ?? p.versions[0] ?? null;
  const versionJob = version ? p.jobs.find((j) => j.versionId === version.id) : null;
  const shownJob = versionJob ?? latestJob;
  const busy = p.jobs.some((j) => j.status === 'running' || j.status === 'queued');

  const remove = async () => {
    if (!confirm(`Delete “${p.name}” and all its versions and files?`)) return;
    await api.deleteProject(p.id);
    await qc.invalidateQueries({ queryKey: ['projects'] });
    navigate('/');
  };

  return (
    <div>
      <PageHeader
        title={
          <span className="flex items-center gap-3" dir="auto">
            {p.name}{' '}
            <StatusBadge status={p.status === 'completed' && shownJob?.quality && shownJob.quality.state !== 'passed' && shownJob.quality.state !== 'processing' ? 'rendered' : p.status} />
            {p.status === 'completed' && shownJob?.quality && shownJob.quality.state !== 'processing' ? <StatusBadge status={shownJob.quality.state} /> : null}
          </span>
        }
        description={
          p.source ? (
            <span>
              {p.source.originalFilename} · {formatDuration(p.source.probe?.durationSec)} · {p.source.probe?.video?.displayWidth}×{p.source.probe?.video?.displayHeight} · {formatBytes(p.source.sizeBytes)}
            </span>
          ) : studioQ.data?.brief ? (
            <span>
              {studioQ.data.brief.mode === 'audio' ? 'From a recording' : studioQ.data.brief.mode === 'document' ? 'From a document' : 'From your words'}
              {' · '}
              {studioQ.data.brief.planning === 'provider' ? 'planned with your AI account' : 'made on this computer'}
            </span>
          ) : (
            'Nothing added yet'
          )
        }
        actions={
          <>
            {p.versions.length ? (
              <div className="w-64">
                <Select
                  value={version?.id ?? ''}
                  onValueChange={setSelectedVersion}
                  options={p.versions.map((v) => ({ value: v.id, label: `v${v.number} · ${v.label.slice(0, 32)}` }))}
                />
              </div>
            ) : null}
            {!busy && (p.source || studioQ.data?.brief) ? (
              <Button variant="secondary" onClick={() => setTab('setup')}>
                <Sparkles /> {p.versions.length ? 'Make again' : 'Make the video'}
              </Button>
            ) : null}
            <Button variant="ghost" size="icon" onClick={remove} aria-label="Delete project">
              <Trash2 />
            </Button>
          </>
        }
      />
      <div className="px-8 pt-4 pb-10">
        <Tabs value={tab} onValueChange={setTab}>
          <TabsList className="mb-6 w-full">
            <TabsTrigger value="processing">
              <Activity /> Progress
            </TabsTrigger>
            <TabsTrigger value="preview">
              <Clapperboard /> Video
            </TabsTrigger>
            <TabsTrigger value="transcript">
              <FileText /> Captions
            </TabsTrigger>
            <TabsTrigger value="revise">
              <MessageSquareText /> Changes
            </TabsTrigger>
            <TabsTrigger value="versions">
              <GitBranch /> Versions ({p.versions.length})
            </TabsTrigger>
            <TabsTrigger value="export">
              <Download /> Export
            </TabsTrigger>
            <TabsTrigger value="setup">
              <SlidersHorizontal /> Setup
            </TabsTrigger>
          </TabsList>
          <TabsContent value="processing">
            {shownJob ? (
              <ProcessingView key={shownJob.id} projectId={p.id} initialJob={shownJob} />
            ) : (
              <EmptyState
                icon={<Activity />}
                title="Not processed yet"
                description="Say what you want, then make the video."
                action={<Button onClick={() => setTab('setup')}>Open instructions & settings</Button>}
              />
            )}
          </TabsContent>
          <TabsContent value="preview">{version ? <EditorPanel key={version.id} version={version} onStudioEdit={() => setTab('processing')} /> : null}</TabsContent>
          <TabsContent value="transcript">
            <TranscriptEditor projectId={p.id} versionId={version?.id ?? null} canRerender={!!version?.planId && !busy} />
          </TabsContent>
          <TabsContent value="revise">
            {busy ? <ErrorBanner title="A job is running" message="Wait for it to finish, or cancel it, before starting another change." /> : null}
            {studioQ.data?.brief && !version?.planId ? (
              <EmptyState
                icon={<MessageSquareText />}
                title="Edit the scenes"
                description="This video was built from your material on this computer. Change the words on each scene in the Video tab. That renders a new version and keeps this one."
                action={<Button onClick={() => setTab('preview')}>Open the video</Button>}
              />
            ) : (
              <RevisionPanel projectId={p.id} base={version} onStarted={() => setTab('processing')} />
            )}
          </TabsContent>
          <TabsContent value="versions">
            <VersionHistory
              versions={p.versions}
              selectedId={version?.id ?? null}
              currentId={p.currentVersionId}
              onSelect={(vid) => {
                setSelectedVersion(vid);
                setTab('preview');
              }}
            />
          </TabsContent>
          <TabsContent value="export">
            <ExportPanel version={version} />
          </TabsContent>
          <TabsContent value="setup">
            <SetupTab
              projectId={p.id}
              instructions={p.instructions}
              settings={p.settings}
              hasSource={!!p.source}
              studio={!!studioQ.data?.brief}
              onStarted={() => setTab('processing')}
            />
          </TabsContent>
        </Tabs>
      </div>
    </div>
  );
}