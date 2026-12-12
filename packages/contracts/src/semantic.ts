/**
 * Compact graphic description compiled into renderer elements.
 * The model emits `nodes`. The renderer only sees `elements`.
 * Older plans that already have `elements` pass through.
 */

import { z } from 'zod';
import { normalizePreset } from './choreography';
import {
  GraphicElementSchema,
  STAGE_KITS,
  TRANSITION_KINDS,
  blankElement,
  sanitizeColor,
  sanitizePath,
  type CastMember,
  type ChoreoCue,
  type Graphic,
  type GraphicCamera,
  type GraphicCue,
  type GraphicElement,
  type GraphicEase,
  type GraphicFinish,
  type GraphicFocus,
  type GraphicIntent,
  type GraphicStage,
  type GraphicTrack,
  type GraphicTransition,
  type StageKit,
} from './graphics';
import { GRAPHIC_FIDELITY, GRAPHIC_LOOKS } from './looks';
import { PROCEDURAL_OBJECTS, objectAspect } from './objects';
import { parseSvgPath } from './path-geometry';

export const GRAPHIC_NODE_KINDS = [
  'group',
  'text',
  'rect',
  'ellipse',
  'line',
  'arrow',
  'path',
  'icon',
  'chart',
  'math',
  'particles',
  'object',
  'ring',
  'label',
  'connector',
  'follower',
  'plot',
  'flow',
  'compare',
  'axes',
  'character',
] as const;

export const AiGraphicNodeSchema = z.object({
  id: z.string().max(32),
  parent: z.string().max(32).nullable(),
  kind: z.enum(GRAPHIC_NODE_KINDS),
  x: z.number(),
  y: z.number(),
  w: z.number(),
  h: z.number(),
  fill: z.string().max(80).nullable(),
  text: z.string().max(240).nullable(),
  /** `stroke=#fff;sw=0.008;rot=0;font=0.04;asset=car` */
  style: z.string().max(240).nullable(),
  /** Path, relationship, or `mode=line;xs=0,1;ys=0,2`. */
  data: z.string().max(1500).nullable(),
  /** `opacity:0@0:easeOut,1@0.2:easeOut;along:0@0:linear,1@1:linear|pingpong` */
  motion: z.string().max(500).nullable(),
});
export type AiGraphicNode = z.infer<typeof AiGraphicNodeSchema>;

export const AiGraphicWireSchema = z.object({
  id: z.string().max(32),
  label: z.string().max(80),
  start: z.number(),
  end: z.number(),
  background: z.enum(['transparent', 'dim', 'solid']),
  color: z.string().max(48).nullable(),
  enabled: z.boolean(),
  look: z.enum(GRAPHIC_LOOKS).nullable(),
  fidelity: z.enum(GRAPHIC_FIDELITY).nullable(),
  nodes: z.array(AiGraphicNodeSchema).max(32),
});
export type AiGraphicWire = z.infer<typeof AiGraphicWireSchema>;

/**
 * Studio wire graphic: the compact graphic plus scene-level direction. Every new field is nullable, so the
 * strict JSON schema requires it while older provider outputs (without the fields) still parse.
 */
export const AiStudioGraphicWireSchema = AiGraphicWireSchema.extend({
  /** `kit=city;time=dusk;seed=3;horizon=0.72;palette=warm` */
  stage: z.string().max(160).nullable().optional(),
  /** Tracks over x, y, zoom, rot in the motion syntax, then `|shake=0.2`: `zoom:0@1,c2@1.3:easeInOut;x:0@0.5,1@0.6|shake=0.1` */
  camera: z.string().max(500).nullable().optional(),
  /** `vignette=0.3;grain=0.1;haze=0.2;glow=0.3;light=300` */
  finish: z.string().max(120).nullable().optional(),
  /** `kind=fade;dur=0.6` */
  transition: z.string().max(60).nullable().optional(),
  /** `target@c1-c3|other@0.5-0.9` */
  focus: z.string().max(300).nullable().optional(),
  /** Short phrases quoted from this scene's narration, in spoken order. `@c1` is the first. */
  cues: z.array(z.string().max(120)).max(8).nullable().optional(),
  intent: z.object({ understand: z.string().max(200), change: z.string().max(200), takeaway: z.string().max(200) }).nullable().optional(),
});
export type AiStudioGraphicWire = z.infer<typeof AiStudioGraphicWireSchema>;

/** Plan-level cast on the wire. `palette` and `features` are `key=value` bags. */
export const AiCastWireSchema = z.object({
  id: z.string().max(24),
  body: z.enum(['human', 'robot', 'creature']),
  name: z.string().max(40),
  /** `skin=#c68642;hair=#2b1b12;outfit=#2563eb;accent=#f59e0b` */
  palette: z.string().max(160),
  /** `hair=short;glasses=1;build=slim` */
  features: z.string().max(160),
});
export type AiCastWire = z.infer<typeof AiCastWireSchema>;

/** Hard caps applied while compiling, so one oversized node never fails the whole graphic. */
export const WIRE_LIMITS = { elements: 80, tracks: 10, keys: 12, values: 8, labels: 8, emph: 3, poses: 12, expressions: 12, colors: 8, cues: 8, focus: 6, cast: 4 } as const;

