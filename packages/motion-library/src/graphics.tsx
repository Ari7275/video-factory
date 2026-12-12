import { useId, type CSSProperties, type ReactNode } from 'react';
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from 'remotion';
import {
  fitAspectBox,
  graphicLook,
  measurePath,
  pointAlong,
  resolveElements,
  shadowFilter,
  shapeAspect,
  travelU,
  type GraphicElement,
  type IconName,
  type MeasuredSubpath,
  type PathPoint,
  type ResolvedNode,
  type StylePreset,
  type TimelineGraphic,
} from '@vf/contracts';
import { fontStack } from './fonts';
import { ICONS, IconGlyph } from './icons';
import { ProceduralObject } from './objects';
import { baseColor, cssPaint, svgId } from './paint';
import { svgPaint } from './paint-svg';

function mulberry32(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const GREEK: Record<string, string> = {
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', Delta: 'Δ', theta: 'θ', lambda: 'λ', mu: 'μ', pi: 'π', sigma: 'σ', phi: 'φ', omega: 'ω',
};

function MathText({ text, color, size }: { text: string; color: string; size: number }) {
  const tokens = text.split(/(\s+)/);
  return (
    <span style={{ color, fontSize: size, fontVariantNumeric: 'tabular-nums' }}>
      {tokens.map((tok, i) => {
        const sqrt = /^sqrt\((.+)\)$/.exec(tok);
        if (sqrt) {
          return (
            <span key={i} style={{ display: 'inline-flex', alignItems: 'stretch' }}>
              <span style={{ fontSize: size * 0.9, borderTop: `${Math.max(1, size * 0.06)}px solid ${color}`, padding: `0 ${size * 0.08}px` }}>{sqrt[1]}</span>
            </span>
          );
        }
        const frac = /^([A-Za-z0-9.+\-]+)\/([A-Za-z0-9.+\-]+)$/.exec(tok);
        if (frac) {
          return (
            <span key={i} style={{ display: 'inline-flex', flexDirection: 'column', alignItems: 'center', margin: `0 ${size * 0.08}px`, verticalAlign: 'middle', lineHeight: 1 }}>
              <span>{frac[1]}</span>
              <span style={{ width: '100%', height: Math.max(1, size * 0.06), background: color, margin: `${size * 0.04}px 0` }} />
              <span>{frac[2]}</span>
            </span>
          );
        }
        const greek = GREEK[tok];
        if (greek) return <span key={i}>{greek}</span>;
        const parts = tok.split(/(\^[^_\s]+|_[^^\s]+)/);
        return (
          <span key={i}>
            {parts.map((p, j) => {
              if (p.startsWith('^')) return <sup key={j} style={{ fontSize: size * 0.62 }}>{p.slice(1)}</sup>;
              if (p.startsWith('_')) return <sub key={j} style={{ fontSize: size * 0.62 }}>{p.slice(1)}</sub>;
              return <span key={j}>{p}</span>;
            })}
          </span>
        );
      })}
    </span>
  );
}


const HEBREW = /[֐-׿]/;

/** Points of a polyline truncated to `length` pixels from its start. */
export function truncatePolyline(points: PathPoint[], length: number): PathPoint[] {
  if (points.length === 0 || length <= 0) return [];
  const out: PathPoint[] = [points[0]];
  let acc = 0;
  for (let k = 1; k < points.length; k++) {
    const a = points[k - 1];
    const b = points[k];
    const step = Math.hypot(b.x - a.x, b.y - a.y);
    if (acc + step >= length) {
      const f = step <= 1e-9 ? 0 : (length - acc) / step;
      out.push({ x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f });
      return out;
    }
    acc += step;
    out.push(b);
  }
  return out;
}

/**
 * How much of each subpath is visible at `draw` (0..1). Subpaths reveal in order over
 * the total length, so an arrowhead subpath appears only after its shaft reaches it.
 */
export function subpathReveal(subpaths: Pick<MeasuredSubpath, 'length'>[], draw: number): number[] {
  const total = subpaths.reduce((sum, s) => sum + s.length, 0);
  let budget = Math.min(1, Math.max(0, draw)) * total;
  return subpaths.map((s) => {
    const shown = Math.min(s.length, Math.max(0, budget));
    budget -= s.length;
    return shown;
  });
}

function pointsToD(points: PathPoint[], closed: boolean): string {
  if (!points.length) return '';
  const body = points.map((p, i) => `${i ? 'L' : 'M'}${p.x.toFixed(2)} ${p.y.toFixed(2)}`).join('');
  return closed ? `${body}Z` : body;
}

function PathShape({ el, w: boxW, h: boxH, draw: rawDraw, frameMin, accent, id }: { el: GraphicElement; w: number; h: number; draw: number; frameMin: number; accent: string; id: string }) {
  const w = Math.max(1, Math.abs(boxW));
  const h = Math.max(1, Math.abs(boxH));
  const measured = el.path ? measurePath(el.path, { width: w, height: h }) : null;
  if (!measured?.ok) return null;
  const subs = measured.measured.subpaths;
  const draw = Math.min(1, Math.max(0, rawDraw));
  const space = { x: 0, y: 0, w, h };
  const fill = el.fill ? svgPaint(el.fill, accent, `${id}-f`, space) : null;
  const stroke = el.stroke ? svgPaint(el.stroke, accent, `${id}-s`, space) : fill ?? svgPaint(null, accent, `${id}-s`, space);
  // Same unit as every other element: a fraction of the frame's short side.
  const strokeWidth = Math.max(1.25, el.strokeWidth * frameMin);
  const reveal = subpathReveal(subs, draw);
  const dash = el.dash && el.dash > 0 ? `${el.dash} ${el.dash * 0.7}` : undefined;
  return (
    <svg viewBox={`0 0 ${w} ${h}`} width="100%" height="100%" style={{ overflow: 'visible', display: 'block' }}>
      {fill?.def || stroke.def ? (
        <defs>
          {fill?.def}
          {stroke !== fill ? stroke.def : null}
        </defs>
      ) : null}
      {fill ? <path d={subs.map((sub) => pointsToD(sub.points, true)).join(' ')} fill={fill.ref} stroke="none" /> : null}
      {subs.map((sub, index) => {
        const shown = reveal[index];
        if (shown <= 0.01) return null;
        const full = shown >= sub.length - 1e-6;
        const pts = full ? sub.points : truncatePolyline(sub.points, shown);
        return (
          <path
            key={index}
            d={pointsToD(pts, full && sub.closed)}
            fill="none"
            stroke={stroke.ref}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeDasharray={dash}
          />
        );
      })}
    </svg>
  );
}

/** Arrowhead size at a given drawn length: it grows with the line and never exceeds ~45% of it. */
export function arrowHead(len: number, shown: number, thickness: number, frameMin: number): { length: number; half: number } {
  const fullLen = Math.max(frameMin * 0.018, thickness * 3);
  const fullHalf = Math.max(frameMin * 0.012, thickness * 2);
  const cap = Math.min(1, (len * 0.45) / fullLen);
  const target = fullLen * cap;
  const grow = target > 0 ? Math.min(1, Math.max(0, shown / (target * 1.6))) : 0;
  return { length: target * grow, half: fullHalf * cap * grow };
}

function LineShape({ el, node, frameMin, sw, accent, id }: { el: GraphicElement; node: ResolvedNode; frameMin: number; sw: number; accent: string; id: string }) {
  const len = Math.hypot(node.dx, node.dy) || 1;
  const ux = node.dx / len;
  const uy = node.dy / len;
  const shown = len * Math.min(1, Math.max(0, node.draw));
  const thick = Math.max(2, sw || frameMin * 0.004);
  const head = el.type === 'arrow' ? arrowHead(len, shown, thick, frameMin) : { length: 0, half: 0 };
  const space = { x: Math.min(0, node.dx), y: Math.min(0, node.dy), w: Math.max(1, Math.abs(node.dx)), h: Math.max(1, Math.abs(node.dy)) };
  const paint = svgPaint(el.fill, accent, `${id}-l`, space);
  if (shown <= 0.01) return null;
  const shaft = Math.max(0, shown - head.length * 0.7);
  const tip = { x: ux * shown, y: uy * shown };
  const base = { x: tip.x - ux * head.length, y: tip.y - uy * head.length };
  const nx = -uy * head.half;
  const ny = ux * head.half;
  return (
    <svg width="1" height="1" style={{ position: 'absolute', left: 0, top: 0, overflow: 'visible' }}>
      {paint.def ? <defs>{paint.def}</defs> : null}
      {shaft > 0.01 ? (
        <line
          x1={0}
          y1={0}
          x2={ux * shaft}
          y2={uy * shaft}
          stroke={paint.ref}
          strokeWidth={thick}
          strokeLinecap={el.dash ? 'butt' : 'round'}
          strokeDasharray={el.dash ? `${el.dash} ${el.dash * 0.7}` : undefined}
        />
      ) : null}
      {head.length > 0.5 ? (
        <polygon
          points={`${tip.x},${tip.y} ${base.x + nx},${base.y + ny} ${base.x - nx},${base.y - ny}`}
          fill={paint.ref}
          stroke={paint.ref}
          strokeWidth={Math.min(thick * 0.5, head.half * 0.3)}
          strokeLinejoin="round"
        />
      ) : null}
    </svg>
  );
}

function EllipseShape({ el, w, h, sw, frameMin, accent, id }: { el: GraphicElement; w: number; h: number; sw: number; frameMin: number; accent: string; id: string }) {
  const W = Math.max(0.01, w);
  const H = Math.max(0.01, h);
  const ring = el.type === 'ring';
  const outline = ring || (!el.fill && !!el.stroke);
  const strokeW = ring ? Math.max(frameMin * 0.008, sw) : outline ? (sw > 0 ? sw : Math.max(2, frameMin * 0.004)) : sw;
  const fill = svgPaint(el.fill, accent, `${id}-f`);
  const stroke = el.stroke ? svgPaint(el.stroke, accent, `${id}-s`) : fill;
  const inset = Math.min(strokeW / 2, W / 2, H / 2);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" height="100%" style={{ overflow: 'visible', display: 'block' }}>
      {fill.def || stroke.def ? (
        <defs>
          {fill.def}
          {stroke !== fill ? stroke.def : null}
        </defs>
      ) : null}
      <ellipse
        cx={W / 2}
        cy={H / 2}
        rx={Math.max(0, W / 2 - inset)}
        ry={Math.max(0, H / 2 - inset)}
        fill={outline ? 'none' : fill.ref}
        stroke={strokeW > 0 ? stroke.ref : 'none'}
        strokeWidth={strokeW}
        strokeDasharray={el.dash && el.dash > 0 ? `${el.dash} ${el.dash * 0.7}` : undefined}
      />
    </svg>
  );
}

