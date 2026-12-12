import { graphicLook, type CaptionAnchor, type DeterministicIssue, type Graphic, type GraphicElement, type StudioPlan, type Timeline, type TimelineGraphic } from '@vf/contracts';
import { diagnoseGraphic } from '../planning/motion-diagnostics';
import { importanceOf, type Collision, type CollisionKind, type Importance, type Ink, type LayoutFrame, type Sample } from './collisions';
import { applyLayoutOps, correctLayout, type CorrectionOptions, type LayoutOp } from './corrections';

/**
 * Compose-time preflight (zero AI): collision detection and the correction ladder, motion
 * diagnostics, text contrast, and blank or disappearing content. The corrected timeline is what gets
 * stored and rendered; the remaining issues are written next to it (`preflight.json`) for review.
 */

export interface CollisionCounts {
  total: number;
  /** Caption collisions of critical content (text, labels, subjects, arrowheads). */
  captionCritical: number;
  captionImportant: number;
  byKind: Partial<Record<CollisionKind, number>>;
}

export interface PreflightReport {
  graphics: number;
  pages: number;
  anchors: Record<CaptionAnchor, number>;
  before: CollisionCounts;
  after: CollisionCounts;
  ops: LayoutOp[];
  unresolved: { graphicId: string; elementId: string; otherId: string | null; kind: CollisionKind; importance: Importance; fromSec: number; toSec: number; overlapPx: number; pages: number[] }[];
}

export interface PreflightResult {
  /** The plan with the same geometry corrections (null when no plan was given). */
  plan: StudioPlan | null;
  timeline: Timeline;
  issues: DeterministicIssue[];
  report: PreflightReport;
}

export interface PreflightOptions extends CorrectionOptions {}

const round2 = (n: number) => Math.round(n * 100) / 100;

export function countCollisions(list: Collision[]): CollisionCounts {
  const byKind: Partial<Record<CollisionKind, number>> = {};
  for (const c of list) byKind[c.kind] = (byKind[c.kind] ?? 0) + 1;
  return {
    total: list.length,
    captionCritical: list.filter((c) => c.kind === 'caption' && c.importance === 'critical').length,
    captionImportant: list.filter((c) => c.kind === 'caption' && c.importance === 'important').length,
    byKind,
  };
}

// ---------------------------------------------------------------------------------------------
// Colour

type RGB = [number, number, number];

const NAMED: Record<string, RGB> = { white: [255, 255, 255], black: [0, 0, 0], transparent: [0, 0, 0] };

/** First colour of a paint (hex, rgb(), a few names, or the first stop of linear()/radial()). */
export function paintRgb(value: string | null | undefined): RGB | null {
  if (!value) return null;
  const v = value.trim().toLowerCase();
  const hex = /#([0-9a-f]{6}|[0-9a-f]{3})\b/.exec(v);
  if (hex) {
    const h = hex[1]!;
    const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
    return [parseInt(full.slice(0, 2), 16), parseInt(full.slice(2, 4), 16), parseInt(full.slice(4, 6), 16)];
  }
  const rgb = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/.exec(v);
  if (rgb) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
  return NAMED[v] ?? null;
}

function luminance([r, g, b]: RGB): number {
  const ch = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b);
}

/** WCAG contrast ratio (1..21). */
export function contrastRatio(a: RGB, b: RGB): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

function mix(top: RGB, under: RGB, alpha: number): RGB {
  const a = Math.min(1, Math.max(0, alpha));
  return [top[0] * a + under[0] * (1 - a), top[1] * a + under[1] * (1 - a), top[2] * a + under[2] * (1 - a)];
}

/** Paint order: roots in array order, each followed by its descendants (DOM nesting in graphics.tsx). */
function paintOrder(elements: GraphicElement[]): Map<string, number> {
  const order = new Map<string, number>();
  const ids = new Set(elements.map((e) => e.id));
  const visit = (el: GraphicElement) => {
    if (order.has(el.id)) return;
    order.set(el.id, order.size);
    for (const kid of elements) if (kid.parent === el.id) visit(kid);
  };
  for (const el of elements) if (!el.parent || !ids.has(el.parent)) visit(el);
  return order;
}