const EASE = new Set(['linear', 'easeInOut', 'easeOut', 'spring', 'backOut', 'expoOut', 'sineInOut']);
const TOKEN = /^[A-Za-z0-9_-]{1,24}$/;
const ROLES = new Set(['subject', 'support', 'label', 'decor']);
const CHOREO_KEYS = new Set(['enter', 'exit', 'emph', 'idle', 'pose', 'face', 'color', 'stagger']);

/** Cue ids and their provisional times (scene-normalized) while compiling one graphic. */
interface CueTable {
  ids: string[];
  t: Record<string, number>;
}

const NO_CUES: CueTable = { ids: [], t: {} };

function clampNum(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

/** `0.4` or `c2`. Returns the time and the cue id (null for a plain number). Unknown cues return null. */
function timeRef(raw: string | undefined, cues: CueTable): { t: number; cue: string | null } | null {
  const tok = (raw ?? '').trim();
  if (!tok) return null;
  const ref = /^c(\d{1,2})$/i.exec(tok);
  if (ref) {
    const id = `c${Number(ref[1])}`;
    if (!cues.ids.includes(id)) return null;
    return { t: cues.t[id] ?? 0, cue: id };
  }
  const n = Number(tok);
  return Number.isFinite(n) ? { t: clampNum(n, 0, 1), cue: null } : null;
}

function token(value: string | undefined, max = 24): string | null {
  const v = (value ?? '').trim().slice(0, max);
  return TOKEN.test(v) ? v : null;
}

interface ElementChoreo {
  choreo: GraphicElement['choreo'];
  poses: NonNullable<GraphicElement['poses']>;
  expressions: NonNullable<GraphicElement['expressions']>;
  colors: NonNullable<GraphicElement['colors']>;
}

/** `pop@c2/0.7` -> cue. Unknown presets become the slot's safe default; an unknown cue uses `fallbackAt`. */
function cueOf(slot: 'enter' | 'exit' | 'emph', raw: string, cues: CueTable, fallbackAt: number): ChoreoCue | null {
  const [head, durRaw] = raw.split('/');
  const [presetRaw, atRaw] = (head ?? '').split('@');
  if (!presetRaw?.trim()) return null;
  const preset = normalizePreset(slot, presetRaw);
  if (!preset) return null;
  const when = timeRef(atRaw, cues);
  const cue: ChoreoCue = { preset, at: when?.t ?? fallbackAt };
  if (when?.cue) cue.cue = when.cue;
  const dur = Number(durRaw);
  if (durRaw !== undefined && Number.isFinite(dur) && dur > 0) cue.dur = clampNum(dur, 0.08, 6);
  return cue;
}

/** Choreography segments (`key=...`) of a node `motion` string. Track segments (`prop:...`) are ignored here. */
function choreoOf(raw: string | null, cues: CueTable): ElementChoreo {
  const out: ElementChoreo = { choreo: undefined, poses: [], expressions: [], colors: [] };
  if (!raw?.trim()) return out;
  const choreo: NonNullable<GraphicElement['choreo']> = {};
  let stagger: number | null = null;
  for (const part of raw.split(';')) {
    const eq = part.indexOf('=');
    const colon = part.indexOf(':');
    if (eq <= 0 || (colon >= 0 && colon < eq)) continue;
    const key = part.slice(0, eq).trim();
    if (!CHOREO_KEYS.has(key)) continue;
    const body = part.slice(eq + 1).trim();
    if (key === 'enter' || key === 'exit') {
      const cue = cueOf(key, body.split(',')[0] ?? '', cues, key === 'exit' ? 0.92 : 0);
      if (cue) choreo[key] = cue;
    } else if (key === 'emph') {
      for (const item of body.split(',')) {
        if ((choreo.emph?.length ?? 0) >= WIRE_LIMITS.emph) break;
        const cue = cueOf('emph', item, cues, 0.5);
        if (cue) choreo.emph = [...(choreo.emph ?? []), cue];
      }
    } else if (key === 'idle') {
      const idle = normalizePreset('idle', body);
      if (idle) choreo.idle = idle;
    } else if (key === 'stagger') {
      const n = Number(body);
      if (Number.isFinite(n) && n > 0) stagger = clampNum(n, 0.02, 1);
    } else {
      for (const item of body.split(',')) {
        const at = item.lastIndexOf('@');
        const valueRaw = at >= 0 ? item.slice(0, at) : item;
        const [whenToken, easeRaw] = (at >= 0 ? item.slice(at + 1) : '0').split(':');
        const when = timeRef(whenToken, cues);
        if (!when) continue;
        const cueField = when.cue ? { cue: when.cue } : {};
        if (key === 'pose' && out.poses.length < WIRE_LIMITS.poses) {
          const pose = token(valueRaw);
          const ease = EASE.has(easeRaw ?? '') ? (easeRaw as GraphicEase) : 'easeInOut';
          if (pose) out.poses.push({ t: when.t, pose, ease, ...cueField });
        } else if (key === 'face' && out.expressions.length < WIRE_LIMITS.expressions) {
          const face = token(valueRaw);
          if (face) out.expressions.push({ t: when.t, face, ...cueField });
        } else if (key === 'color' && out.colors.length < WIRE_LIMITS.colors) {
          const fill = sanitizeColor(valueRaw.trim() || null);
          if (fill && fill.startsWith('#')) out.colors.push({ t: when.t, fill, ...cueField });
        }
      }
    }
  }
  if (stagger !== null) choreo.enter = { ...(choreo.enter ?? { preset: 'rise', at: 0 }), stagger };
  if (choreo.enter || choreo.exit || choreo.emph || choreo.idle) out.choreo = choreo;
  return out;
}
const PROPS = new Set(['x', 'y', 'w', 'h', 'rotation', 'scale', 'opacity', 'draw', 'along']);

function bag(raw: string | null): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw) return out;
  for (const part of raw.split(';')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    out[part.slice(0, eq).trim()] = part.slice(eq + 1).trim();
  }
  return out;
}