/**
 * Authored size an element settles at (last key of its track, else the static value).
 * The circle decision uses it so it stays fixed over time: deciding per frame would pop
 * a growing ellipse from stretched to round the moment w and h come within tolerance.
 */
function restingSize(el: GraphicElement, prop: 'w' | 'h'): number {
  const track = el.tracks.find((tr) => tr.prop === prop);
  if (!track?.keys.length) return el[prop];
  return [...track.keys].sort((a, b) => a.t - b.t)[track.keys.length - 1].v;
}

const SHADOWED = new Set(['rect', 'ellipse', 'object']);
const FITTED = new Set(['rect', 'ellipse', 'ring', 'object', 'icon', 'path', 'chart']);

function ElementView({
  el,
  elements,
  nodes,
  t,
  preset,
  frameMin,
  ink,
  elevated,
  dropShadow,
}: {
  el: GraphicElement;
  elements: GraphicElement[];
  nodes: Map<string, ResolvedNode>;
  t: number;
  preset: StylePreset;
  frameMin: number;
  ink: string;
  elevated: string | null;
  dropShadow: string | null;
}) {
  const id = svgId(el.id, useId());
  const node = nodes.get(el.id);
  if (!node?.valid) return null;
  const directed = el.type === 'line' || el.type === 'arrow';
  const w = directed ? Math.max(Math.abs(node.dx), Math.abs(node.dy), 2) : Math.max(0, node.w);
  const h = directed ? Math.max(8, frameMin * 0.01) : Math.max(0, node.h);
  const accent = preset.palette.accent;
  const isText = el.type === 'text' || el.type === 'math';
  const fallback = isText ? ink : accent;
  const fill = cssPaint(el.fill, fallback);
  const fillBase = baseColor(el.fill, fallback);
  const strokeBase = el.stroke ? baseColor(el.stroke, accent) : null;
  const sw = Math.max(0, el.strokeWidth) * frameMin;
  const kids = elements.filter((c) => c.parent === el.id);
  const box: CSSProperties = {
    position: 'absolute',
    left: node.x,
    top: node.y,
    width: directed ? Math.max(Math.abs(node.dx), sw || 2) : w,
    height: directed ? Math.max(Math.abs(node.dy), sw || 2) : h,
    transform: `rotate(${node.rotation}deg) scale(${node.scale})`,
    transformOrigin: 'center center',
    opacity: node.opacity,
    overflow: el.clip ? 'hidden' : 'visible',
    pointerEvents: 'none',
  };
  const children = kids.map((k) => (
    <ElementView key={k.id} el={k} elements={elements} nodes={nodes} t={t} preset={preset} frameMin={frameMin} ink={ink} elevated={elevated} dropShadow={dropShadow} />
  ));

  // Shapes keep their intrinsic proportions inside the box (explicit aspect, or circles).
  const rawAspect = (el as { aspect?: unknown }).aspect;
  const aspect = FITTED.has(el.type)
    ? shapeAspect(el.type, restingSize(el, 'w'), restingSize(el, 'h'), typeof rawAspect === 'number' ? rawAspect : null)
    : null;
  const fit = aspect ? fitAspectBox(w, h, aspect) : { x: 0, y: 0, w, h };

  let body: ReactNode = null;
  if (isText) {
    const size = Math.max(10, el.fontSize * frameMin);
    const text = el.text ?? '';
    body = (
      <div
        dir={el.dir}
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: el.align === 'start' ? 'flex-start' : el.align === 'end' ? 'flex-end' : 'center',
          textAlign: el.align,
          fontFamily: fontStack(el.type === 'math' ? preset.bodyFont : preset.headingFont),
          fontWeight: el.weight,
          fontSize: size,
          // Hebrew glyphs (and niqqud) need more leading than Latin caps.
          lineHeight: HEBREW.test(text) ? 1.25 : 1.15,
          color: fillBase,
          textRendering: 'optimizeLegibility',
          fontKerning: 'normal',
          fontFeatureSettings: el.type === 'math' ? '"tnum" 1, "lnum" 1' : undefined,
          textShadow: elevated === null ? '0 2px 16px rgba(0,0,0,0.45)' : elevated === 'none' ? undefined : '0 1px 0 rgba(0,0,0,0.25)',
          whiteSpace: 'pre-wrap',
        }}
      >
        {el.type === 'math' ? <MathText text={text} color={fillBase} size={size} /> : el.text}
      </div>
    );
  } else if (el.type === 'rect') {
    // A stroke with no fill is an outline. Both null keeps the old accent block.
    const outline = !el.fill && !!el.stroke;
    const borderW = outline ? (sw > 0 ? sw : Math.max(2, frameMin * 0.004)) : sw;
    body = (
      <div
        style={{
          width: '100%',
          height: '100%',
          borderRadius: el.radius * frameMin,
          background: outline ? 'transparent' : fill,
          border: borderW > 0 ? `${borderW}px ${el.dash && el.dash > 0 ? 'dashed' : 'solid'} ${strokeBase ?? fillBase}` : undefined,
          boxSizing: 'border-box',
        }}
      />
    );
  } else if (el.type === 'ellipse' || el.type === 'ring') {
    body = <EllipseShape el={el} w={fit.w} h={fit.h} sw={sw} frameMin={frameMin} accent={accent} id={id} />;
  } else if (directed) {
    body = <LineShape el={el} node={node} frameMin={frameMin} sw={sw} accent={accent} id={id} />;
  } else if (el.type === 'path' && el.path) {
    body = <PathShape el={el} w={fit.w} h={fit.h} draw={node.draw} frameMin={frameMin} accent={accent} id={id} />;
  } else if (el.type === 'object') {
    body = <ProceduralObject name={el.asset || el.text || 'object'} paint={el.fill} fallback={accent} detail={el.seed || 2} />;
  } else if (el.type === 'icon' && el.icon && ICONS[el.icon as IconName]) {
    body = (
      <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <IconGlyph name={el.icon as IconName} paint={el.fill} fallback={accent} size={Math.min(fit.w, fit.h) * 0.72} id={id} />
      </div>
    );
  } else if (el.type === 'chart') {
    const values = el.values.length ? el.values : [0];
    const mode = el.asset === 'line' || el.asset === 'scatter' ? el.asset : 'bar';
    const max = Math.max(...values.map((v) => Math.abs(v)), 0.001);
    const cw = fit.w;
    const ch = fit.h;
    if (mode === 'bar') {
      body = (
        <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'flex-end', gap: cw * 0.04, borderBottom: `${Math.max(1, sw || 2)}px solid ${strokeBase ?? 'rgba(127,127,127,0.45)'}` }}>
          {values.map((v, i) => {
            const grow = Math.min(1, Math.max(0, (t - i * 0.06) / 0.45));
            return (
              <div key={i} style={{ flex: 1, height: '100%', display: 'flex', flexDirection: 'column', justifyContent: 'flex-end', alignItems: 'center' }}>
                <div style={{ width: '70%', height: `${(Math.abs(v) / max) * 86 * grow}%`, background: fill, borderRadius: frameMin * 0.006 }} />
                {el.labels[i] ? <div dir="auto" style={{ marginTop: 4, fontSize: frameMin * 0.022, color: preset.palette.muted, fontFamily: fontStack(preset.bodyFont) }}>{el.labels[i]}</div> : null}
              </div>
            );
          })}
        </div>
      );
    } else {
      const xy = values.map((v, i) => ({
        x: values.length === 1 ? cw / 2 : (i / (values.length - 1)) * cw,
        y: ch - (Math.abs(v) / max) * ch * 0.86,
      }));
      const space = { x: 0, y: 0, w: Math.max(1, cw), h: Math.max(1, ch) };
      const series = svgPaint(el.fill, accent, `${id}-c`, space);
      const axis = el.stroke ? svgPaint(el.stroke, accent, `${id}-a`, space) : { ref: ink, def: null };
      body = (
        <svg viewBox={`0 0 ${Math.max(1, cw)} ${Math.max(1, ch)}`} width="100%" height="100%">
          {series.def || axis.def ? (
            <defs>
              {series.def}
              {axis.def}
            </defs>
          ) : null}
          <line x1="0" y1={ch - 1} x2={cw} y2={ch - 1} stroke={axis.ref} strokeWidth="2" />
          {mode === 'line' ? <polyline points={xy.map((p) => `${p.x},${p.y}`).join(' ')} fill="none" stroke={series.ref} strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" /> : null}
          {xy.map((p, i) => (
            <circle key={i} cx={p.x} cy={p.y} r={Math.max(3, frameMin * 0.006)} fill={series.ref} />
          ))}
        </svg>
      );
    }
  } else if (el.type === 'particles') {
    const follow = el.link?.startsWith('follow ') ? el.link.split(/\s+/) : null;
    const target = follow ? elements.find((e) => e.id === follow[1] && e.path) : undefined;
    const count = Math.max(4, Math.min(24, Math.round(el.values[0] || 12)));
    const rand = mulberry32(el.seed || 1);
    if (target?.path && follow?.includes('spread')) {
      const measured = measurePath(target.path, { width: w, height: h });
      const mode = follow[2] === 'reverse' || follow[2] === 'pingpong' || follow[2] === 'repeat' ? follow[2] : 'forward';
      body = (
        <div style={{ position: 'relative', width: '100%', height: '100%' }}>
          {measured.ok
            ? Array.from({ length: count }, (_, i) => {
                const u = travelU((i / count + node.draw) % 1, mode);
                const p = pointAlong(measured.measured, u, mode);
                return <div key={i} style={{ position: 'absolute', left: p.x, top: p.y, width: Math.max(3, frameMin * 0.008), height: Math.max(3, frameMin * 0.008), borderRadius: 99, background: fill, transform: 'translate(-50%, -50%)' }} />;
              })
            : null}
        </div>
      );
    } else {
      const dots = Array.from({ length: count }, () => ({ x: rand(), y: rand(), r: 0.3 + rand() * 0.7, phase: rand() }));
      body = (
        <div style={{ position: 'relative', width: '100%', height: '100%' }}>
          {dots.map((d, i) => (
            <div key={i} style={{ position: 'absolute', left: `${d.x * 100}%`, top: `${(((d.y + t * (0.15 + d.phase) * (el.values[1] ?? 1)) % 1) + 1) % 1 * 100}%`, width: Math.max(2, d.r * frameMin * 0.012), height: Math.max(2, d.r * frameMin * 0.012), borderRadius: 99, background: fill, opacity: 0.35 + 0.65 * d.r }} />
          ))}
        </div>
      );
    }
  }

  // The shadow follows the drawn shape (alpha), not the rectangular element box.
  const shadow = dropShadow && SHADOWED.has(el.type) ? dropShadow : undefined;
  const wrapped =
    body === null || directed
      ? body
      : (
          <div style={{ position: 'absolute', left: fit.x, top: fit.y, width: fit.w, height: fit.h, filter: shadow }}>
            {body}
          </div>
        );

  return (
    <div style={box}>
      {wrapped}
      {children}
    </div>
  );
}

