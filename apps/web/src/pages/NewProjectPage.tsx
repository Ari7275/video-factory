import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { FileAudio, FileText, Lightbulb, Sparkles, UploadCloud, Video, X } from 'lucide-react';
import { DEFAULT_GENERATION_SETTINGS, STUDIO_UPLOAD_EXTENSIONS, SUPPORTED_UPLOAD_EXTENSIONS, type GenerationSettings, type StudioBrief } from '@vf/contracts';
import { api, uploadSource, uploadStudioAsset } from '@/lib/api';
import { cn, formatBytes } from '@/lib/utils';
import { PageHeader } from '@/components/AppLayout';
import { GenerationSettingsForm } from '@/components/GenerationSettingsForm';
import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle, ErrorBanner, Field, Input, Progress, Segmented, SwitchRow, Textarea } from '@/components/ui';

type Start = 'video' | 'audio' | 'document' | 'prompt';

const STARTS: { id: Start; title: string; detail: string; icon: typeof Video }[] = [
  { id: 'video', title: 'Footage', detail: 'Edit a video you already filmed.', icon: Video },
  { id: 'audio', title: 'Recording', detail: 'Turn a voice recording into a picture.', icon: FileAudio },
  { id: 'document', title: 'Document', detail: 'Explain a PDF, notes, or slides.', icon: FileText },
  { id: 'prompt', title: 'Words', detail: 'Read a script you paste. Nothing is invented.', icon: Lightbulb },
];

const LENGTHS = [
  { sec: 30, label: '30s' },
  { sec: 60, label: '1 min' },
  { sec: 90, label: '90s' },
  { sec: 180, label: '3 min' },
  { sec: 300, label: '5 min' },
];

const ACCEPT_LABEL: Record<Start, string> = {
  video: 'MP4, MOV, WebM, or MKV',
  audio: 'WAV, MP3, M4A, or AAC',
  document: 'PDF, Word, PowerPoint, or text',
  prompt: 'A document, if you have one',
};

const ACCEPT: Record<Exclude<Start, 'video'>, string> = {
  audio: '.wav,.mp3,.m4a,.aac,.flac,audio/*',
  document: '.pdf,.txt,.md,.markdown,.docx,.pptx',
  prompt: STUDIO_UPLOAD_EXTENSIONS.join(','),
};

