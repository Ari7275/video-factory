import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { FileAudio, FileText, Lightbulb, Sparkles, UploadCloud, Video, X } from 'lucide-react';
import { DEFAULT_GENERATION_SETTINGS, STUDIO_UPLOAD_EXTENSIONS, SUPPORTED_UPLOAD_EXTENSIONS, type GenerationSettings, type IntelligenceProfile, type StudioBrief } from '@vf/contracts';
import { api, uploadSource, uploadStudioAsset } from '@/lib/api';
import { cn, formatBytes } from '@/lib/utils';
import { PageHeader } from '@/components/AppLayout';
import { GenerationSettingsForm } from '@/components/GenerationSettingsForm';
import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle, ErrorBanner, Field, Input, Progress, Segmented, Select, SwitchRow, Textarea } from '@/components/ui';

type Start = 'video' | 'audio' | 'document' | 'prompt';

const STARTS: { id: Start; title: string; detail: string; icon: typeof Video }[] = [
  { id: 'video', title: 'Footage', detail: 'Edit a video you already filmed.', icon: Video },
  { id: 'audio', title: 'Recording', detail: 'Turn a voice recording into a picture.', icon: FileAudio },
  { id: 'document', title: 'Document', detail: 'Explain a PDF, notes, or slides.', icon: FileText },
  { id: 'prompt', title: 'Words', detail: 'Start from a script or a short idea.', icon: Lightbulb },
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
  const [voiceMode, setVoiceMode] = useState<'system' | 'none' | 'recording'>('system');
  const [speechEngine, setSpeechEngine] = useState<'auto' | 'chatterbox' | 'system'>('auto');
  const [speechVoice, setSpeechVoice] = useState('');
  const [speechRate, setSpeechRate] = useState(165);
  const [previewing, setPreviewing] = useState(false);
  const [voiceFile, setVoiceFile] = useState<File | null>(null);
  const [creative, setCreative] = useState('');
  const [planning, setPlanning] = useState<'local' | 'provider'>('local');
  const [intelligence, setIntelligence] = useState<IntelligenceProfile>('balanced');
  const [music, setMusic] = useState(true);
  const [settings, setSettings] = useState<GenerationSettings>(DEFAULT_GENERATION_SETTINGS);
  const [attach, setAttach] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const voiceRef = useRef<HTMLInputElement>(null);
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
    setVoiceFile(null);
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

  const needsRecording = start !== 'video' && start !== 'audio' && voiceMode === 'recording';
  const ready = start === 'video' ? !!file : start === 'prompt' ? (words.trim().length >= 12 || !!file) && (!needsRecording || !!voiceFile) : !!file && (!needsRecording || !!voiceFile);

  const submit = async (andMake: boolean) => {
    if (!ready) return;
    setBusy(true);
    setError(null);
    let projectId: string | null = null;
    try {
      const project = await api.createProject({
        name: name.trim() || 'Untitled',
        instructions: start === 'video' ? words : creative,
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
          sourceText: start === 'prompt' ? words : '',
          inputKind: start === 'prompt' && planning === 'local' ? 'script' : 'idea',
          audience,
          tone: '',
          targetDurationSec: length,
          narration: start === 'audio' ? 'recording' : voiceMode,
          speechEngine,
          voice: speechVoice || null,
          rate: speechRate,
          planning,
          intelligence,
          instructions: creative,
          music,
          brand: null,
        };
        await api.saveStudio(project.id, brief);
        if (file) await uploadStudioAsset(project.id, file, start === 'audio' ? 'narration' : 'source', setProgress);
        if (voiceFile && needsRecording) await uploadStudioAsset(project.id, voiceFile, 'narration', setProgress);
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
                  ? planning === 'local'
                    ? 'Offline planning reads these words as you wrote them. It does not write a new script.'
                    : 'This is the source. Creative instructions below are separate, and the AI planner uses both.'
                  : start === 'audio'
                    ? 'Speech is transcribed on this computer. The picture depends on the planning choice below.'
                    : 'Text is taken from the file. Scanned pages with no text are reported, not guessed. Creative instructions stay separate.'}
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
                {start !== 'audio' ? <NarrationControls
                  voiceMode={voiceMode}
                  onVoiceMode={setVoiceMode}
                  engine={speechEngine}
                  onEngine={setSpeechEngine}
                  voice={speechVoice}
                  onVoice={setSpeechVoice}
                  rate={speechRate}
                  onRate={setSpeechRate}
                  language={settings.language === 'he' || settings.language === 'en' ? settings.language : 'auto'}
                  previewing={previewing}
                  onPreviewing={setPreviewing}
                  onError={setError}
                /> : null}
                {needsRecording ? (
                  <Field label="Narration recording" hint="WAV, MP3, M4A, or AAC. This is the voice, not the document.">
                    {voiceFile ? (
                      <div className="flex items-center gap-3 rounded-lg border border-border px-3 py-2">
                        <p className="min-w-0 flex-1 truncate text-sm" dir="auto">{voiceFile.name}</p>
                        <Button variant="ghost" size="icon-sm" onClick={() => setVoiceFile(null)} aria-label="Remove recording"><X /></Button>
                      </div>
                    ) : (
                      <Button variant="secondary" onClick={() => voiceRef.current?.click()}>Choose a recording</Button>
                    )}
                    <input ref={voiceRef} type="file" accept=".wav,.mp3,.m4a,.aac,.flac,audio/*" className="hidden" onChange={(e) => setVoiceFile(e.target.files?.[0] ?? null)} />
                  </Field>
                ) : null}
                <Field label="Creative instructions" hint="Optional. This is direction, not source material. Audience, length, style, and what to emphasize belong here.">
                  <Textarea rows={4} dir="auto" value={creative} onChange={(e) => setCreative(e.target.value)} placeholder="Explain it calmly for a first-year student. About one minute. Diagrams, not title cards. Do not add claims the source does not make." />
                </Field>
                <Field label="Planning" hint={planning === 'local' ? 'Offline planning keeps your words and uses text cards. It does not draw original illustrations.' : 'AI planning uses your signed-in account. Balanced allows four calls: plan, review, one repair if needed, and one check.'}>
                  <Segmented
                    value={planning}
                    onChange={(value) => setPlanning(value as 'local' | 'provider')}
                    options={[
                      { value: 'local', label: 'On this computer' },
                      { value: 'provider', label: 'AI planner' },
                    ]}
                  />
                </Field>
                {planning === 'provider' ? (
                  <Field label="Intelligence" hint="Economy is one planning call and no review. Balanced and Studio Quality share a four-call ceiling. Studio Quality asks for a denser picture, not more calls.">
                    <Segmented
                      value={intelligence}
                      onChange={(value) => setIntelligence(value as IntelligenceProfile)}
                      options={[
                        { value: 'economy', label: 'Economy' },
                        { value: 'balanced', label: 'Balanced' },
                        { value: 'quality', label: 'Studio Quality' },
                      ]}
                    />
                  </Field>
                ) : null}
                <SwitchRow label="Quiet background music" description="Made on this computer. Nothing is downloaded." checked={music} onCheckedChange={setMusic} />
                <Field label="Who is it for?" hint="Sent to the planner with the creative instructions. Leave it blank to skip.">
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
              : planning === 'provider'
                ? 'AI planning uses your signed-in account and stops at the profile budget. Failed attempts count. Offline planning does not.'
                : 'Offline planning stays on this computer. It does not use your AI account, and it does not invent a script or an illustration.'}
          </p>
        </div>
      </div>
    </div>
  );
}