const FILLED = new Set(['rect', 'ellipse', 'object', 'icon', 'chart', 'path', 'character']);

function contrastIssues(graphic: TimelineGraphic, samples: Sample[], frame: LayoutFrame, fps: number): DeterministicIssue[] {
  const look = graphicLook(graphic.look);
  const ink = paintRgb(look?.ink ?? frame.preset.palette.text) ?? [255, 255, 255];
  const accent = frame.preset.palette.accent;
  const base: RGB | null = graphic.stage
    ? null
    : graphic.background === 'solid'
      ? paintRgb(graphic.color) ?? paintRgb(look?.background ?? '#0b1220')
      : null;
  const order = paintOrder(graphic.elements);
  const byId = new Map(graphic.elements.map((e) => [e.id, e]));
  const frameMin = Math.min(frame.width, frame.height);
  const issues: DeterministicIssue[] = [];
  for (const el of graphic.elements) {
    if ((el.type !== 'text' && el.type !== 'math') || !el.text?.trim()) continue;
    // The settled moment: the last sample where the text is at (nearly) its fullest opacity.
    let best: { sample: Sample; ink: Ink } | null = null;
    for (const s of samples) {
      const found = s.inks.find((i) => i.id === el.id);
      if (found && (!best || found.opacity >= best.ink.opacity - 0.02)) best = { sample: s, ink: found };
    }
    if (!best || !best.ink.text) continue;
    const cx = best.ink.box.x + best.ink.box.w / 2;
    const cy = best.ink.box.y + best.ink.box.h / 2;
    const mine = order.get(el.id) ?? 0;
    const under = best.sample.inks
      .filter((i) => i.part === 'body' && !i.text && FILLED.has(i.type) && (order.get(i.id) ?? 0) < mine)
      .filter((i) => cx >= i.box.x && cx <= i.box.x + i.box.w && cy >= i.box.y && cy <= i.box.y + i.box.h)
      .sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
    let bg: RGB | null = base;
    for (const layer of under) {
      const shape = byId.get(layer.id)!;
      if (!shape.fill && shape.stroke) continue; // outline only
      if (shape.type === 'path' && !shape.fill) continue;
      const color = paintRgb(shape.fill ?? accent);
      if (!color) continue;
      bg = bg ? mix(color, bg, layer.opacity) : layer.opacity >= 0.9 ? color : null;
    }
    if (!bg) continue;
    const fg = paintRgb(el.fill) ?? ink;
    const ratio = contrastRatio(fg, bg);
    const px = best.ink.text.fontPx;
    const large = px >= 0.035 * frameMin || (el.weight >= 700 && px >= 0.028 * frameMin);
    const need = large ? 3 : 4.5;
    if (ratio >= need) continue;
    const sec = best.sample.frame / fps;
    issues.push({
      code: 'LOW_CONTRAST',
      graphicId: graphic.id,
      elementId: el.id,
      fromSec: round2(graphic.fromFrame / fps),
      toSec: round2(Math.max(sec, (graphic.fromFrame + graphic.durationInFrames) / fps)),
      message: `Text "${el.text.slice(0, 40)}" has contrast ${ratio.toFixed(1)}:1 against its background (needs ${need}:1 for ${large ? 'large' : 'small'} text).`,
      severity: ratio < 1.5 ? 'error' : 'warning',
    });
  }
  return issues;
}

// ---------------------------------------------------------------------------------------------
// Blank and disappearing content

