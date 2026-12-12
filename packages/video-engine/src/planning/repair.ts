import { captionBandClear } from './review-samples';
import { ABSOLUTE_MAX_GRAPHICS, parseLink, type AiEditPlan, type Graphic, type GraphicElement, type RepairOp, type RepairPatch, type RepairPatchWire, type ReviewFinding, type TranscriptData } from '@vf/contracts';

export type RepairApplyResult = { ok: true; plan: AiEditPlan } | { ok: false; error: string };

function clonePlan(plan: AiEditPlan): AiEditPlan {
  return structuredClone(plan);
}

function findGraphic(plan: AiEditPlan, id: string): Graphic | undefined {
  return plan.graphics.find((g) => g.id === id);
}

function replaceElements(graphic: Graphic, incoming: GraphicElement[]): Graphic {
  const byId = new Map(incoming.map((e) => [e.id, e]));
  const seen = new Set<string>();
  const elements = graphic.elements.map((e) => {
    const next = byId.get(e.id);
    if (!next) return e;
    seen.add(e.id);
    return next;
  });
  for (const e of incoming) {
    if (!seen.has(e.id)) elements.push(e);
  }
  return { ...graphic, elements };
}

/**
 * Applies a repair patch to a copy of the plan.
 * Rejects the whole patch when an operation names a missing graphic, exceeds the budget,
 * or would erase caption text. The input plan is left unchanged.
 */
function need<T>(value: T | null, label: string): T {
  if (value === null) throw new Error(`${label} is missing.`);
  return value;
}