const RATE_OPTIONS = [
  { value: '120', label: 'Slower' },
  { value: '165', label: 'Normal' },
  { value: '210', label: 'Faster' },
];

function NarrationControls({
  voiceMode,
  onVoiceMode,
  engine,
  onEngine,
  voice,
  onVoice,
  rate,
  onRate,
  language,
  previewing,
  onPreviewing,
  onError,
}: {
  voiceMode: 'system' | 'none' | 'recording';
  onVoiceMode: (value: 'system' | 'none' | 'recording') => void;
  engine: 'auto' | 'chatterbox' | 'system';
  onEngine: (value: 'auto' | 'chatterbox' | 'system') => void;
  voice: string;
  onVoice: (value: string) => void;
  rate: number;
  onRate: (value: number) => void;
  language: 'auto' | 'he' | 'en';
  previewing: boolean;
  onPreviewing: (value: boolean) => void;
  onError: (value: string | null) => void;
}) {
  const speechQ = useQuery({ queryKey: ['speech'], queryFn: api.speechStatus, enabled: voiceMode === 'system' });
  const status = speechQ.data;
  const mac = engine === 'system' || (engine === 'auto' && status?.chatterboxInstalled === false);
  const voices = (status?.voices ?? []).filter((item) => item.engine === 'system' && (language === 'auto' || item.language === language));
  const samples = {
    he: 'השריר מתכווץ כאשר אות עצבי מגיע אליו.',
    en: 'The muscle contracts when a nerve signal arrives.',
  };

  const preview = async (spoken: 'he' | 'en') => {
    onPreviewing(true);
    onError(null);
    try {
      const url = await api.previewSpeech({
        engine,
        voice: mac ? voice || null : null,
        language: spoken,
        rate,
        text: samples[spoken],
      });
      await new Audio(url).play();
    } catch (error) {
      onError(error instanceof Error ? error.message : 'The preview did not play.');
    } finally {
      onPreviewing(false);
    }
  };

  return (
    <>
      <Field label="Voice" hint="A recording replaces the generated voice. Text on screen does not speak.">
        <Segmented
          value={voiceMode}
          onChange={(value) => onVoiceMode(value as 'system' | 'none' | 'recording')}
          options={[
            { value: 'system', label: 'Speak it' },
            { value: 'recording', label: 'My recording' },
            { value: 'none', label: 'Text on screen' },
          ]}
        />
      </Field>
      {voiceMode === 'system' ? (
        <>
          <Field label="Narration engine" hint={status?.chatterboxInstalled
            ? 'Automatic uses Chatterbox for English and the Mac voice for Hebrew. Both stay on this computer. Chatterbox did not pronounce Hebrew intelligibly here.'
            : 'Chatterbox is not installed, so both languages use the Mac voice. Choosing Chatterbox stops an English video instead of calling a speech service. Hebrew already uses the Mac voice.'}>
            <Segmented
              value={engine}
              onChange={(value) => onEngine(value as 'auto' | 'chatterbox' | 'system')}
              options={[
                { value: 'auto', label: 'Automatic' },
                { value: 'chatterbox', label: 'Chatterbox' },
                { value: 'system', label: 'Mac voice' },
              ]}
            />
          </Field>
          {status && !status.chatterboxInstalled ? (
            <pre className="whitespace-pre-wrap rounded-lg border border-border bg-background/50 p-3 text-xs text-muted-foreground">{status.install}</pre>
          ) : null}
          {mac ? (
            <Field label="Mac voice" hint="Hebrew uses an installed Hebrew voice, and English uses an installed English voice. The language comes from the words when it is set to Automatic.">
              <Select
                value={voice || '__auto__'}
                onValueChange={(value) => onVoice(value === '__auto__' ? '' : value)}
                options={[{ value: '__auto__', label: language === 'he' ? 'Hebrew voice on this Mac' : language === 'en' ? 'English voice on this Mac' : 'Match the language' }, ...voices.map((item) => ({ value: item.name, label: item.label }))]}
              />
            </Field>
          ) : (
            <p className="text-xs text-muted-foreground">Chatterbox uses its built-in English voice. A Hebrew script is spoken by the Mac voice.</p>
          )}
          <Field label="Speech speed">
            <Segmented value={String(rate)} onChange={(value) => onRate(Number(value))} options={RATE_OPTIONS} />
          </Field>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="secondary" type="button" disabled={previewing} loading={previewing} onClick={() => void preview('he')}>
              Play Hebrew
            </Button>
            <Button variant="secondary" type="button" disabled={previewing} onClick={() => void preview('en')}>
              Play English
            </Button>
          </div>
          {status ? (
            <details className="text-xs text-muted-foreground">
              <summary className="cursor-pointer">Licenses for the engine, the weights, and the voices</summary>
              <ul className="mt-2 space-y-2">
                {status.licenses.map((item) => (
                  <li key={item.part}><span className="font-medium text-foreground">{item.name}.</span> {item.terms}</li>
                ))}
              </ul>
            </details>
          ) : null}
        </>
      ) : null}
    </>
  );
}
