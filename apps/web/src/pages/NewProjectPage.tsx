import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { FileVideo, Sparkles, UploadCloud, X } from 'lucide-react';
import { DEFAULT_GENERATION_SETTINGS, SUPPORTED_UPLOAD_EXTENSIONS, type GenerationSettings } from '@vf/contracts';
import { api, uploadSource } from '@/lib/api';
import { cn, formatBytes } from '@/lib/utils';
import { PageHeader } from '@/components/AppLayout';
import { GenerationSettingsForm } from '@/components/GenerationSettingsForm';
import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle, ErrorBanner, Field, Input, Progress, Textarea } from '@/components/ui';

const INSTRUCTION_EXAMPLES = [
  'Only add subtitles. Keep the original video and audio exactly as they are.',
  'Add animated titles and icons for each idea, but do not cut anything.',
  'Cut the boring parts, add smooth transitions, upbeat music and a warm color grade.',
  'Cut all filler words and retakes. Open with the strongest line. Add a key-point card for each tip.',
  'הוסף כתוביות בלבד, בלי לשנות שום דבר אחר.',
  'Reframe to vertical 9:16 keeping the action centered, and add a few punch zooms with whoosh sounds.',
];

export function NewProjectPage() {
  const navigate = useNavigate();
  const settingsQ = useQuery({ queryKey: ['settings'], queryFn: api.settings });
  const [file, setFile] = useState<File | null>(null);
  const [name, setName] = useState('');
  const [instructions, setInstructions] = useState('');
  const [settings, setSettings] = useState<GenerationSettings>(DEFAULT_GENERATION_SETTINGS);
  const [dragging, setDragging] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const initialized = useRef(false);

  useEffect(() => {
    if (settingsQ.data && !initialized.current) {
      initialized.current = true;
      setSettings(settingsQ.data.defaults);
    }
  }, [settingsQ.data]);

  const pick = (f: File | undefined) => {
    if (!f) return;
    const ext = f.name.slice(f.name.lastIndexOf('.')).toLowerCase();
    if (!(SUPPORTED_UPLOAD_EXTENSIONS as readonly string[]).includes(ext)) {
      setError(`Unsupported file type "${ext}". Use ${SUPPORTED_UPLOAD_EXTENSIONS.join(', ')}.`);
      return;
    }
    const maxMb = settingsQ.data?.maxUploadMb ?? 2048;
    if (f.size > maxMb * 1024 * 1024) {
      setError(`The file is ${formatBytes(f.size)}, above the ${maxMb} MB limit (change it in Settings).`);
      return;
    }
    setError(null);
    setFile(f);
    if (!name) setName(f.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').slice(0, 120));
  };

  const submit = async (startGeneration: boolean) => {
    if (!file) return;
    setBusy(true);
    setError(null);
    let projectId: string | null = null;
    try {
      const project = await api.createProject({ name: name.trim() || 'Untitled project', instructions, settings });
      projectId = project.id;
      setProgress(0);
      await uploadSource(project.id, file, setProgress);
      if (startGeneration) await api.generate(project.id, {});
      navigate(`/projects/${project.id}`);
    } catch (e) {
      setError((e as Error).message);
      if (projectId) await api.deleteProject(projectId).catch(() => undefined);
      setProgress(null);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <PageHeader title="New project" description="Upload a raw recording and tell Video Factory how you want it edited." />
      <div className="grid gap-6 p-8 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        <div className="flex flex-col gap-6">
          <Card>
            <CardHeader>
              <CardTitle>1 · Source video</CardTitle>
              <CardDescription>The original file is stored immutably; every edit is a new version.</CardDescription>
            </CardHeader>
            <CardContent>
              {!file ? (
                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => inputRef.current?.click()}
                  onKeyDown={(e) => e.key === 'Enter' && inputRef.current?.click()}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragging(true);
                  }}
                  onDragLeave={() => setDragging(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragging(false);
                    pick(e.dataTransfer.files[0]);
                  }}
                  className={cn(
                    'bg-grid flex cursor-pointer flex-col items-center justify-center gap-3 rounded-lg border-2 border-dashed px-6 py-16 text-center transition',
                    dragging ? 'border-primary bg-primary/5' : 'border-border hover:border-primary/50',
                  )}
                >
                  <div className="rounded-full bg-primary/10 p-4 text-primary">
                    <UploadCloud className="size-7" />
                  </div>
                  <div>
                    <p className="text-sm font-medium">Drop your video here, or click to browse</p>
                    <p className="mt-1 text-xs text-muted-foreground">MP4, MOV, M4V, WebM, MKV · up to {settingsQ.data?.maxUploadMb ?? 2048} MB</p>
                  </div>
                </div>
              ) : (
                <div className="flex items-center gap-3 rounded-lg border border-border bg-background/50 p-3">
                  <div className="rounded-md bg-muted p-2.5">
                    <FileVideo className="size-5 text-primary" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{file.name}</p>
                    <p className="text-xs text-muted-foreground">{formatBytes(file.size)}</p>
                    {progress !== null ? <Progress value={progress} className="mt-2" /> : null}
                  </div>
                  {!busy ? (
                    <Button variant="ghost" size="icon-sm" onClick={() => setFile(null)} aria-label="Remove file">
                      <X />
                    </Button>
                  ) : null}
                </div>
              )}
              <input ref={inputRef} type="file" accept={SUPPORTED_UPLOAD_EXTENSIONS.join(',') + ',video/*'} className="hidden" onChange={(e) => pick(e.target.files?.[0])} />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>2 · Editing instructions</CardTitle>
              <CardDescription>
                Plain language, Hebrew or English. Only the operations you ask for are applied; everything else stays as in the original.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              <Field label="Project name">
                <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Weekend hike recap" dir="auto" />
              </Field>
              <Field label="What should the edit look like?">
                <Textarea rows={5} value={instructions} onChange={(e) => setInstructions(e.target.value)} placeholder="e.g. “Only add subtitles”, or “Cut the dead air, add titles and music”…" />
              </Field>
              <div className="flex flex-wrap gap-1.5">
                {INSTRUCTION_EXAMPLES.map((ex) => (
                  <button
                    key={ex}
                    type="button"
                    dir="auto"
                    onClick={() => setInstructions(ex)}
                    className="cursor-pointer rounded-full border border-border bg-background/50 px-2.5 py-1 text-[11px] text-muted-foreground hover:border-primary/40 hover:text-foreground"
                  >
                    {ex.length > 60 ? `${ex.slice(0, 60)}…` : ex}
                  </button>
                ))}
              </div>
            </CardContent>
          </Card>
        </div>

        <div className="flex flex-col gap-6">
          <Card>
            <CardHeader>
              <CardTitle>3 · Generation settings</CardTitle>
              <CardDescription>Defaults come from Settings; you can change them per project.</CardDescription>
            </CardHeader>
            <CardContent>
              <GenerationSettingsForm value={settings} onChange={setSettings} />
            </CardContent>
          </Card>
          {error ? <ErrorBanner title="Could not create the project" message={error} /> : null}
          <div className="flex justify-end gap-2">
            <Button variant="secondary" disabled={!file} loading={busy} onClick={() => submit(false)}>
              Upload only
            </Button>
            <Button size="lg" disabled={!file} loading={busy} onClick={() => submit(true)}>
              <Sparkles /> Create & generate
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