export function NewProjectPage() {
  const navigate = useNavigate();
  const settingsQ = useQuery({ queryKey: ['settings'], queryFn: api.settings });
  const [start, setStart] = useState<Start>('video');
  const [file, setFile] = useState<File | null>(null);
  const [name, setName] = useState('');
  const [words, setWords] = useState('');
  const [audience, setAudience] = useState('');
  const [length, setLength] = useState(60);
  const [speak, setSpeak] = useState(true);
  const [music, setMusic] = useState(true);
  const [settings, setSettings] = useState<GenerationSettings>(DEFAULT_GENERATION_SETTINGS);
  const [attach, setAttach] = useState(false);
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

  const choose = (next: Start) => {
    setStart(next);
    setFile(null);
    setAttach(false);
    setError(null);
    if (next !== 'video' && settings.aspectRatio === 'source') setSettings({ ...settings, aspectRatio: '16:9' });
  };

  const extensions = start === 'video' ? SUPPORTED_UPLOAD_EXTENSIONS : start === 'audio' ? ['.wav', '.mp3', '.m4a', '.aac', '.flac'] : start === 'document' ? ['.pdf', '.txt', '.md', '.markdown', '.docx', '.pptx'] : STUDIO_UPLOAD_EXTENSIONS;

  const pick = (f: File | undefined) => {
    if (!f) return;
    const ext = f.name.slice(f.name.lastIndexOf('.')).toLowerCase();
    if (!(extensions as readonly string[]).includes(ext)) {
      setError(`Use ${extensions.join(', ')}.`);
      return;
    }
    const maxMb = settingsQ.data?.maxUploadMb ?? 2048;
    if (f.size > maxMb * 1024 * 1024) {
      setError(`That file is ${formatBytes(f.size)}, above the ${maxMb} MB limit.`);
      return;
    }
    setError(null);
    setFile(f);
    if (!name) setName(f.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').slice(0, 120));
  };

  const ready = start === 'video' ? !!file : start === 'prompt' ? words.trim().length >= 12 || !!file : !!file;

  const submit = async (andMake: boolean) => {
    if (!ready) return;
    setBusy(true);
    setError(null);
    let projectId: string | null = null;
    try {
      const project = await api.createProject({
        name: name.trim() || 'Untitled',
        instructions: start === 'video' ? words : '',
        settings,
      });
      projectId = project.id;
      setProgress(0);
      if (start === 'video') {
        if (!file) throw new Error('Choose a video first.');
        await uploadSource(project.id, file, setProgress);
        if (andMake) await api.generate(project.id, {});
      } else {
        const brief: StudioBrief = {
          mode: start,
          sourceText: words,
          inputKind: 'script',
          audience,
          tone: '',
          targetDurationSec: length,
          narration: start === 'audio' ? 'recording' : speak ? 'system' : 'none',
          voice: null,
          rate: 165,
          planning: 'local',
          music,
          brand: null,
        };
        await api.saveStudio(project.id, brief);
        if (file) await uploadStudioAsset(project.id, file, start === 'audio' ? 'narration' : 'source', setProgress);
        if (andMake) await api.generateStudio(project.id);
      }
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
      <PageHeader title="New video" description="Start from what you already have. The rest has sensible defaults." />
      <div className="mx-auto flex max-w-3xl flex-col gap-6 p-8">
        <div className="grid gap-2 sm:grid-cols-4">
          {STARTS.map((item) => {
            const Icon = item.icon;
            const on = start === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => choose(item.id)}
                className={cn(
                  'cursor-pointer rounded-lg border px-3 py-3 text-left transition',
                  on ? 'border-primary/70 bg-primary/10' : 'border-border bg-panel hover:border-primary/30',
                )}
              >
                <Icon className={cn('size-4', on ? 'text-primary' : 'text-muted-foreground')} />
                <p className="mt-2 text-sm font-medium">{item.title}</p>
                <p className="mt-1 text-xs leading-snug text-muted-foreground">{item.detail}</p>
              </button>
            );
          })}
        </div>

        <Card>
          <CardHeader>
            <CardTitle>{start === 'prompt' ? 'The words' : 'The file'}</CardTitle>
            <CardDescription>
              {start === 'video'
                ? 'The original stays untouched. Every edit is a new version.'
                : start === 'prompt'
                  ? 'These words are read as you wrote them. The app does not write a new script.'
                  : start === 'audio'
                    ? 'Speech is transcribed on this computer, then placed on screen.'
                    : 'Text is taken from the file. Scanned pages with no text are reported, not guessed.'}
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <Field label="Name">
              <Input dir="auto" value={name} onChange={(e) => setName(e.target.value)} placeholder="Name this video" />
            </Field>
            {start === 'prompt' ? (
              <Field label="Script">
                <Textarea rows={7} dir="auto" value={words} onChange={(e) => setWords(e.target.value)} placeholder="Write the words you want heard or shown." />
              </Field>
            ) : null}

            {start === 'prompt' && !file && !attach ? (
              <button type="button" className="self-start text-sm text-muted-foreground underline-offset-2 hover:text-foreground hover:underline" onClick={() => setAttach(true)}>
                Attach a document instead
              </button>
            ) : !file ? (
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
                  'flex cursor-pointer flex-col items-center gap-2 rounded-lg border border-dashed px-6 py-8 text-center',
                  dragging ? 'border-primary bg-primary/5' : 'border-border hover:border-primary/40',
                )}
              >
                <UploadCloud className="size-5 text-primary" />
                <p className="text-sm">Drop a file, or click to browse</p>
                <p className="text-xs text-muted-foreground">{ACCEPT_LABEL[start]}</p>
              </div>
            ) : (
              <div className="flex items-center gap-3 rounded-lg border border-border px-3 py-2">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm" dir="auto">{file.name}</p>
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
            <input ref={inputRef} type="file" accept={start === 'video' ? SUPPORTED_UPLOAD_EXTENSIONS.join(',') : ACCEPT[start]} className="hidden" onChange={(e) => pick(e.target.files?.[0])} />

            {start === 'video' ? (
              <Field label="What should change?">
                <Textarea rows={4} dir="auto" value={words} onChange={(e) => setWords(e.target.value)} placeholder="Only add subtitles. Or: cut the quiet parts and add titles." />
              </Field>
            ) : (
              <>
                <Field label="Length">
                  <Segmented value={String(length)} onChange={(value) => setLength(Number(value))} options={LENGTHS.map((item) => ({ value: String(item.sec), label: item.label }))} />
                </Field>
                {start !== 'audio' ? (
                  <Field label="Voice" hint="Speech uses the Mac’s own voice. Hebrew needs a Hebrew voice installed.">
                    <Segmented
                      value={speak ? 'system' : 'none'}
                      onChange={(value) => setSpeak(value === 'system')}
                      options={[
                        { value: 'system', label: 'Speak it' },
                        { value: 'none', label: 'Text on screen' },
                      ]}
                    />
                  </Field>
                ) : null}
                <SwitchRow label="Quiet background music" description="Made on this computer. Nothing is downloaded." checked={music} onCheckedChange={setMusic} />
                <Field label="Who is it for?" hint="Shown under the title. Leave it blank to skip.">
                  <Input dir="auto" value={audience} onChange={(e) => setAudience(e.target.value)} placeholder="Optional" />
                </Field>
              </>
            )}
          </CardContent>
        </Card>

        <details className="rounded-lg border border-border px-4 py-3">
          <summary className="cursor-pointer text-sm font-medium">Picture, language, and advanced options</summary>
          <div className="pt-4">
            <GenerationSettingsForm value={settings} onChange={setSettings} showScript={start === 'video'} />
          </div>
        </details>

        {error ? <ErrorBanner title="Could not start" message={error} /> : null}
        <div className="sticky bottom-0 -mx-8 flex flex-col items-end gap-2 border-t border-border bg-background/95 px-8 py-4 backdrop-blur">
          <div className="flex gap-2">
            {start === 'video' ? (
              <Button variant="secondary" disabled={!file || busy} onClick={() => submit(false)}>
                Save for later
              </Button>
            ) : null}
            <Button size="lg" disabled={!ready || busy} loading={busy} onClick={() => submit(true)}>
              <Sparkles /> {start === 'video' ? 'Edit the video' : 'Make the video'}
            </Button>
          </div>
          <p className="max-w-md text-right text-xs text-muted-foreground">
            {start === 'video'
              ? 'Editing footage can use your signed-in AI account to plan the cut. The same plan is reused when nothing changed.'
              : 'This is made on this computer from your material. Your AI account is not used, and missing facts are not filled in.'}
          </p>
        </div>
      </div>
    </div>
  );
}