/** Narrows the flat model patch into the operations the applier understands. */
export function normalizeRepairPatch(raw: RepairPatchWire): { ok: true; patch: RepairPatch } | { ok: false; error: string } {
  const operations: RepairOp[] = [];
  try {
    for (const op of raw.operations.slice(0, 8)) {
      if (op.op === 'addGraphic') {
        operations.push({ op: 'addGraphic', graphic: need(op.graphic, 'graphic') });
      } else if (op.op === 'correctCaption') {
        operations.push({
          op: 'correctCaption',
          startWord: need(op.startWord, 'startWord'),
          endWord: need(op.endWord, 'endWord'),
          text: need(op.text, 'text'),
          confidence: need(op.confidence, 'confidence'),
          reason: need(op.reason, 'reason') ?? '',
        });
      } else if (op.op === 'removeGraphic') {
        operations.push({ op: 'removeGraphic', graphicId: need(op.graphicId, 'graphicId') });
      } else if (op.op === 'adjustTiming') {
        operations.push({ op: 'adjustTiming', graphicId: need(op.graphicId, 'graphicId'), start: need(op.start, 'start'), end: need(op.end, 'end') });
      } else if (op.op === 'adjustLayout') {
        operations.push({
          op: 'adjustLayout',
          graphicId: need(op.graphicId, 'graphicId'),
          background: op.background,
          nudges: op.nudges ?? [],
        });
      } else if (op.op === 'updateElements') {
        operations.push({ op: 'updateElements', graphicId: need(op.graphicId, 'graphicId'), elements: need(op.elements, 'elements') });
      } else {
        operations.push({ op: op.op, graphicId: need(op.graphicId, 'graphicId'), graphic: need(op.graphic, 'graphic') });
      }
    }
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
  if (!operations.length) return { ok: false, error: 'The repair patch has no operations.' };
  const parsed = { summary: raw.summary.replace(/\s+/g, ' ').trim().slice(0, 400) || 'Localized repair.', operations };
  return { ok: true, patch: parsed };
}

export function applyRepairPatch(plan: AiEditPlan, patch: RepairPatch, maxGraphics: number): RepairApplyResult {
  const cap = Math.min(ABSOLUTE_MAX_GRAPHICS, Math.max(0, maxGraphics));
  const next = clonePlan(plan);
  for (const op of patch.operations) {
    if (op.op === 'addGraphic') {
      if (next.graphics.length + 1 > cap) return { ok: false, error: `Adding "${op.graphic.id}" would exceed the animation budget of ${cap}.` };
      if (next.graphics.some((g) => g.id === op.graphic.id)) return { ok: false, error: `Graphic "${op.graphic.id}" already exists.` };
      next.graphics.push(op.graphic);
      continue;
    }
    if (op.op === 'correctCaption') {
      if (!op.text.some((t) => t.trim())) return { ok: false, error: 'A caption correction cannot be empty.' };
      next.corrections = [
        ...(next.corrections ?? []),
        { startWord: op.startWord, endWord: op.endWord, text: op.text, confidence: op.confidence, reason: op.reason },
      ];
      continue;
    }
    const current = findGraphic(next, op.graphicId);
    if (!current) return { ok: false, error: `Graphic "${op.graphicId}" is not in the plan.` };
    if (op.op === 'removeGraphic') {
      next.graphics = next.graphics.filter((g) => g.id !== op.graphicId);
      continue;
    }
    if (op.op === 'adjustTiming') {
      current.start = op.start;
      current.end = op.end;
      continue;
    }
    if (op.op === 'adjustLayout') {
      if (op.background) current.background = op.background;
      for (const nudge of op.nudges) {
        const el = current.elements.find((e) => e.id === nudge.elementId);
        if (!el) return { ok: false, error: `Element "${nudge.elementId}" is not in graphic "${op.graphicId}".` };
        if (nudge.x !== null) el.x = nudge.x;
        if (nudge.y !== null) el.y = nudge.y;
        if (nudge.scale !== null && nudge.scale > 0) {
          el.w *= nudge.scale;
          el.h *= nudge.scale;
          if (el.fontSize > 0) el.fontSize = Math.max(0.026, el.fontSize * nudge.scale);
        }
      }
      continue;
    }
    if (op.op === 'updateElements') {
      const missing = op.elements.filter((e) => e.parent && !current.elements.some((x) => x.id === e.parent) && !op.elements.some((x) => x.id === e.parent));
      if (missing.length) return { ok: false, error: `Element "${missing[0].id}" points at a missing parent.` };
      const index = next.graphics.findIndex((g) => g.id === op.graphicId);
      next.graphics[index] = replaceElements(current, op.elements);
      continue;
    }
    const replacement = { ...op.graphic, id: op.graphicId };
    if (next.graphics.some((g) => g.id === replacement.id && g !== current)) {
      return { ok: false, error: `Graphic id "${replacement.id}" would be duplicated.` };
    }
    const index = next.graphics.findIndex((g) => g.id === op.graphicId);
    next.graphics[index] = replacement;
  }
  if (next.graphics.length > cap) return { ok: false, error: `The repaired plan has ${next.graphics.length} graphics and the budget is ${cap}.` };
  return { ok: true, plan: next };
}

/** A graphic's real place on the timeline, in seconds. */
export interface GraphicWindow {
  id: string;
  startSec: number;
  endSec: number;
}

function windowOf(g: Graphic, windows?: GraphicWindow[]): { start: number; end: number } {
  const w = windows?.find((item) => item.id === g.id);
  return w ? { start: w.startSec, end: w.endSec } : { start: g.start, end: g.end };
}

function graphicMatches(g: Graphic, finding: ReviewFinding, windows?: GraphicWindow[]): boolean {
  const id = finding.targetId || finding.sceneId;
  if (id && (g.id === id || g.label === id)) return true;
  if (id && windows?.length) return false;
  if (finding.timestampSec === null) return false;
  return inWindow(finding.timestampSec, windowOf(g, windows), !!windows?.length);
}

/** Real timeline windows are exact and half-open. Plan times are approximate, so they get slack. */
function inWindow(t: number, w: { start: number; end: number }, exact: boolean): boolean {
  return exact ? t >= w.start && t < w.end : t >= w.start - 0.4 && t <= w.end + 0.4;
}

/** Graphics a finding points at: by id or label, otherwise by its timestamp inside a window. */
export function findingGraphicIds(graphics: Graphic[], finding: ReviewFinding, windows?: GraphicWindow[]): string[] {
  const id = finding.targetId || finding.sceneId;
  const named = graphics.filter((g) => id && (g.id === id || g.label === id));
  if (named.length) return named.map((g) => g.id);
  if (finding.timestampSec === null) return [];
  return graphics
    .filter((g) => inWindow(finding.timestampSec!, windowOf(g, windows), !!windows?.length))
    .map((g) => g.id);
}

/** Graph index for a repair prompt, with real timeline windows when they are known. */
export function repairIndex(graphics: Graphic[], windows?: GraphicWindow[]): string {
  return graphics
    .map((g) => {
      const w = windowOf(g, windows);
      return `${g.id} ${w.start.toFixed(1)}–${w.end.toFixed(1)}s ${g.background}${g.enabled === false ? ' disabled' : ''}`;
    })
    .join('\n');
}

/** Graphics and transcript lines a localized repair needs. Unaffected scenes are listed by id only. */
export function repairContext(plan: AiEditPlan, findings: ReviewFinding[], transcript: TranscriptData, windows?: GraphicWindow[]): {
  graphics: Graphic[];
  index: string;
  excerpt: string;
} {
  const picked = plan.graphics.filter((g) => findings.some((f) => graphicMatches(g, f, windows)));
  const graphics = picked.length ? picked : [];
  const index = repairIndex(plan.graphics, windows);
  const times = findings.map((f) => f.timestampSec).filter((t): t is number => t !== null);
  const words = transcript.words.filter((w) => {
    if (findings.some((f) => f.wordIndex !== null && Math.abs(w.i - (f.wordIndex ?? -1)) <= 6)) return true;
    if (!times.length) return false;
    return times.some((t) => w.start >= t - 4 && w.end <= t + 6);
  });
  const excerpt = words.map((w) => `[${w.i}@${w.start.toFixed(1)}]${w.text}`).join(' ');
  return { graphics, index, excerpt };
}

// ── Compact scene digest ─────────────────────────────────────────────────────

/** Element fields left out of the digest when they hold these values. */
const ELEMENT_DEFAULTS: Record<string, unknown> = {
  parent: null,
  rotation: 0,
  opacity: 1,
  fill: null,
  stroke: null,
  strokeWidth: 0,
  radius: 0,
  text: null,
  icon: null,
  path: null,
  clip: false,
  values: [],
  labels: [],
  seed: 0,
  tracks: [],
  link: null,
  anchors: null,
  dash: 0,
  asset: null,
  dir: 'auto',
};

/** How to read the digest. Sent with it so the model can restore omitted fields. */
export const REPAIR_DIGEST_LEGEND =
  'Each scene lists `window` (timeline seconds) and only the elements the findings need, with their parents and link targets. ' +
  'Omitted element fields hold their defaults: parent null, rotation 0, opacity 1, fill null, stroke null, strokeWidth 0, radius 0, text null, ' +
  'icon null, path null, clip false, values [], labels [], seed 0, tracks [], link null, anchors null, dash 0, asset null, dir "auto". ' +
  '`otherElementIds` lists elements that exist but are not shown. Do not remove, rename or replace them. Edit shown elements with `updateElements` or `adjustLayout`.';

const round3 = (n: number) => Math.round(n * 1000) / 1000;

function compactValue(value: unknown): unknown {
  if (typeof value === 'number') return Number.isFinite(value) ? round3(value) : 0;
  if (Array.isArray(value)) return value.map(compactValue);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, inner] of Object.entries(value as Record<string, unknown>)) {
      if (inner === null || inner === undefined) continue;
      out[key] = compactValue(inner);
    }
    return out;
  }
  return value;
}

function sameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** One element without null, empty or default fields, numbers rounded to 0.001. */
export function compactElement(el: GraphicElement): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(el as Record<string, unknown>)) {
    if (value === null || value === undefined) continue;
    if (Array.isArray(value) && value.length === 0) continue;
    if (key in ELEMENT_DEFAULTS && sameJson(value, ELEMENT_DEFAULTS[key])) continue;
    if (key === 'fontSize' && !el.text) continue;
    if ((key === 'weight' || key === 'align') && !el.text) continue;
    out[key] = compactValue(value);
  }
  return out;
}

function linkTargets(el: GraphicElement): string[] {
  const parsed = parseLink(el.link);
  if (!parsed.ok || !parsed.link) return [];
  const link = parsed.link;
  if (link.kind === 'connect') return [link.from, link.to];
  return [link.target];
}

/** The focus elements plus every parent, link target and attached label they need to make sense. */
function elementClosure(graphic: Graphic, focus: Set<string>): Set<string> {
  const byId = new Map(graphic.elements.map((e) => [e.id, e]));
  const keep = new Set<string>([...focus].filter((id) => byId.has(id)));
  for (const el of graphic.elements) {
    if (keep.has(el.id)) continue;
    if (linkTargets(el).some((id) => focus.has(id))) keep.add(el.id);
  }
  let grew = true;
  while (grew) {
    grew = false;
    for (const id of [...keep]) {
      const el = byId.get(id);
      if (!el) continue;
      for (const next of [el.parent, ...linkTargets(el)]) {
        if (next && byId.has(next) && !keep.has(next)) {
          keep.add(next);
          grew = true;
        }
      }
    }
  }
  return keep;
}