function visibilityIssues(graphic: TimelineGraphic, samples: Sample[], fps: number): DeterministicIssue[] {
  const issues: DeterministicIssue[] = [];
  if (!samples.length) return issues;
  const start = graphic.fromFrame / fps;
  const end = (graphic.fromFrame + graphic.durationInFrames) / fps;
  // Weight each sample by the frames it stands for, so extra keyframe samples do not skew the share.
  const weight = samples.map((s, i) => {
    const prev = i > 0 ? samples[i - 1]!.local : s.local;
    const next = i < samples.length - 1 ? samples[i + 1]!.local : s.local + 1;
    return Math.max(0.5, (next - prev) / 2);
  });
  const total = weight.reduce((a, b) => a + b, 0);
  for (const el of graphic.elements) {
    if (importanceOf(el) !== 'critical' || el.type === 'group') continue;
    let shown = 0;
    samples.forEach((s, i) => {
      if (s.inks.some((ink) => ink.id === el.id)) shown += weight[i]!;
    });
    const share = shown / total;
    if (share >= 0.2) continue;
    issues.push({
      code: 'ELEMENT_BRIEF',
      graphicId: graphic.id,
      elementId: el.id,
      fromSec: round2(start),
      toSec: round2(end),
      message: share === 0 ? `${el.type} ${el.id} is never visible.` : `${el.type} ${el.id} is visible for only ${Math.round(share * 100)}% of its scene.`,
      severity: 'warning',
    });
  }
  let run: { from: number; to: number } | null = null;
  const flush = () => {
    if (run && (run.to - run.from + 1) / fps > 1) {
      issues.push({
        code: 'GRAPHIC_BLANK',
        graphicId: graphic.id,
        elementId: null,
        fromSec: round2(run.from / fps),
        toSec: round2((run.to + 1) / fps),
        message: `Nothing is visible in this scene for ${((run.to - run.from + 1) / fps).toFixed(1)}s.`,
        severity: 'error',
      });
    }
    run = null;
  };
  for (const s of samples) {
    if (s.t < 0.15) continue;
    if (s.inks.length === 0) run = run ? { from: run.from, to: s.frame } : { from: s.frame, to: s.frame };
    else flush();
  }
  flush();
  return issues;
}

// ---------------------------------------------------------------------------------------------
// Issues

const COLLISION_CODE: Record<CollisionKind, string> = {
  caption: 'LAYOUT_CAPTION',
  platform: 'LAYOUT_PLATFORM_UI',
  'frame-edge': 'LAYOUT_OUT_OF_FRAME',
  'text-overlap': 'LAYOUT_TEXT_OVERLAP',
  'label-shape': 'LAYOUT_LABEL_SHAPE',
  'text-small': 'TEXT_TOO_SMALL',
};

function describe(el: GraphicElement | undefined, id: string): string {
  if (!el) return id;
  const text = el.text?.trim() ? ` "${el.text.trim().slice(0, 32)}"` : '';
  return `${el.type} ${id}${text}`;
}

function collisionIssue(c: Collision, graphic: TimelineGraphic, fps: number): DeterministicIssue {
  const el = graphic.elements.find((e) => e.id === c.elementId);
  const other = c.otherId ? graphic.elements.find((e) => e.id === c.otherId) : undefined;
  const from = c.fromFrame / fps;
  const to = (c.toFrame + 1) / fps;
  const px = Math.round(c.maxOverlapPx);
  const what = describe(el, c.elementId);
  let message: string;
  let severity: DeterministicIssue['severity'];
  switch (c.kind) {
    case 'caption':
      message = `${what} is under caption page${c.pages.length > 1 ? 's' : ''} ${c.pages.map((p) => p + 1).join(', ')} by up to ${px}px (frames ${c.fromFrame}-${c.toFrame}). No caption position or layout correction cleared it.`;
      severity = c.importance === 'critical' ? 'error' : 'warning';
      break;
    case 'platform':
      message = `${what} reaches the platform UI band by ${px}px (frames ${c.fromFrame}-${c.toFrame}).`;
      severity = 'warning';
      break;
    case 'frame-edge':
      message = `${what} extends ${px}px past the safe frame edge (frames ${c.fromFrame}-${c.toFrame}).`;
      severity = c.importance === 'critical' ? 'error' : 'warning';
      break;
    case 'text-overlap':
      message = `${what} overlaps ${describe(other, c.otherId ?? '?')} (frames ${c.fromFrame}-${c.toFrame}).`;
      severity = 'error';
      break;
    case 'label-shape':
      message = `${what} runs across ${describe(other, c.otherId ?? '?')}, which it does not label (frames ${c.fromFrame}-${c.toFrame}).`;
      severity = 'warning';
      break;
    default:
      message = `${what} renders ${px}px below the readable size (frames ${c.fromFrame}-${c.toFrame}).`;
      severity = 'warning';
  }
  return {
    code: COLLISION_CODE[c.kind],
    graphicId: graphic.id,
    elementId: c.elementId.slice(0, 32),
    fromSec: round2(from),
    toSec: round2(to),
    message: message.slice(0, 400),
    severity,
  };
}

