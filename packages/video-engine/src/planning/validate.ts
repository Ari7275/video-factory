import {
  ABSOLUTE_MAX_GRAPHICS,
  ICON_NAMES,
  OPERATION_IDS,
  outputDimensions,
  parseSvgPath,
  sanitizeColor,
  sanitizePath,
  type AiEditPlan,
  type Graphic,
  type GraphicElement,
  type AiOverlay,
  type AiSegment,
  type ColorGrade,
  type EditingStyle,
  type GenerationSettings,
  type PlanOperations,
  type PlanValidationReport,
  type TranscriptData,
  type ValidationIssue,
} from '@vf/contracts';
import { resolveAnimationBudget } from './budget';
import { applyTranscriptCorrections } from './corrections';
import { fitGraphicsToSafeArea, type CaptionLayoutOptions } from './layout';
import { diagnoseGraphic } from './motion-diagnostics';

export interface ValidatedPlan {
  plan: AiEditPlan;
  report: PlanValidationReport;
}

/** Facts about the source media that decide which operations are even possible. */
export interface MediaFacts {
  durationSec: number;
  hasAudio: boolean;
  /** Transcript, possibly empty when transcription was skipped or no speech exists. */
  transcript: TranscriptData;
  width?: number;
  height?: number;
}

const ICONS = new Set<string>(ICON_NAMES);

/** Element caps, matching GraphicSchema. */
const MAX_ELEMENTS = 80;
const MAX_TRACKS = 10;
const MAX_KEYS = 12;

/** Pose, expression and color keys: finite, clamped to the scene, sorted, at most `max`. */
function keyList<T extends { t: number }>(keys: T[] | undefined, max: number): T[] | undefined {
  if (!keys) return undefined;
  return keys
    .filter((k) => Number.isFinite(k.t))
    .slice(0, max)
    .map((k) => ({ ...k, t: clamp(k.t, 0, 1) }))
    .sort((p, q) => p.t - q.t);
}