function num(value: string | undefined, fallback: number): number {
  if (value === undefined || value === '') return fallback;
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function motionOf(raw: string | null): { tracks: GraphicTrack[]; alongMode: GraphicElement['alongMode'] } {
  const tracks: GraphicTrack[] = [];
  let alongMode: GraphicElement['alongMode'] = 'forward';
  if (!raw?.trim()) return { tracks, alongMode };
  for (const part of raw.split(';')) {
    const colon = part.indexOf(':');
    if (colon <= 0) continue;
    const prop = part.slice(0, colon).trim();
    if (!PROPS.has(prop)) continue;
    let body = part.slice(colon + 1).trim();
    const bar = body.indexOf('|');
    if (bar >= 0) {
      const mode = body.slice(bar + 1).trim();
      if (mode === 'forward' || mode === 'reverse' || mode === 'pingpong' || mode === 'repeat') alongMode = mode;
      body = body.slice(0, bar);
    }
    const keys = body
      .split(',')
      .map((key) => {
        const [tv, easeRaw] = key.split(':');
        const [tRaw, vRaw] = (tv ?? '').split('@');
        const ease = EASE.has(easeRaw ?? '') ? (easeRaw as GraphicEase) : 'easeOut';
        return { t: Number(tRaw), v: Number(vRaw), ease };
      })
      .filter((key) => Number.isFinite(key.t) && Number.isFinite(key.v))
      .slice(0, WIRE_LIMITS.keys);
    if (keys.length && tracks.length < WIRE_LIMITS.tracks && !tracks.some((tr) => tr.prop === prop)) tracks.push({ prop: prop as GraphicTrack['prop'], keys });
  }
  return { tracks, alongMode };
}

function styleExtras(style: Record<string, string>): Partial<GraphicElement> {
  const extra: Partial<GraphicElement> = {};
  const depth = Number(style.depth);
  if (style.depth !== undefined && style.depth !== '' && Number.isFinite(depth)) extra.depth = clampNum(depth, -1, 1);
  if (ROLES.has(style.role ?? '')) extra.role = style.role as GraphicElement['role'];
  const variant = token(style.variant);
  if (variant) extra.variant = variant;
  const state = token(style.state);
  if (state) extra.state = state;
  const aspect = Number(style.aspect);
  if (style.aspect !== undefined && style.aspect !== '' && Number.isFinite(aspect)) extra.aspect = aspect > 0 ? clampNum(aspect, 0.05, 20) : null;
  if (style.lead === '1' || style.lead === '0') extra.lead = style.lead === '1';
  return extra;
}

/** Cues of the graphic being compiled. Set only inside `compileNodes`. */
let activeCues: CueTable = NO_CUES;

function base(node: AiGraphicNode, type: GraphicElement['type'], extra: Partial<GraphicElement> = {}): GraphicElement {
  const style = bag(node.style);
  const motion = motionOf(node.motion);
  const choreo = choreoOf(node.motion, activeCues);
  const align = style.align === 'start' || style.align === 'end' || style.align === 'center' ? style.align : 'center';
  const dir = style.dir === 'ltr' || style.dir === 'rtl' || style.dir === 'auto' ? style.dir : 'auto';
  return blankElement({
    id: node.id,
    parent: node.parent,
    type,
    x: node.x,
    y: node.y,
    w: node.w,
    h: node.h,
    fill: node.fill,
    text: node.text?.slice(0, 240) ?? null,
    stroke: sanitizeColor(style.stroke ?? null),
    strokeWidth: num(style.sw, 0),
    radius: num(style.radius, 0),
    rotation: num(style.rot, 0),
    opacity: num(style.op, 1),
    fontSize: num(style.font, type === 'text' || type === 'math' ? 0.04 : 0.03),
    weight: num(style.weight, 700),
    align,
    dir,
    icon: style.icon?.slice(0, 32) ?? null,
    clip: style.clip === '1',
    seed: Math.round(num(style.seed, 1)),
    dash: num(style.dash, 0),
    asset: style.asset?.slice(0, 32) ?? null,
    anchors: style.anchors?.slice(0, 400) ?? null,
    tracks: motion.tracks,
    alongMode: motion.alongMode,
    ...styleExtras(style),
    ...(choreo.choreo ? { choreo: choreo.choreo } : {}),
    ...(choreo.poses.length ? { poses: choreo.poses } : {}),
    ...(choreo.expressions.length ? { expressions: choreo.expressions } : {}),
    ...(choreo.colors.length ? { colors: choreo.colors } : {}),
    ...extra,
  });
}

function nums(value: string | undefined, max = 12): number[] {
  if (!value) return [];
  return value
    .split(',')
    .map((n) => Number(n.trim()))
    .filter((n) => Number.isFinite(n))
    .slice(0, max);
}

function labelList(value: string | undefined): string[] {
  return (value ?? '')
    .split('|')
    .map((s) => s.trim().slice(0, 24))
    .filter(Boolean)
    .slice(0, WIRE_LIMITS.labels);
}

function plotElements(node: AiGraphicNode): GraphicElement[] {
  const data = bag(node.data);
  const mode = data.mode === 'scatter' || data.mode === 'bar' ? data.mode : 'line';
  const xs = nums(data.xs);
  const ys = nums(data.ys);
  const values = ys.length ? ys : nums(data.values);
  const labels = labelList(data.labels);
  const group = base(node, 'group', { text: null, fill: null });
  const n = Math.max(values.length, 1);
  const xmin = num(data.xmin, xs.length ? Math.min(...xs) : 0);
  const xmax = num(data.xmax, xs.length ? Math.max(...xs) : Math.max(1, n - 1));
  const ymin = num(data.ymin, Math.min(0, ...values));
  const ymax = num(data.ymax, Math.max(...values, 1));
  const spanX = xmax - xmin || 1;
  const spanY = ymax - ymin || 1;
  const axis = blankElement({
    id: `${node.id}-axis`,
    parent: node.id,
    type: 'path',
    x: 0.08,
    y: 0.08,
    w: 0.84,
    h: 0.72,
    fill: null,
    stroke: node.fill,
    strokeWidth: 0.004,
    path: 'M0 100 L0 0 M0 100 L100 100',
  });
  const elements: GraphicElement[] = [group, axis];
  if (data.xlabel) {
    elements.push(blankElement({ id: `${node.id}-xl`, parent: node.id, type: 'text', text: data.xlabel, x: 0.4, y: 0.84, w: 0.5, h: 0.1, fontSize: 0.028, align: 'center' }));
  }
  if (data.ylabel) {
    elements.push(blankElement({ id: `${node.id}-yl`, parent: node.id, type: 'text', text: data.ylabel, x: 0, y: 0, w: 0.2, h: 0.08, fontSize: 0.028, align: 'start' }));
  }
  if (mode === 'bar') {
    values.forEach((v, i) => {
      const bh = (Math.abs(v - ymin) / spanY) * 0.7;
      elements.push(
        blankElement({
          id: `${node.id}-b${i}`,
          parent: node.id,
          type: 'rect',
          x: 0.12 + (i / n) * 0.8,
          y: 0.78 - bh,
          w: Math.min(0.12, 0.6 / n),
          h: bh,
          fill: node.fill,
          radius: 0.008,
        }),
      );
      if (labels[i]) {
        elements.push(blankElement({ id: `${node.id}-l${i}`, parent: node.id, type: 'text', text: labels[i], x: 0.1 + (i / n) * 0.8, y: 0.82, w: 0.16, h: 0.08, fontSize: 0.024 }));
      }
    });
    return elements;
  }
  const pts = values.map((v, i) => {
    const x = xs[i] ?? i;
    const px = ((x - xmin) / spanX) * 100;
    const py = (1 - (v - ymin) / spanY) * 100;
    return `${i === 0 ? 'M' : 'L'}${px.toFixed(2)} ${py.toFixed(2)}`;
  });
  if (mode === 'line' && pts.length > 1) {
    elements.push(
      blankElement({
        id: `${node.id}-series`,
        parent: node.id,
        type: 'path',
        x: 0.08,
        y: 0.08,
        w: 0.84,
        h: 0.72,
        fill: null,
        stroke: node.fill,
        strokeWidth: 0.006,
        path: pts.join(' '),
      }),
    );
  }
  values.forEach((v, i) => {
    const x = xs[i] ?? i;
    const px = (x - xmin) / spanX;
    const py = 1 - (v - ymin) / spanY;
    if (mode === 'scatter' || data.markers === '1') {
      elements.push(
        blankElement({
          id: `${node.id}-m${i}`,
          parent: node.id,
          type: 'ellipse',
          x: 0.08 + px * 0.84 - 0.012,
          y: 0.08 + py * 0.72 - 0.012,
          w: 0.024,
          h: 0.024,
          fill: node.fill,
        }),
      );
    }
  });
  return elements;
}

function flowElements(node: AiGraphicNode): GraphicElement[] {
  const data = bag(node.data);
  const names = (data.nodes ?? node.text ?? '').split('|').map((s) => s.trim()).filter(Boolean).slice(0, 6);
  const edges = (data.edges ?? '').split(',').map((s) => s.trim()).filter(Boolean).slice(0, 8);
  const group = base(node, 'group', { text: null });
  const elements: GraphicElement[] = [group];
  const n = Math.max(names.length, 1);
  names.forEach((name, i) => {
    const id = `${node.id}n${i}`;
    elements.push(blankElement({ id, parent: node.id, type: 'rect', x: i / n + 0.02, y: 0.28, w: Math.max(0.08, 0.7 / n), h: 0.34, fill: node.fill, radius: 0.02, anchors: 'e=1,0.5;w=0,0.5' }));
    elements.push(blankElement({ id: `${id}t`, parent: node.id, type: 'text', text: name, x: i / n + 0.02, y: 0.34, w: Math.max(0.08, 0.7 / n), h: 0.22, fontSize: 0.03, fill: null }));
  });
  edges.forEach((edge, i) => {
    const [a, b] = edge.split('-').map((s) => Number(s.trim()));
    if (!Number.isInteger(a) || !Number.isInteger(b) || !names[a] || !names[b]) return;
    elements.push(
      blankElement({
        id: `${node.id}e${i}`,
        parent: node.id,
        type: 'arrow',
        x: 0,
        y: 0,
        w: 0.1,
        h: 0.02,
        fill: node.fill,
        link: `connect ${node.id}n${a} e ${node.id}n${b} w`,
      }),
    );
  });
  return elements;
}

function compareElements(node: AiGraphicNode): GraphicElement[] {
  const data = bag(node.data);
  const items = (data.items ?? node.text ?? '').split('|').map((s) => s.trim()).filter(Boolean).slice(0, 3);
  const group = base(node, 'group', { text: null });
  const elements: GraphicElement[] = [group];
  const n = Math.max(items.length, 1);
  items.forEach((item, i) => {
    const asset = PROCEDURAL_OBJECTS[item.toLowerCase()] ? item.toLowerCase() : null;
    const id = `${node.id}i${i}`;
    elements.push(
      blankElement({
        id,
        parent: node.id,
        type: asset ? 'object' : 'rect',
        asset,
        text: asset ? null : item,
        x: i / n + 0.04,
        y: 0.12,
        w: Math.max(0.18, 0.8 / n),
        h: 0.55,
        fill: node.fill,
        radius: 0.02,
        ...(asset ? { aspect: objectAspect(asset) } : {}),
      }),
    );
    elements.push(
      blankElement({
        id: `${id}l`,
        parent: node.id,
        type: 'text',
        text: item,
        x: i / n + 0.04,
        y: 0.72,
        w: Math.max(0.18, 0.8 / n),
        h: 0.16,
        fontSize: 0.036,
        link: `label ${id} s 0 0.02 n`,
      }),
    );
  });
  return elements;
}

function compileNode(raw: AiGraphicNode): GraphicElement[] {
  // Paint is sanitized once here (hex, linear(), radial() only; never url(...)), so every macro inherits it.
  const node: AiGraphicNode = { ...raw, fill: sanitizeColor(raw.fill) };
  const data = node.data?.trim() || '';
  const style = bag(node.style);
  if (node.kind === 'label') {
    const spec = bag(data);
    const target = spec.target ?? style.target ?? '';
    const anchor = spec.anchor ?? 'n';
    return [base(node, 'text', { link: target ? `label ${target} ${anchor} ${spec.dx ?? 0} ${spec.dy ?? -0.03} s` : null })];
  }
  if (node.kind === 'connector') {
    const spec = bag(data);
    const from = (spec.from ?? '').split('.');
    const to = (spec.to ?? '').split('.');
    const link = from[0] && from[1] && to[0] && to[1] ? `connect ${from[0]} ${from[1]} ${to[0]} ${to[1]}` : null;
    return [base(node, node.text === 'line' ? 'line' : 'arrow', { link, path: null, text: null })];
  }
  if (node.kind === 'follower') {
    const spec = bag(data);
    const mode = spec.mode ?? 'forward';
    const link = spec.target ? `follow ${spec.target} ${mode}${spec.spread === '1' ? ' spread' : ''}` : null;
    const motion = motionOf(node.motion);
    const tracks = motion.tracks.some((tr) => tr.prop === 'along')
      ? motion.tracks
      : [...motion.tracks, { prop: 'along' as const, keys: [{ t: 0, v: 0, ease: 'linear' as const }, { t: 1, v: 1, ease: 'linear' as const }] }];
    return [base(node, 'ellipse', { link, tracks, alongMode: mode === 'reverse' || mode === 'pingpong' || mode === 'repeat' ? mode : 'forward', w: node.w || 0.03, h: node.h || 0.03 })];
  }
  if (node.kind === 'plot' || (node.kind === 'chart' && data.includes('='))) return plotElements(node);
  if (node.kind === 'flow') return flowElements(node);
  if (node.kind === 'compare') return compareElements(node);
  if (node.kind === 'axes') {
    return [
      base(node, 'path', {
        fill: null,
        stroke: node.fill,
        strokeWidth: num(style.sw, 0.004),
        path: data.startsWith('M') || data.startsWith('m') ? data : 'M0 100 L0 0 M0 100 L100 100',
        text: null,
      }),
    ];
  }
  if (node.kind === 'object') {
    const name = (bag(data).name ?? data ?? style.asset ?? '').toLowerCase().slice(0, 32);
    const known = !!PROCEDURAL_OBJECTS[name];
    // Known objects are drawn at their intrinsic aspect; anchors and bounds follow the drawing.
    const aspect = style.aspect === undefined && known ? { aspect: objectAspect(name) } : {};
    return [base(node, 'object', { asset: name || null, text: known ? null : (node.text ?? name).slice(0, 240), ...aspect })];
  }
  if (node.kind === 'character') {
    const spec = bag(data);
    const cast = token(spec.cast ?? style.asset ?? (data.includes('=') ? '' : data));
    return [base(node, 'character', { asset: cast, text: null })];
  }
  if (node.kind === 'path' || node.kind === 'ring') {
    const path = node.kind === 'ring' ? null : sanitizePath(data);
    if (node.kind === 'path' && data && !path) return [];
    if (node.kind === 'path' && path && !parseSvgPath(path).ok) return [];
    return [base(node, node.kind === 'ring' ? 'ring' : 'path', { path, text: null })];
  }
  if (node.kind === 'chart') {
    const spec = bag(data);
    return [base(node, 'chart', { values: nums(spec.values ?? data, WIRE_LIMITS.values), labels: labelList(spec.labels), asset: spec.mode?.slice(0, 32) ?? null, text: null })];
  }
  if (node.kind === 'icon') return [base(node, 'icon', { icon: (data || style.icon || '').slice(0, 32) || null, text: null })];
  if (node.kind === 'particles') return [base(node, 'particles', { values: nums(data, WIRE_LIMITS.values), text: null })];
  return [base(node, node.kind, node.kind === 'math' || node.kind === 'text' ? {} : { text: node.kind === 'group' ? null : node.text })];
}

/**
 * Compiles wire nodes to elements. Each element is validated on its own: an invalid element (and anything
 * parented to it) is dropped instead of failing the whole graphic. Duplicate ids keep the first.
 * `cues` lets motion refer to narration cues (`@c2`); their provisional times come from `t` or are spread.
 */
export function compileNodes(nodes: AiGraphicNode[], opts: { cues?: GraphicCue[]; wireIds?: readonly string[] } = {}): GraphicElement[] {
  const elements: GraphicElement[] = [];
  const kept = new Set<string>();
  const previous = activeCues;
  activeCues = cueTable(opts.cues ?? []);
  try {
    outer: for (const node of nodes) {
      if (!Number.isFinite(node.x) || !Number.isFinite(node.y) || !Number.isFinite(node.w) || !Number.isFinite(node.h)) continue;
      let compiled: GraphicElement[];
      try {
        compiled = compileNode(node);
      } catch {
        continue;
      }
      for (const el of compiled) {
        if (elements.length >= WIRE_LIMITS.elements) break outer;
        if (kept.has(el.id)) continue;
        const parsed = GraphicElementSchema.safeParse(el);
        if (!parsed.success) continue;
        elements.push(parsed.data);
        kept.add(el.id);
      }
    }
  } finally {
    activeCues = previous;
  }
  // Ids of nodes that were on the wire but could not be parsed count too: their children are orphans.
  return dropOrphans(elements, new Set([...nodes.map((n) => n.id), ...(opts.wireIds ?? [])]));
}

/** Removes elements whose parent was on the wire but did not survive compilation (recursively). */
function dropOrphans(elements: GraphicElement[], wireIds: Set<string>): GraphicElement[] {
  let current = elements;
  for (;;) {
    const ids = new Set(current.map((e) => e.id));
    const next = current.filter((e) => !e.parent || ids.has(e.parent) || !wireIds.has(e.parent));
    if (next.length === current.length) return next;
    current = next;
  }
}

function cueTable(cues: GraphicCue[]): CueTable {
  const t: Record<string, number> = {};
  cues.forEach((cue, i) => {
    t[cue.id] = cue.t != null && Number.isFinite(cue.t) ? clampNum(cue.t, 0, 1) : (i + 1) / (cues.length + 1);
  });
  return { ids: cues.map((cue) => cue.id), t };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

const NODE_LIMITS: Record<string, number> = { id: 32, parent: 32, fill: 80, text: 240, style: 240, data: 1500, motion: 500 };

/** Parses one wire node; over-long strings are truncated instead of rejecting the node. */
function salvageNode(input: Record<string, unknown>): AiGraphicNode | null {
  const direct = AiGraphicNodeSchema.safeParse(input);
  if (direct.success) return direct.data;
  const copy: Record<string, unknown> = { ...input };
  for (const [key, max] of Object.entries(NODE_LIMITS)) {
    if (typeof copy[key] === 'string') copy[key] = (copy[key] as string).slice(0, max);
    else if (copy[key] === undefined && key !== 'id') copy[key] = null;
  }
  const retry = AiGraphicNodeSchema.safeParse(copy);
  return retry.success ? retry.data : null;
}

/** `kit=city;time=dusk;seed=3;horizon=0.72;palette=warm`. An unknown kit falls back to `abstract`. */
export function parseStageWire(raw: string | null | undefined): GraphicStage | null {
  if (!raw?.trim()) return null;
  const spec = bag(raw.includes('=') ? raw : `kit=${raw}`);
  const kitRaw = (spec.kit ?? '').trim().toLowerCase().replace(/[\s_]+/g, '-');
  if (!kitRaw || kitRaw === 'none') return null;
  const kit: StageKit = (STAGE_KITS as readonly string[]).includes(kitRaw) ? (kitRaw as StageKit) : 'abstract';
  const stage: GraphicStage = { kit };
  if (spec.time === 'day' || spec.time === 'dusk' || spec.time === 'night') stage.time = spec.time;
  const seed = Number(spec.seed);
  if (spec.seed !== undefined && Number.isFinite(seed)) stage.seed = Math.round(clampNum(seed, 0, 99_999));
  const horizon = Number(spec.horizon);
  if (spec.horizon !== undefined && spec.horizon !== '' && Number.isFinite(horizon)) stage.horizon = clampNum(horizon, 0, 1);
  const palette = spec.palette?.trim();
  if (palette) {
    const hex = sanitizeColor(palette);
    const name = token(palette);
    if (hex?.startsWith('#')) stage.palette = hex;
    else if (name) stage.palette = name;
  }
  return stage;
}

/** `zoom:0@1,c2@1.3:easeInOut;x:0@0.5,1@0.62|shake=0.2`. Keys are `t@v[:ease]`; `t` may be a cue (`c2`). */
export function parseCameraWire(raw: string | null | undefined, cues: GraphicCue[] = []): GraphicCamera | null {
  if (!raw?.trim()) return null;
  const table = cueTable(cues);
  const bar = raw.indexOf('|');
  const body = bar >= 0 ? raw.slice(0, bar) : raw;
  const extra = bag(bar >= 0 ? raw.slice(bar + 1) : null);
  const tracks: GraphicCamera['tracks'] = [];
  for (const part of body.split(';')) {
    const colon = part.indexOf(':');
    if (colon <= 0) continue;
    const prop = part.slice(0, colon).trim();
    if (prop !== 'x' && prop !== 'y' && prop !== 'zoom' && prop !== 'rot') continue;
    if (tracks.some((tr) => tr.prop === prop)) continue;
    const range: [number, number] = prop === 'zoom' ? [1, 6] : prop === 'rot' ? [-45, 45] : [0, 1];
    const keys = part
      .slice(colon + 1)
      .split(',')
      .map((key) => {
        const [tv, easeRaw] = key.split(':');
        const [tRaw, vRaw] = (tv ?? '').split('@');
        const when = timeRef(tRaw, table);
        const v = Number(vRaw);
        if (!when || vRaw === undefined || vRaw.trim() === '' || !Number.isFinite(v)) return null;
        const ease = EASE.has(easeRaw ?? '') ? (easeRaw as GraphicEase) : 'easeInOut';
        return { t: when.t, v: clampNum(v, range[0], range[1]), ease, ...(when.cue ? { cue: when.cue } : {}) };
      })
      .filter((key): key is NonNullable<typeof key> => key !== null)
      .slice(0, WIRE_LIMITS.keys);
    if (keys.length) tracks.push({ prop, keys });
  }
  const shake = Number(extra.shake);
  const camera: GraphicCamera = { tracks };
  if (extra.shake !== undefined && Number.isFinite(shake) && shake > 0) camera.shake = clampNum(shake, 0, 1);
  return tracks.length || camera.shake ? camera : null;
}

/** `vignette=0.3;grain=0.1;haze=0.2;glow=0.3;light=300` */
export function parseFinishWire(raw: string | null | undefined): GraphicFinish | null {
  if (!raw?.trim()) return null;
  const spec = bag(raw);
  const finish: GraphicFinish = {};
  for (const key of ['vignette', 'grain', 'haze', 'glow'] as const) {
    const v = Number(spec[key]);
    if (spec[key] !== undefined && spec[key] !== '' && Number.isFinite(v)) finish[key] = clampNum(v, 0, 1);
  }
  const light = Number(spec.light);
  if (spec.light !== undefined && spec.light !== '' && Number.isFinite(light)) finish.light = ((light % 360) + 360) % 360;
  return Object.keys(finish).length ? finish : null;
}

/** `kind=fade;dur=0.6`, or just `fade`. Unknown kinds become a cut. */
export function parseTransitionWire(raw: string | null | undefined): GraphicTransition | null {
  if (!raw?.trim()) return null;
  const spec = bag(raw.includes('=') ? raw : `kind=${raw}`);
  const kindRaw = (spec.kind ?? '').trim();
  const kind = (TRANSITION_KINDS as readonly string[]).includes(kindRaw) ? (kindRaw as GraphicTransition['kind']) : 'cut';
  const transition: GraphicTransition = { kind };
  const dur = Number(spec.dur);
  if (spec.dur !== undefined && spec.dur !== '' && Number.isFinite(dur)) transition.dur = clampNum(dur, 0, 2);
  return transition;
}

/** `target@c1-c3|other@0.5-0.9`. A missing end holds until the scene ends. */
export function parseFocusWire(raw: string | null | undefined, cues: GraphicCue[] = []): GraphicFocus[] {
  if (!raw?.trim()) return [];
  const table = cueTable(cues);
  const out: GraphicFocus[] = [];
  for (const item of raw.split('|')) {
    if (out.length >= WIRE_LIMITS.focus) break;
    const [targetRaw, rangeRaw] = item.split('@');
    const target = (targetRaw ?? '').trim();
    if (!/^[A-Za-z0-9_.-]{1,32}$/.test(target)) continue;
    const [fromRaw, toRaw] = (rangeRaw ?? '0').split('-');
    const from = timeRef(fromRaw, table) ?? { t: 0, cue: null };
    const to = timeRef(toRaw, table) ?? { t: 1, cue: null };
    const focus: GraphicFocus = { target, from: from.t, to: Math.max(from.t, to.t) };
    if (from.cue) focus.cue = from.cue;
    if (to.cue) focus.cueEnd = to.cue;
    out.push(focus);
  }
  return out;
}

/** Wire cue phrases -> cues `c1..cN` (numbering follows the wire, empty phrases are skipped). `phrase@0.4` gives a time hint. */
export function parseCuesWire(raw: readonly string[] | null | undefined): GraphicCue[] {
  if (!raw?.length) return [];
  const out: GraphicCue[] = [];
  raw.slice(0, WIRE_LIMITS.cues).forEach((item, i) => {
    if (typeof item !== 'string') return;
    const hint = /@\s*(\d*\.?\d+)\s*$/.exec(item);
    const phrase = (hint ? item.slice(0, hint.index) : item).replace(/\s+/g, ' ').trim().slice(0, 120);
    if (!phrase) return;
    const t = hint ? Number(hint[1]) : NaN;
    out.push({ id: `c${i + 1}`, phrase, t: Number.isFinite(t) ? clampNum(t, 0, 1) : null });
  });
  return out;
}

export function parseIntentWire(raw: unknown): GraphicIntent | null {
  if (!isRecord(raw)) return null;
  const text = (v: unknown) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, 200) : '');
  const intent = { understand: text(raw.understand), change: text(raw.change), takeaway: text(raw.takeaway) };
  return intent.understand || intent.change || intent.takeaway ? intent : null;
}

