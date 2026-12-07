/**
 * Compact graphic description compiled into renderer elements.
 * The model emits `nodes`. The renderer only sees `elements`.
 * Older plans that already have `elements` pass through.
 */

import { z } from 'zod';
import { blankElement, sanitizePath, type Graphic, type GraphicElement, type GraphicTrack, type GraphicEase } from './graphics';
import { GRAPHIC_FIDELITY, GRAPHIC_LOOKS } from './looks';
import { PROCEDURAL_OBJECTS } from './objects';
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

const EASE = new Set(['linear', 'easeInOut', 'easeOut', 'spring']);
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
      .slice(0, 8);
    if (keys.length) tracks.push({ prop: prop as GraphicTrack['prop'], keys });
  }
  return { tracks, alongMode };
}

function base(node: AiGraphicNode, type: GraphicElement['type'], extra: Partial<GraphicElement> = {}): GraphicElement {
  const style = bag(node.style);
  const motion = motionOf(node.motion);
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
    text: node.text,
    stroke: style.stroke ?? null,
    strokeWidth: num(style.sw, 0),
    radius: num(style.radius, 0),
    rotation: num(style.rot, 0),
    opacity: num(style.op, 1),
    fontSize: num(style.font, type === 'text' || type === 'math' ? 0.04 : 0.03),
    weight: num(style.weight, 700),
    align,
    dir,
    icon: style.icon ?? null,
    clip: style.clip === '1',
    seed: num(style.seed, 1),
    dash: num(style.dash, 0),
    asset: style.asset ?? null,
    anchors: style.anchors ?? null,
    tracks: motion.tracks,
    alongMode: motion.alongMode,
    ...extra,
  });
}

function nums(value: string | undefined): number[] {
  if (!value) return [];
  return value
    .split(',')
    .map((n) => Number(n.trim()))
    .filter((n) => Number.isFinite(n))
    .slice(0, 12);
}

function plotElements(node: AiGraphicNode): GraphicElement[] {
  const data = bag(node.data);
  const mode = data.mode === 'scatter' || data.mode === 'bar' ? data.mode : 'line';
  const xs = nums(data.xs);
  const ys = nums(data.ys);
  const values = ys.length ? ys : nums(data.values);
  const labels = (data.labels ?? '').split('|').filter(Boolean).slice(0, 8);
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

function compileNode(node: AiGraphicNode): GraphicElement[] {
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
    const name = (bag(data).name ?? data ?? style.asset ?? '').toLowerCase();
    return [base(node, 'object', { asset: name || null, text: PROCEDURAL_OBJECTS[name] ? null : node.text ?? name })];
  }
  if (node.kind === 'path' || node.kind === 'ring') {
    const path = node.kind === 'ring' ? null : sanitizePath(data);
    if (node.kind === 'path' && data && !path) return [];
    if (node.kind === 'path' && path && !parseSvgPath(path).ok) return [];
    return [base(node, node.kind === 'ring' ? 'ring' : 'path', { path, text: null })];
  }
  if (node.kind === 'chart') {
    const spec = bag(data);
    return [base(node, 'chart', { values: nums(spec.values ?? data), labels: (spec.labels ?? '').split('|').filter(Boolean), asset: spec.mode ?? null, text: null })];
  }
  if (node.kind === 'icon') return [base(node, 'icon', { icon: data || style.icon || null, text: null })];
  if (node.kind === 'particles') return [base(node, 'particles', { values: nums(data) , text: null })];
  return [base(node, node.kind, node.kind === 'math' || node.kind === 'text' ? {} : { text: node.kind === 'group' ? null : node.text })];
}

export function compileNodes(nodes: AiGraphicNode[]): GraphicElement[] {
  const elements: GraphicElement[] = [];
  for (const node of nodes) {
    if (!Number.isFinite(node.x) || !Number.isFinite(node.y) || !Number.isFinite(node.w) || !Number.isFinite(node.h)) continue;
    for (const el of compileNode(node)) {
      if (elements.length >= 48) return elements;
      elements.push(el);
    }
  }
  return elements;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

/** Accepts a compact wire graphic or a legacy graphic that already has elements. */
export function compileIncomingGraphic(input: unknown): unknown {
  if (!isRecord(input)) return input;
  if (Array.isArray(input.elements)) {
    const { nodes: _nodes, ...rest } = input;
    return rest;
  }
  if (!Array.isArray(input.nodes)) return input;
  const nodes = input.nodes.filter(isRecord);
  const parsed = z.array(AiGraphicNodeSchema).safeParse(nodes);
  return {
    id: input.id,
    label: input.label,
    start: input.start,
    end: input.end,
    background: input.background,
    color: input.color,
    enabled: input.enabled,
    look: input.look ?? null,
    fidelity: input.fidelity ?? null,
    elements: parsed.success ? compileNodes(parsed.data) : [],
  };
}
