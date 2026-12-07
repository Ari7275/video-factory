import { ABSOLUTE_MAX_GRAPHICS, type AiEditPlan, type Graphic, type GraphicElement, type RepairOp, type RepairPatch, type RepairPatchWire, type ReviewFinding, type TranscriptData } from '@vf/contracts';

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

function graphicMatches(g: Graphic, finding: ReviewFinding): boolean {
  const id = finding.targetId || finding.sceneId;
  if (id && (g.id === id || g.label === id)) return true;
  if (finding.timestampSec === null) return false;
  return finding.timestampSec >= g.start - 0.4 && finding.timestampSec <= g.end + 0.4;
}

/** Graphics and transcript lines a localized repair needs. Unaffected scenes are listed by id only. */
export function repairContext(plan: AiEditPlan, findings: ReviewFinding[], transcript: TranscriptData): {
  graphics: Graphic[];
  index: string;
  excerpt: string;
} {
  const picked = plan.graphics.filter((g) => findings.some((f) => graphicMatches(g, f)));
  const graphics = picked.length ? picked : [];
  const index = plan.graphics
    .map((g) => `${g.id} ${g.start.toFixed(1)}–${g.end.toFixed(1)}s ${g.background}${g.enabled === false ? ' disabled' : ''}`)
    .join('\n');
  const times = findings.map((f) => f.timestampSec).filter((t): t is number => t !== null);
  const words = transcript.words.filter((w) => {
    if (findings.some((f) => f.wordIndex !== null && Math.abs(w.i - (f.wordIndex ?? -1)) <= 6)) return true;
    if (!times.length) return false;
    return times.some((t) => w.start >= t - 4 && w.end <= t + 6);
  });
  const excerpt = words.map((w) => `[${w.i}@${w.start.toFixed(1)}]${w.text}`).join(' ');
  return { graphics, index, excerpt };
}