function repairGraphics(
  input: Graphic[],
  ops: { animations: boolean; illustrations: boolean },
  maxGraphics: number,
  segments: { start: number; end: number }[],
  dur: number,
  frame: { width: number; height: number; captions: boolean } & CaptionLayoutOptions,
  add: (level: ValidationIssue['level'], code: string, message: string) => void,
): Graphic[] {
  if (!ops.animations && !ops.illustrations) {
    if (input.length) add('info', 'GRAPHICS_DISABLED', 'Custom graphics were removed because animations and illustrations are off.');
    return [];
  }
  const cap = Math.min(ABSOLUTE_MAX_GRAPHICS, Math.max(0, maxGraphics));
  if (input.length > cap) {
    add('warning', 'GRAPHICS_BUDGET', `${input.length} graphics were planned and the budget is ${cap}. Extras were dropped.`);
  }
  const keptOverlap = (a: number, b: number) => segments.reduce((sum, s) => sum + Math.max(0, Math.min(b, s.end) - Math.max(a, s.start)), 0);
  const out: Graphic[] = [];
  for (const g of input.slice(0, cap)) {
    let a = clamp(g.start, 0, dur);
    let b = clamp(g.end, 0, dur);
    if (a > b) [a, b] = [b, a];
    if (b - a < 0.4 || keptOverlap(a, b) < 0.3) {
      add('warning', 'GRAPHIC_DROPPED', `Graphic "${g.id}" was outside the kept video and was dropped.`);
      continue;
    }
    const elements: GraphicElement[] = [];
    // Characters are illustrations: with that operation off they are stripped, with their children.
    const stripped = new Set<string>();
    if (!ops.illustrations) {
      for (const raw of g.elements) if (raw.type === 'character') stripped.add(raw.id);
      let grew = stripped.size > 0;
      while (grew) {
        grew = false;
        for (const raw of g.elements) {
          if (raw.parent && stripped.has(raw.parent) && !stripped.has(raw.id)) {
            stripped.add(raw.id);
            grew = true;
          }
        }
      }
      if (stripped.size) add('info', 'CHARACTER_DISABLED', `Character${stripped.size === 1 ? '' : 's'} in "${g.id}" ${stripped.size === 1 ? 'was' : 'were'} removed because illustrations are not part of this edit.`);
    }
    const ids = new Set(g.elements.filter((e) => !stripped.has(e.id)).map((e) => e.id));
    for (const raw of g.elements.filter((e) => !stripped.has(e.id)).slice(0, MAX_ELEMENTS)) {
      if (raw.parent && !ids.has(raw.parent)) {
        add('warning', 'GRAPHIC_ELEMENT_DROPPED', `Element "${raw.id}" referenced a missing parent and was dropped.`);
        continue;
      }
      let path = sanitizePath(raw.path);
      if (path && !parseSvgPath(path).ok) path = null;
      if (raw.path && !path) add('warning', 'GRAPHIC_PATH_REJECTED', `Element "${raw.id}" had an unsafe path and it was removed.`);
      if (raw.type === 'path' && !path) continue;
      const icon = raw.icon && ICONS.has(raw.icon) ? raw.icon : null;
      elements.push({
        ...raw,
        x: clamp(raw.x, -0.5, 1.5),
        y: clamp(raw.y, -0.5, 1.5),
        w: clamp(raw.w, 0, 2),
        h: clamp(raw.h, 0, 2),
        opacity: clamp(raw.opacity, 0, 1),
        fill: sanitizeColor(raw.fill),
        stroke: sanitizeColor(raw.stroke),
        path,
        icon,
        text: raw.text?.slice(0, 240) ?? null,
        fontSize: raw.type === 'text' || raw.type === 'math' ? Math.max(raw.text?.trim() ? 0.026 : 0, raw.fontSize) : raw.fontSize,
        strokeWidth: raw.stroke && raw.strokeWidth > 0 ? Math.max(0.006, raw.strokeWidth) : raw.strokeWidth,
        tracks: raw.tracks.slice(0, MAX_TRACKS).map((tr) => ({
          prop: tr.prop,
          keys: tr.keys
            .slice(0, MAX_KEYS)
            .map((k) => ({ t: clamp(k.t, 0, 1), v: k.v, ease: k.ease }))
            .sort((p, q) => p.t - q.t),
        })).filter((tr) => tr.keys.length > 0),
        // Phase 7 fields are kept (the spread above), with their keyed lists bounded and colors re-checked.
        ...(raw.poses ? { poses: keyList(raw.poses, 12) } : {}),
        ...(raw.expressions ? { expressions: keyList(raw.expressions, 12) } : {}),
        ...(raw.colors ? { colors: keyList(raw.colors, 8)!.filter((k) => /^#[0-9a-f]{6}$/i.test(sanitizeColor(k.fill) ?? '')) } : {}),
      });
    }
    if (!elements.length) continue;
    out.push({ ...g, start: round(a), end: round(b), color: sanitizeColor(g.color), elements, enabled: g.enabled !== false });
  }
  const fitted = fitGraphicsToSafeArea(out, frame);
  if (fitted.moved.length) add('info', 'LAYOUT_CAPTION_SAFE', `Moved graphic text out of the caption band: ${fitted.moved.slice(0, 8).join(', ')}.`);
  if (fitted.unresolved.length) add('warning', 'LAYOUT_CAPTION', `Graphic text still meets the caption band after the layout pass: ${fitted.unresolved.slice(0, 8).join(', ')}.`);
  if (frame.width > 1 && frame.height > 1) {
    for (const graphic of fitted.graphics) {
      for (const issue of diagnoseGraphic(graphic, { width: frame.width, height: frame.height, style: frame.style }).slice(0, 8)) {
        add(issue.severity === 'error' ? 'warning' : issue.severity, issue.code, `${graphic.id}${issue.elementId ? `/${issue.elementId}` : ''}: ${issue.actual}. Expected ${issue.expected}.`);
      }
    }
  }
  return fitted.graphics;
}

const MIN_SEGMENT_SEC = 0.25;
const MIN_OVERLAY_SEC = 0.6;
const DEFAULT_GRADE: Record<EditingStyle, ColorGrade> = { educational: 'contrast', cinematic: 'film', minimal: 'cool', energetic: 'vivid' };

/** True when the transcript contains real speech (not silence or whisper hallucinations on music). */
export function hasSpeech(transcript: TranscriptData): boolean {
  const words = transcript.words.filter((w) => w.text.trim());
  if (words.length < 2) return false;
  const conf = words.map((w) => w.confidence).filter((c): c is number => c !== null);
  if (!conf.length) return true;
  return conf.reduce((a, b) => a + b, 0) / conf.length >= 0.4;
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const round = (n: number) => Math.round(n * 1000) / 1000;

export function keptDuration(segments: Pick<AiSegment, 'start' | 'end'>[]): number {
  return segments.reduce((sum, s) => sum + Math.max(0, s.end - s.start), 0);
}

/**
 * Effective operations: settings "off" always wins, "on" always applies, "auto" follows the
 * plan (i.e. the user's prompt as interpreted by the AI). Capabilities are checked afterwards.
 */
export function resolveOperations(planOps: PlanOperations, settings: GenerationSettings): PlanOperations {
  const out = {} as PlanOperations;
  for (const id of OPERATION_IDS) {
    if (id === 'transcription') continue;
    const mode = settings.operations[id];
    out[id] = mode === 'off' ? false : mode === 'on' ? true : !!planOps[id];
  }
  return out;
}

/**
 * Validates an AI plan against the media, the settings and the operations the user allowed,
 * and repairs what can be repaired safely (clamping, merging, trimming, dropping content that
 * belongs to disabled operations). Anything unrecoverable is reported as an error.
 */
export function validateAndRepairPlan(
  input: AiEditPlan,
  media: MediaFacts,
  settings: GenerationSettings,
  opts: { instructions?: string } = {},
): ValidatedPlan & { transcript: TranscriptData } {
  const issues: ValidationIssue[] = [];
  const add = (level: ValidationIssue['level'], code: string, message: string) => issues.push({ level, code, message });
  const dur = media.durationSec;
  const words = media.transcript.words;
  const speech = hasSpeech(media.transcript);

  // Operations.
  const ops = resolveOperations(input.operations, settings);
  for (const id of Object.keys(ops) as (keyof PlanOperations)[]) {
    const mode = settings.operations[id];
    if (mode === 'off' && input.operations[id]) add('info', 'OP_FORCED_OFF', `${id} is turned off in settings and was not applied.`);
    if (mode === 'on' && !input.operations[id]) add('info', 'OP_FORCED_ON', `${id} is forced on in settings.`);
  }
  if (ops.captions && (!speech || settings.operations.transcription === 'off')) {
    ops.captions = false;
    add('warning', 'CAPTIONS_UNAVAILABLE', settings.operations.transcription === 'off' ? 'Captions need transcription, which is turned off.' : 'Captions were requested but no speech was found.');
  }
  if (ops.silenceRemoval && !media.hasAudio) {
    ops.silenceRemoval = false;
    add('info', 'SILENCE_UNAVAILABLE', 'The video has no audio, so silence removal does not apply.');
  }
  if (ops.reframe && settings.aspectRatio === 'source') {
    add('info', 'REFRAME_NOT_NEEDED', 'The output keeps the source aspect ratio, so no reframing is needed.');
  }

  // Segments (kept source ranges, chronological).
  let segments: AiSegment[];
  if (!ops.cuts) {
    if (input.segments.length && !(input.segments.length === 1 && input.segments[0].start <= 0.05 && input.segments[0].end >= dur - 0.05)) {
      add('info', 'CUTS_DISABLED', 'Cuts are not part of this edit; the original timeline is preserved.');
    }
    segments = [{ start: 0, end: round(dur), purpose: 'content' }];
  } else {
    const sorted = input.segments
      .map((s) => {
        let a = clamp(s.start, 0, dur);
        let b = clamp(s.end, 0, dur);
        if (a > b) [a, b] = [b, a];
        if (a !== s.start || b !== s.end) add('warning', 'SEGMENT_CLAMPED', `Segment ${s.start}–${s.end}s was outside the video and was clamped.`);
        return { ...s, start: round(a), end: round(b) };
      })
      .filter((s) => s.end - s.start >= MIN_SEGMENT_SEC)
      .sort((x, y) => x.start - y.start);
    segments = [];
    for (const s of sorted) {
      const last = segments[segments.length - 1];
      if (last && s.start <= last.end + 0.05) {
        if (s.start < last.end) add('info', 'SEGMENT_MERGED', `Overlapping segments around ${s.start.toFixed(1)}s were merged.`);
        last.end = Math.max(last.end, s.end);
      } else segments.push({ ...s });
    }
    if (!segments.length) {
      add('warning', 'NO_SEGMENTS', 'The plan kept nothing; the whole video is kept instead.');
      segments = [{ start: 0, end: round(dur), purpose: 'content' }];
    }
  }

  // Maximum duration: only enforceable by cutting.
  const maxDur = settings.maxDurationSec;
  let total = keptDuration(segments);
  if (maxDur && total > maxDur + 0.5) {
    if (!ops.cuts) {
      add('warning', 'DURATION_NOT_ENFORCED', `The video is ${total.toFixed(1)}s, above the ${maxDur}s limit, but cuts are not part of this edit so nothing was removed.`);
    } else {
      const trimmed: AiSegment[] = [];
      let acc = 0;
      for (const s of segments) {
        const len = s.end - s.start;
        if (acc + len <= maxDur) {
          trimmed.push(s);
          acc += len;
          continue;
        }
        let end = s.start + (maxDur - acc);
        const inside = words.find((w) => w.start < end && w.end > end);
        if (inside) end = inside.start;
        if (end - s.start >= MIN_SEGMENT_SEC) trimmed.push({ ...s, end: round(end) });
        break;
      }
      add('warning', 'DURATION_TRIMMED', `Kept content was ${total.toFixed(1)}s, above the ${maxDur}s limit; the end was trimmed.`);
      segments = trimmed;
      total = keptDuration(segments);
    }
  }

  const keptOverlap = (a: number, b: number) => segments.reduce((sum, s) => sum + Math.max(0, Math.min(b, s.end) - Math.max(a, s.start)), 0);
  const inKept = (t: number) => segments.some((s) => t >= s.start && t <= s.end);
  const firstKeptAtOrAfter = (t: number) => {
    const s = segments.find((x) => x.end > t);
    return s ? Math.max(t, s.start) : null;
  };

  // Overlays (animations + illustrations).
  const overlays: AiOverlay[] = [];
  for (const o of [...input.overlays].sort((a, b) => a.start - b.start)) {
    const illustration = o.type === 'illustration';
    if (illustration ? !ops.illustrations : !ops.animations) continue;
    let a = clamp(o.start, 0, dur);
    let b = clamp(o.end, 0, dur);
    if (a > b) [a, b] = [b, a];
    const headline = o.headline.trim();
    const icon = ops.illustrations ? o.icon : null;
    if (!headline && !(o.type === 'stat' && o.value) && !(illustration && icon)) {
      add('warning', 'OVERLAY_EMPTY', `A ${o.type} overlay had no content and was dropped.`);
      continue;
    }
    if (illustration && !icon) {
      add('warning', 'OVERLAY_EMPTY', `Illustration "${headline.slice(0, 40)}" had no icon and was dropped.`);
      continue;
    }
    const startKept = firstKeptAtOrAfter(a);
    if (startKept === null || keptOverlap(startKept, Math.max(b, startKept + MIN_OVERLAY_SEC)) < 0.3) {
      add('warning', 'OVERLAY_DROPPED', `Overlay "${headline.slice(0, 40)}" referenced removed content and was dropped.`);
      continue;
    }
    a = startKept;
    if (b - a < MIN_OVERLAY_SEC) b = a + MIN_OVERLAY_SEC;
    const prev = overlays[overlays.length - 1];
    if (prev && a < prev.end) {
      if (a - prev.start >= 1) {
        prev.end = round(a - 0.05);
        add('info', 'OVERLAY_SHORTENED', `Overlay "${prev.headline.slice(0, 40)}" was shortened to avoid overlapping the next one.`);
      } else {
        add('warning', 'OVERLAY_OVERLAP', `Overlay "${headline.slice(0, 40)}" overlapped another overlay and was dropped.`);
        continue;
      }
    }
    overlays.push({
      ...o,
      start: round(a),
      end: round(b),
      headline,
      subtext: o.subtext?.trim() || null,
      items: o.type === 'bulletList' ? o.items.map((x) => x.trim()).filter(Boolean).slice(0, 6) : [],
      value: o.value?.trim() || null,
      icon,
    });
  }
  if (input.overlays.length && !overlays.length && (ops.animations || ops.illustrations)) add('info', 'NO_OVERLAYS', 'No overlays remained after validation.');

  // Zooms.
  const zooms = ops.zooms
    ? input.zooms
        .filter((z) => z.at >= 0 && z.at < dur && inKept(z.at))
        .sort((a, b) => a.at - b.at)
        .filter((z, k, arr) => k === 0 || z.at - arr[k - 1].at >= 1)
        .map((z) => ({ ...z, at: round(z.at), focus: { x: clamp(z.focus.x, 0, 1), y: clamp(z.focus.y, 0, 1) } }))
    : [];

  // Transitions.
  let transition = ops.transitions ? input.transition : { style: 'none' as const, fadeInOut: false };
  if (ops.transitions && transition.style === 'none' && !transition.fadeInOut) {
    transition = { style: 'fade', fadeInOut: true };
    add('info', 'TRANSITION_DEFAULTED', 'Transitions are enabled; defaulted to soft fades.');
  }

  // Sound effects.
  let soundEffects = ops.soundEffects
    ? input.soundEffects
        .filter((s) => s.at >= 0 && s.at < dur && inKept(s.at))
        .sort((a, b) => a.at - b.at)
        .filter((s, k, arr) => k === 0 || s.at - arr[k - 1].at >= 0.15)
        .map((s) => ({ ...s, at: round(s.at) }))
    : [];
  if (ops.soundEffects && !soundEffects.length && overlays.length) {
    soundEffects = overlays.slice(0, 12).map((o) => ({ at: o.start, kind: 'pop' as const }));
    add('info', 'SFX_DEFAULTED', 'Sound effects are enabled; added accents on overlay entrances.');
  }

  const corrections = applyTranscriptCorrections(media.transcript, input.corrections ?? [], input.highlightWords, {
    fromScript: !!settings.originalScript?.trim(),
  });
  const rejected = corrections.records.filter((r) => r.status === 'rejected').length;
  const pending = corrections.records.filter((r) => r.status === 'pending').length;
  if (corrections.applied || rejected || pending) {
    add('info', 'TRANSCRIPT_CORRECTED', `Applied ${corrections.applied} transcript correction${corrections.applied === 1 ? '' : 's'}${pending ? `, ${pending} left pending` : ''}${rejected ? `, ${rejected} rejected` : ''}.`);
  }
  const correctedWords = corrections.transcript.words;
  const highlightWords = ops.captions
    ? [...new Set(corrections.highlightWords.filter((i) => i >= 0 && i < correctedWords.length && inKept(correctedWords[i].start)))].sort((a, b) => a - b)
    : [];

  // Music and color.
  let musicMood = ops.music ? input.musicMood : 'none';
  if (ops.music && musicMood === 'none') {
    musicMood = 'calm';
    add('info', 'MUSIC_DEFAULTED', 'Music is enabled; defaulted mood to calm.');
  }
  let colorGrade = ops.color ? input.colorGrade : 'none';
  if (ops.color && colorGrade === 'none') colorGrade = DEFAULT_GRADE[settings.style];

  const reframeFocus = ops.reframe ? { x: clamp(input.reframeFocus.x, 0, 1), y: clamp(input.reframeFocus.y, 0, 1) } : { x: 0.5, y: 0.5 };
  let language = input.language;
  if (speech && language !== media.transcript.language) {
    add('info', 'LANGUAGE_FIXED', `Plan language "${language}" did not match the speech; using "${media.transcript.language}".`);
    language = media.transcript.language;
  }
  if (total < 1) add('error', 'TOO_SHORT', `The edit is only ${total.toFixed(1)}s long.`);

  if (!ops.speed && segments.some((s) => s.speed && Math.abs(s.speed - 1) > 0.01)) {
    add('info', 'SPEED_DISABLED', 'Playback speed is not part of this edit; the original pace is kept.');
  }
  segments = segments.map((s) => {
    if (!ops.speed || !s.speed || Math.abs(s.speed - 1) < 0.01) {
      const { speed: _speed, ...rest } = s;
      return rest;
    }
    return { ...s, speed: round(clamp(s.speed, 0.25, 4)) };
  });

  let layout = ops.layouts ? input.layout ?? 'single' : 'single';
  if (!ops.layouts && input.layout && input.layout !== 'single') {
    layout = 'single';
    add('info', 'LAYOUT_DISABLED', 'Split screen and picture-in-picture are not part of this edit.');
  }

  const budget = resolveAnimationBudget(settings, {
    durationSec: dur,
    instructions: opts.instructions ?? '',
    graphicsEnabled: !!(ops.animations || ops.illustrations),
  });
  // Graphics are laid out in the output frame (aspect ratio applied), against this style's footage captions.
  const out = media.width && media.height ? outputDimensions(settings.aspectRatio, media.width, media.height) : { width: 0, height: 0 };
  const graphics = repairGraphics(
    input.graphics ?? [],
    { animations: !!ops.animations, illustrations: !!ops.illustrations },
    budget.maxGraphics,
    segments,
    dur,
    { width: out.width, height: out.height, captions: ops.captions, style: settings.style, plate: false },
    add,
  );

  const plan: AiEditPlan = {
    ...input,
    title: input.title.trim() || 'Untitled video',
    language,
    operations: ops,
    segments,
    reframeFocus,
    overlays,
    layout,
    graphics,
    corrections: input.corrections ?? [],
    zooms,
    transition,
    soundEffects,
    progressBar: ops.animations && input.progressBar,
    highlightWords,
    musicMood,
    colorGrade,
  };
  return {
    plan,
    transcript: corrections.transcript,
    report: {
      valid: !issues.some((i) => i.level === 'error'),
      issues,
      keptDurationSec: Math.round(total * 100) / 100,
      sourceDurationSec: dur,
      applied: ops,
    },
  };
}