export interface RepairDigest {
  /** Always valid JSON: an array of scene objects. */
  json: string;
  /** Scenes included, in prompt order. */
  graphicIds: string[];
  /** Scenes the findings target that did not fit the budget. */
  omitted: string[];
  /** Included scenes that show only some of their elements. */
  partial: string[];
  chars: number;
}

const SEVERITY_RANK: Record<string, number> = { error: 0, warning: 1, info: 2 };

/**
 * A compact, budgeted view of the scenes a repair may change. Replaces truncated plan JSON:
 * whole scenes or elements are dropped to fit, so the result always parses.
 */
export function repairDigest(
  graphics: Graphic[],
  findings: ReviewFinding[],
  opts: { budgetChars?: number; windows?: GraphicWindow[] } = {},
): RepairDigest {
  const budget = Math.max(200, opts.budgetChars ?? 12_000);
  const order: string[] = [];
  const focus = new Map<string, Set<string>>();
  const whole = new Set<string>();
  const ranked = findings
    .map((finding, index) => ({ finding, index }))
    .sort((a, b) => (SEVERITY_RANK[a.finding.severity] ?? 3) - (SEVERITY_RANK[b.finding.severity] ?? 3) || a.index - b.index);
  for (const { finding } of ranked) {
    for (const id of findingGraphicIds(graphics, finding, opts.windows)) {
      if (!order.includes(id)) order.push(id);
      const graphic = graphics.find((g) => g.id === id)!;
      const set = focus.get(id) ?? new Set<string>();
      if (finding.elementId && graphic.elements.some((e) => e.id === finding.elementId)) set.add(finding.elementId);
      else whole.add(id);
      focus.set(id, set);
    }
  }
  const scenes: Record<string, unknown>[] = [];
  const included: string[] = [];
  const omitted: string[] = [];
  const partial: string[] = [];
  const size = () => JSON.stringify(scenes).length;
  for (const id of order) {
    const graphic = graphics.find((g) => g.id === id)!;
    const w = windowOf(graphic, opts.windows);
    const wanted = whole.has(id) ? new Set(graphic.elements.map((e) => e.id)) : elementClosure(graphic, focus.get(id)!);
    const shell = (ids: Set<string>) => {
      const shown = graphic.elements.filter((e) => ids.has(e.id));
      const others = graphic.elements.filter((e) => !ids.has(e.id)).map((e) => e.id);
      return compactValue({
        id: graphic.id,
        label: graphic.label ?? null,
        window: [round3(w.start), round3(w.end)],
        background: graphic.background,
        color: graphic.color,
        look: graphic.look ?? null,
        fidelity: graphic.fidelity ?? null,
        elements: shown.map(compactElement),
        otherElementIds: others.length ? others : null,
      }) as Record<string, unknown>;
    };
    let candidate = shell(wanted);
    scenes.push(candidate);
    if (size() <= budget) {
      included.push(id);
      if (wanted.size < graphic.elements.length) partial.push(id);
      continue;
    }
    scenes.pop();
    // Too large: keep the explicitly named elements and their closure, then a prefix that fits.
    const core = whole.has(id) ? new Set<string>() : elementClosure(graphic, focus.get(id)!);
    const keep = new Set(core);
    candidate = shell(keep);
    scenes.push(candidate);
    if (size() > budget) {
      scenes.pop();
      omitted.push(id);
      continue;
    }
    for (const el of graphic.elements) {
      if (keep.has(el.id) || !wanted.has(el.id)) continue;
      const trial = new Set(elementClosure(graphic, new Set([...keep, el.id])));
      scenes[scenes.length - 1] = shell(trial);
      if (size() <= budget) {
        for (const next of trial) keep.add(next);
      } else {
        scenes[scenes.length - 1] = shell(keep);
      }
    }
    if (!keep.size) {
      scenes.pop();
      omitted.push(id);
      continue;
    }
    scenes[scenes.length - 1] = shell(keep);
    included.push(id);
    partial.push(id);
  }
  const json = JSON.stringify(scenes);
  return { json, graphicIds: included, omitted, partial, chars: json.length };
}