/** Plan-level cast. Ids are sanitized and de-duplicated; colors must be hex; features are short tokens. */
export function parseCastWire(raw: readonly unknown[] | null | undefined): CastMember[] {
  if (!Array.isArray(raw)) return [];
  const out: CastMember[] = [];
  for (const item of raw) {
    if (out.length >= WIRE_LIMITS.cast) break;
    if (!isRecord(item)) continue;
    const id = token(typeof item.id === 'string' ? item.id.trim().replace(/\s+/g, '-') : '');
    if (!id || out.some((m) => m.id === id)) continue;
    const body = item.body === 'robot' || item.body === 'creature' ? item.body : 'human';
    const palette: CastMember['palette'] = {};
    const colors = bag(typeof item.palette === 'string' ? item.palette : null);
    for (const key of ['skin', 'hair', 'outfit', 'accent'] as const) {
      const hex = sanitizeColor(colors[key] ?? null);
      if (hex?.startsWith('#')) palette[key] = hex;
    }
    const features: Record<string, string> = {};
    const bagged = bag(typeof item.features === 'string' ? item.features : null);
    for (const [key, value] of Object.entries(bagged)) {
      if (Object.keys(features).length >= 8) break;
      const k = token(key, 16);
      const v = token(value, 16);
      if (k && v) features[k] = v;
    }
    const name = typeof item.name === 'string' ? item.name.replace(/\s+/g, ' ').trim().slice(0, 40) : '';
    out.push({ id, body, name: name || id, palette, features });
  }
  return out;
}