/** Same mapping as `studioDeterministicIssues`, so the review merges them instead of repeating them. */
function diagnosticIssues(g: TimelineGraphic, timeline: Timeline): DeterministicIssue[] {
  const start = g.fromFrame / timeline.fps;
  const dur = g.durationInFrames / timeline.fps;
  const at = (t: number | null) => start + Math.min(1, Math.max(0, t ?? 0.5)) * dur;
  const { fromFrame, durationInFrames, leadInFrames: _lead, ...rest } = g;
  const plan = { ...rest, start: fromFrame / timeline.fps, end: (fromFrame + durationInFrames) / timeline.fps } as Graphic;
  return diagnoseGraphic(plan, { width: timeline.width, height: timeline.height }).map((issue) => {
    const sec = at(issue.t);
    return {
      code: issue.code,
      graphicId: g.id,
      elementId: issue.elementId,
      fromSec: round2(Math.max(start, sec - 0.2)),
      toSec: round2(Math.min(start + dur, sec + 0.2)),
      message: `${issue.code}${issue.elementId ? ` ${issue.elementId}` : ''}: expected ${issue.expected}; found ${issue.actual}.`.slice(0, 400),
      severity: issue.severity,
    };
  });
}

/**
 * Runs the deterministic preflight on a composed studio timeline: corrects caption anchors and
 * graphic layout, then reports what is left (collisions, diagnostics, contrast, blank content).
 * `plan`, when given, receives the same geometry corrections (matched by graphic and element id).
 */
export function studioPreflight(plan: StudioPlan | null, timeline: Timeline, opts: PreflightOptions = {}): PreflightResult {
  const corrected = correctLayout(timeline, opts);
  const out = corrected.timeline;
  const fps = out.fps;
  const issues: DeterministicIssue[] = [];
  const byId = new Map(out.graphics.map((g) => [g.id, g]));
  for (const c of corrected.after) {
    if (c.importance === 'ignore') continue;
    const g = byId.get(c.graphicId);
    if (g) issues.push(collisionIssue(c, g, fps));
  }
  for (const g of out.graphics) {
    if (g.enabled === false) continue;
    const samples = corrected.samples.get(g.id) ?? [];
    issues.push(...diagnosticIssues(g, out));
    issues.push(...contrastIssues(g, samples, corrected.frame, fps));
    issues.push(...visibilityIssues(g, samples, fps));
  }
  const rank = { error: 0, warning: 1, info: 2 } as const;
  issues.sort((a, b) => rank[a.severity] - rank[b.severity] || a.fromSec - b.fromSec || (a.graphicId ?? '').localeCompare(b.graphicId ?? ''));
  const anchors: Record<CaptionAnchor, number> = { bottom: 0, raised: 0, top: 0 };
  if (corrected.frame.captions) for (const a of corrected.anchors) anchors[a] += 1;
  const report: PreflightReport = {
    graphics: out.graphics.filter((g) => g.enabled !== false).length,
    pages: out.captions.enabled ? out.captions.pages.length : 0,
    anchors,
    before: countCollisions(corrected.before),
    after: countCollisions(corrected.after),
    ops: corrected.ops,
    unresolved: corrected.unresolved.map((c) => ({
      graphicId: c.graphicId,
      elementId: c.elementId,
      otherId: c.otherId,
      kind: c.kind,
      importance: c.importance,
      fromSec: round2(c.fromFrame / fps),
      toSec: round2((c.toFrame + 1) / fps),
      overlapPx: Math.round(c.maxOverlapPx),
      pages: c.pages,
    })),
  };
  const correctedPlan = plan && corrected.ops.length ? { ...plan, graphics: plan.graphics.map((g) => applyLayoutOps(g, corrected.ops)) } : plan;
  return { plan: correctedPlan, timeline: out, issues, report };
}

/** What compose writes to `<studio_compose dir>/preflight.json` (read by the studio review). */
export function preflightFile(result: Pick<PreflightResult, 'issues' | 'report'>): { issues: DeterministicIssue[]; report: PreflightReport } {
  return { issues: result.issues, report: result.report };
}