export function GraphicView({ graphic, preset }: { graphic: TimelineGraphic; preset: StylePreset }) {
  const frame = useCurrentFrame();
  const { width, height } = useVideoConfig();
  const t = graphic.durationInFrames <= 1 ? 1 : frame / (graphic.durationInFrames - 1);
  const look = graphicLook(graphic.look);
  const bg =
    graphic.background === 'solid'
      ? cssPaint(graphic.color, look?.background ?? '#0b1220')
      : graphic.background === 'dim'
        ? 'rgba(0,0,0,0.5)'
        : 'transparent';
  const nodes = resolveElements(graphic.elements, t, width, height);
  const roots = graphic.elements.filter((e) => !e.parent || !graphic.elements.some((p) => p.id === e.parent));
  const frameMin = Math.min(width, height);
  const ink = look?.ink ?? preset.palette.text;
  const elevated = look ? look.shadow : null;
  const dropShadow = look ? shadowFilter(look.shadow) : null;
  return (
    <AbsoluteFill style={{ background: bg, overflow: 'hidden' }}>
      {roots.map((el) => (
        <ElementView key={el.id} el={el} elements={graphic.elements} nodes={nodes} t={t} preset={preset} frameMin={frameMin} ink={ink} elevated={elevated} dropShadow={dropShadow} />
      ))}
    </AbsoluteFill>
  );
}