/**
 * Accepts a compact wire graphic or a legacy graphic that already has elements.
 * Wire nodes are parsed one by one, so one bad node never drops the picture.
 * Studio wire fields (stage, camera, finish, transition, focus, cues, intent) are compiled when present;
 * a graphic without them compiles exactly as before.
 */
export function compileIncomingGraphic(input: unknown): unknown {
  if (!isRecord(input)) return input;
  if (Array.isArray(input.elements)) {
    const { nodes: _nodes, ...rest } = input;
    return rest;
  }
  if (!Array.isArray(input.nodes)) return input;
  const wireIds = input.nodes.filter(isRecord).flatMap((n) => (typeof n.id === 'string' ? [n.id] : []));
  const nodes = input.nodes
    .filter(isRecord)
    .map(salvageNode)
    .filter((node): node is AiGraphicNode => node !== null);
  const cues = parseCuesWire(Array.isArray(input.cues) ? (input.cues as unknown[]).filter((c): c is string => typeof c === 'string') : null);
  const out: Record<string, unknown> = {
    id: input.id,
    label: input.label,
    start: input.start,
    end: input.end,
    background: input.background,
    color: input.color,
    enabled: input.enabled,
    look: input.look ?? null,
    fidelity: input.fidelity ?? null,
    elements: compileNodes(nodes, { cues, wireIds }),
  };
  const str = (v: unknown) => (typeof v === 'string' ? v : null);
  const stage = parseStageWire(str(input.stage));
  if (stage) out.stage = stage;
  const camera = parseCameraWire(str(input.camera), cues);
  if (camera) out.camera = camera;
  const finish = parseFinishWire(str(input.finish));
  if (finish) out.finish = finish;
  const transition = parseTransitionWire(str(input.transition));
  if (transition) out.transition = transition;
  const ids = new Set((out.elements as GraphicElement[]).map((e) => e.id));
  const focus = parseFocusWire(str(input.focus), cues).filter((f) => ids.has(f.target));
  if (focus.length) out.focus = focus;
  if (cues.length) out.cues = cues;
  const intent = parseIntentWire(input.intent);
  if (intent) out.intent = intent;
  return out;
}