/** Findings about pacing or sync. A plan edit cannot fix them where scene windows follow the narration. */
export function isTimingFinding(finding: Pick<ReviewFinding, 'targetKind' | 'description' | 'suggestedCorrection'>): boolean {
  if (finding.targetKind === 'interval') return true;
  const text = `${finding.description} ${finding.suggestedCorrection}`;
  return /\b(out of sync|in sync|sync(?:hroni[sz]ed|hroni[sz]ation)?|timing|lags?|lagging|too (?:early|late|fast|slow)|cuts? (?:early|late)|pacing|narration ends|before the narration|after the narration)\b/i.test(text);
}

/**
 * Drops operations a flow cannot honor. `adjustTiming` is a no-op where scene windows come
 * from the narration, and whole-scene replacement is unsafe when the model saw only part of a scene.
 */
export function restrictRepairPatch(
  patch: RepairPatch,
  opts: { allowTiming: boolean; replaceable: Set<string>; allowCaptionCorrections?: boolean },
): { patch: RepairPatch | null; dropped: string[] } {
  const dropped: string[] = [];
  const operations = patch.operations.filter((op) => {
    if (op.op === 'adjustTiming' && !opts.allowTiming) {
      dropped.push(`adjustTiming ${op.graphicId}: scene timing follows the narration`);
      return false;
    }
    if ((op.op === 'updateGraphic' || op.op === 'replaceGraphic') && !opts.replaceable.has(op.graphicId)) {
      dropped.push(`${op.op} ${op.graphicId}: the whole scene was not shown, so it cannot be replaced`);
      return false;
    }
    if (op.op === 'correctCaption' && opts.allowCaptionCorrections === false) {
      dropped.push('correctCaption: captions follow the scene script');
      return false;
    }
    return true;
  });
  return { patch: operations.length ? { ...patch, operations } : null, dropped };
}

/** Findings about placement, overlap or the caption band. */
export function isLayoutFinding(finding: Pick<ReviewFinding, 'targetKind' | 'description' | 'suggestedCorrection'>): boolean {
  return finding.targetKind === 'layout' || finding.targetKind === 'caption' || /overlap|caption|obscur|collision|band|cover/i.test(`${finding.description} ${finding.suggestedCorrection}`);
}

/**
 * Findings the caption-band fit really handled. A finding is dropped from the repair only when it
 * names the element the fit moved, in the graphic it moved, is about layout, and the moved element
 * no longer reaches the caption band at any sampled moment. `moved` holds `graphic:element` ids.
 */
export function suppressedByFit(
  findings: (ReviewFinding & { id: string })[],
  moved: string[],
  fittedGraphics: Graphic[],
  windows: GraphicWindow[] | undefined,
  frame: { width: number; height: number },
): Set<string> {
  const out = new Set<string>();
  if (!moved.length) return out;
  for (const finding of findings) {
    if (!finding.elementId || !isLayoutFinding(finding)) continue;
    const targets = findingGraphicIds(fittedGraphics, finding, windows);
    if (targets.length !== 1) continue;
    const graphicId = targets[0]!;
    if (!moved.includes(`${graphicId}:${finding.elementId}`)) continue;
    const graphic = fittedGraphics.find((g) => g.id === graphicId);
    if (graphic && captionBandClear(graphic, finding.elementId, frame)) out.add(finding.id);
  }
  return out;
}
