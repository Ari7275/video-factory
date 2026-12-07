import { OPERATION_IDS, OPERATION_META, STYLE_PRESETS, type GenerationSettings, type OperationMode } from '@vf/contracts';
import { Field, Input, Segmented, SwitchRow, Textarea } from './ui';
import { cn } from '@/lib/utils';

export function GenerationSettingsForm({
  value,
  onChange,
  showScript = true,
}: {
  value: GenerationSettings;
  onChange: (v: GenerationSettings) => void;
  showScript?: boolean;
}) {
  const set = <K extends keyof GenerationSettings>(k: K, v: GenerationSettings[K]) => onChange({ ...value, [k]: v });
  return (
    <div className="flex flex-col gap-5">
      <div className="grid grid-cols-2 gap-4">
        <Field label="Language">
          <Segmented
            value={value.language}
            onChange={(v) => set('language', v)}
            options={[
              { value: 'auto', label: 'Auto' },
              { value: 'he', label: 'עברית' },
              { value: 'en', label: 'English' },
            ]}
          />
        </Field>
        <Field label="Aspect ratio">
          <Segmented
            value={value.aspectRatio}
            onChange={(v) => set('aspectRatio', v)}
            options={[
              { value: 'source', label: 'Original' },
              { value: '9:16', label: '9:16' },
              { value: '4:5', label: '4:5' },
              { value: '1:1', label: '1:1' },
              { value: '16:9', label: '16:9' },
            ]}
          />
        </Field>
      </div>

      <Field label="Editing style">
        <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
          {Object.values(STYLE_PRESETS).map((p) => (
            <button
              type="button"
              key={p.id}
              onClick={() => set('style', p.id)}
              className={cn(
                'cursor-pointer rounded-md border p-3 text-left transition',
                value.style === p.id ? 'border-primary/60 bg-primary/5 ring-1 ring-primary/30' : 'border-border bg-background/40 hover:bg-muted/40',
              )}
            >
              <div className="flex items-center gap-2">
                <span className="size-2.5 rounded-full" style={{ background: p.palette.accent }} />
                <span className="text-sm font-medium">{p.label}</span>
              </div>
              <p className="mt-1 text-[11px] leading-snug text-muted-foreground">{p.description}</p>
            </button>
          ))}
        </div>
      </Field>

      <div className="grid grid-cols-2 gap-4">
        <Field label="Animation intensity">
          <Segmented
            value={value.animationIntensity}
            onChange={(v) => set('animationIntensity', v)}
            options={[
              { value: 'subtle', label: 'Subtle' },
              { value: 'balanced', label: 'Balanced' },
              { value: 'bold', label: 'Bold' },
            ]}
          />
        </Field>
        <Field label="Animation density" hint="Automatic chooses a count from the video. Custom sets a maximum. You do not have to pick a number.">
          <Segmented
            value={value.animationDensity ?? 'automatic'}
            onChange={(v) => set('animationDensity', v)}
            options={[
              { value: 'automatic', label: 'Auto' },
              { value: 'minimal', label: 'Minimal' },
              { value: 'rich', label: 'Rich' },
              { value: 'custom', label: 'Custom' },
            ]}
          />
        </Field>
        <Field label="Final export">
          <Segmented
            value={value.finalResolution}
            onChange={(v) => set('finalResolution', v)}
            options={[
              { value: '1080p', label: '1080p' },
              { value: '720p', label: '720p' },
            ]}
          />
        </Field>
      </div>

      {value.animationDensity === 'custom' ? (
        <Field label="Maximum animations" hint="Safety ceiling is 24. The edit uses fewer when the video does not need them.">
          <Input
            type="number"
            min={0}
            max={24}
            value={value.maxAnimations ?? 8}
            onChange={(e) => set('maxAnimations', Math.max(0, Math.min(24, Number(e.target.value) || 0)))}
          />
        </Field>
      ) : null}

      <Field
        label="Editing operations"
        hint="Auto lets your instructions decide (only what you ask for is applied). On and Off override the AI. Operations that need speech or audio are skipped automatically when the video has none."
      >
        <div className="grid gap-1.5 sm:grid-cols-2">
          {OPERATION_IDS.map((id) => (
            <div key={id} className="flex items-center justify-between gap-3 rounded-md border border-border/70 bg-background/40 px-3 py-2">
              <span className="flex min-w-0 flex-col">
                <span className="text-sm">{OPERATION_META[id].label}</span>
                <span className="truncate text-[11px] text-muted-foreground" title={OPERATION_META[id].description}>
                  {OPERATION_META[id].description}
                </span>
              </span>
              <div className="w-36 shrink-0">
                <Segmented
                  value={value.operations[id]}
                  onChange={(v: OperationMode) => set('operations', { ...value.operations, [id]: v })}
                  options={[
                    { value: 'auto', label: 'Auto' },
                    { value: 'on', label: 'On' },
                    { value: 'off', label: 'Off' },
                  ]}
                />
              </div>
            </div>
          ))}
        </div>
      </Field>

      <div className="flex flex-col gap-2">
        <SwitchRow
          label="Limit output duration"
          description="Only enforced when cutting is applied; otherwise the original length is kept."
          checked={value.maxDurationSec !== null}
          onCheckedChange={(v) => set('maxDurationSec', v ? 60 : null)}
        />
        {value.maxDurationSec !== null ? (
          <Field label={`Maximum output duration — ${value.maxDurationSec}s`}>
            <input
              type="range"
              min={5}
              max={600}
              step={5}
              value={value.maxDurationSec}
              onChange={(e) => set('maxDurationSec', Number(e.target.value))}
              className="accent-[var(--color-primary)]"
            />
          </Field>
        ) : null}
      </div>

      {showScript ? (
        <Field label="Original script (optional)" hint="Used only to correct transcription spelling; timing always comes from your audio.">
          <Textarea
            rows={4}
            placeholder="Paste the script you read from, if you have one…"
            value={value.originalScript ?? ''}
            onChange={(e) => set('originalScript', e.target.value.trim() ? e.target.value : null)}
          />
        </Field>
      ) : null}
    </div>
  );
}

export function NumberInput(props: React.ComponentProps<typeof Input>) {
  return <Input type="number" {...props} />;
}
