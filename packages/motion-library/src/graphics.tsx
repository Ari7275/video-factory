import type { CSSProperties, ReactNode } from 'react';
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from 'remotion';
import {
  sampleTrack,
  type GraphicElement,
  type GraphicTrackProp,
  type StylePreset,
  type TimelineGraphic,
} from '@vf/contracts';
import { fontStack } from './fonts';
import { ICONS } from './icons';

const FALLBACK = '#f8fafc';

function paint(value: string | null, fallback: string): string {
  if (!value) return fallback;
  const linear = /^linear\((-?\d+),(#[0-9a-f]{6}),(#[0-9a-f]{6})\)$/.exec(value);
  if (!linear) return value;
  return `linear-gradient(${linear[1]}deg, ${linear[2]}, ${linear[3]})`;
}

function track(el: GraphicElement, prop: GraphicTrackProp, t: number, fallback: number) {
  return sampleTrack(el.tracks, prop, t, fallback);
}

interface Bounds {
  x: number;
  y: number;
  w: number;
  h: number;
}

function mulberry32(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** Point along a 0..100 polyline of M/L/C commands, for motion-along-path. */
function pointOnPath(d: string, u: number): { x: number; y: number } {
  const tokens = d.match(/[MmLlCcQqHhVvZz]|-?\d*\.?\d+(?:e-?\d+)?/g) ?? [];
  const pts: { x: number; y: number }[] = [];
  let i = 0;
  let cx = 0;
  let cy = 0;
  let sx = 0;
  let sy = 0;
  const num = () => Number(tokens[i++]);
  while (i < tokens.length) {
    const cmd = tokens[i++];
    if (!cmd || /[0-9-]/.test(cmd[0])) break;
    if (cmd === 'M' || cmd === 'L') {
      cx = num();
      cy = num();
      if (cmd === 'M') {
        sx = cx;
        sy = cy;
      }
      pts.push({ x: cx, y: cy });
    } else if (cmd === 'm' || cmd === 'l') {
      cx += num();
      cy += num();
      pts.push({ x: cx, y: cy });
    } else if (cmd === 'H') {
      cx = num();
      pts.push({ x: cx, y: cy });
    } else if (cmd === 'V') {
      cy = num();
      pts.push({ x: cx, y: cy });
    } else if (cmd === 'C' || cmd === 'c') {
      const rel = cmd === 'c';
      const x1 = num();
      const y1 = num();
      const x2 = num();
      const y2 = num();
      const x = num();
      const y = num();
      const p0 = { x: cx, y: cy };
      const p1 = rel ? { x: cx + x1, y: cy + y1 } : { x: x1, y: y1 };
      const p2 = rel ? { x: cx + x2, y: cy + y2 } : { x: x2, y: y2 };
      const p3 = rel ? { x: cx + x, y: cy + y } : { x, y };
      for (let s = 1; s <= 8; s++) {
        const t = s / 8;
        const mt = 1 - t;
        pts.push({
          x: mt ** 3 * p0.x + 3 * mt ** 2 * t * p1.x + 3 * mt * t ** 2 * p2.x + t ** 3 * p3.x,
          y: mt ** 3 * p0.y + 3 * mt ** 2 * t * p1.y + 3 * mt * t ** 2 * p2.y + t ** 3 * p3.y,
        });
      }
      cx = p3.x;
      cy = p3.y;
    } else if (cmd === 'Z' || cmd === 'z') {
      pts.push({ x: sx, y: sy });
      cx = sx;
      cy = sy;
    } else break;
  }
  if (pts.length < 2) return pts[0] ?? { x: 0, y: 0 };
  const lens = [0];
  for (let k = 1; k < pts.length; k++) {
    lens.push(lens[k - 1] + Math.hypot(pts[k].x - pts[k - 1].x, pts[k].y - pts[k - 1].y));
  }
  const target = Math.min(1, Math.max(0, u)) * lens[lens.length - 1];
  let k = 1;
  while (k < lens.length - 1 && lens[k] < target) k++;
  const span = lens[k] - lens[k - 1] || 1;
  const f = (target - lens[k - 1]) / span;
  return { x: pts[k - 1].x + (pts[k].x - pts[k - 1].x) * f, y: pts[k - 1].y + (pts[k].y - pts[k - 1].y) * f };
}

function MathText({ text, color, size }: { text: string; color: string; size: number }) {
  const tokens = text.split(/(\s+)/);
  return (
    <span style={{ color, fontSize: size, fontVariantNumeric: 'tabular-nums' }}>
      {tokens.map((tok, i) => {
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

function ElementView({
  el,
  elements,
  t,
  bounds,
  preset,
  frameMin,
}: {
  el: GraphicElement;
  elements: GraphicElement[];
  t: number;
  bounds: Bounds;
  preset: StylePreset;
  frameMin: number;
}) {
  const along = el.tracks.some((tr) => tr.prop === 'along') && el.path ? track(el, 'along', t, 0) : null;
  const alongPt = along !== null && el.path ? pointOnPath(el.path, along) : null;
  const xFrac = track(el, 'x', t, el.x);
  const yFrac = track(el, 'y', t, el.y);
  const x = alongPt ? bounds.x + (alongPt.x / 100) * bounds.w : bounds.x + xFrac * bounds.w;
  const y = alongPt ? bounds.y + (alongPt.y / 100) * bounds.h : bounds.y + yFrac * bounds.h;
  const wRaw = track(el, 'w', t, el.w) * bounds.w;
  const hRaw = track(el, 'h', t, el.h) * bounds.h;
  const directed = el.type === 'line' || el.type === 'arrow';
  const w = directed ? wRaw : Math.max(0, wRaw);
  const h = directed ? hRaw : Math.max(0, hRaw);
  const rot = track(el, 'rotation', t, el.rotation);
  const scale = track(el, 'scale', t, 1);
  const opacity = Math.min(1, Math.max(0, track(el, 'opacity', t, el.opacity)));
  const draw = track(el, 'draw', t, 1);
  const fill = paint(el.fill, el.type === 'text' || el.type === 'math' ? preset.palette.text : preset.palette.accent);
  const stroke = el.stroke ? paint(el.stroke, preset.palette.accent) : 'none';
  const sw = Math.max(0, el.strokeWidth) * frameMin;
  const kids = elements.filter((c) => c.parent === el.id);
  const box: CSSProperties = {
    position: 'absolute',
    left: x,
    top: y,
    width: directed ? Math.max(Math.abs(w), sw || 2) : w,
    height: directed ? Math.max(Math.abs(h), sw || 2) : h,
    transform: `rotate(${rot}deg) scale(${scale})`,
    transformOrigin: 'center center',
    opacity,
    overflow: el.clip ? 'hidden' : 'visible',
    pointerEvents: 'none',
  };
  const childBounds: Bounds = { x: 0, y: 0, w: box.width as number, h: box.height as number };
  const children = kids.map((k) => (
    <ElementView key={k.id} el={k} elements={elements} t={t} bounds={childBounds} preset={preset} frameMin={frameMin} />
  ));

  let body: ReactNode = null;
  if (el.type === 'text' || el.type === 'math') {
    const size = Math.max(10, el.fontSize * frameMin);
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
          lineHeight: 1.15,
          color: fill,
          textShadow: '0 2px 16px rgba(0,0,0,0.45)',
          whiteSpace: 'pre-wrap',
        }}
      >
        {el.type === 'math' ? <MathText text={el.text ?? ''} color={fill} size={size} /> : el.text}
      </div>
    );
  } else if (el.type === 'rect' || el.type === 'ellipse') {
    body = (
      <div
        style={{
          width: '100%',
          height: '100%',
          borderRadius: el.type === 'ellipse' ? 9999 : el.radius * frameMin,
          background: fill,
          border: sw ? `${sw}px solid ${stroke}` : 'none',
          boxSizing: 'border-box',
        }}
      />
    );
  } else if (el.type === 'line' || el.type === 'arrow') {
    const len = Math.hypot(w, h) || 1;
    const angle = (Math.atan2(h, w) * 180) / Math.PI;
    body = (
      <div style={{ position: 'absolute', left: 0, top: 0, width: len * Math.min(1, Math.max(0, draw)), height: Math.max(2, sw || frameMin * 0.004), background: fill, transform: `rotate(${angle}deg)`, transformOrigin: '0 50%', borderRadius: 99 }}>
        {el.type === 'arrow' && draw > 0.85 ? (
          <div
            style={{
              position: 'absolute',
              right: -frameMin * 0.012,
              top: '50%',
              width: 0,
              height: 0,
              borderTop: `${frameMin * 0.012}px solid transparent`,
              borderBottom: `${frameMin * 0.012}px solid transparent`,
              borderLeft: `${frameMin * 0.018}px solid ${fill}`,
              transform: 'translateY(-50%)',
            }}
          />
        ) : null}
      </div>
    );
  } else if (el.type === 'path' && el.path) {
    const dashes = 400;
    body = (
      <svg viewBox="0 0 100 100" width="100%" height="100%" style={{ overflow: 'visible' }}>
        <path
          d={el.path}
          fill={el.fill ? fill : 'none'}
          stroke={stroke === 'none' ? fill : stroke}
          strokeWidth={Math.max(0.6, (sw / Math.max(w, h, 1)) * 100)}
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeDasharray={dashes}
          strokeDashoffset={dashes * (1 - Math.min(1, Math.max(0, draw)))}
        />
      </svg>
    );
  } else if (el.type === 'icon' && el.icon && ICONS[el.icon as keyof typeof ICONS]) {
    const Icon = ICONS[el.icon as keyof typeof ICONS];
    body = (
      <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <Icon size={Math.min(w, h) * 0.72} color={fill} strokeWidth={1.8} />
      </div>
    );
  } else if (el.type === 'chart') {
    const values = el.values.length ? el.values : [0];
    const max = Math.max(...values.map((v) => Math.abs(v)), 0.001);
    body = (
      <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'flex-end', gap: w * 0.04, borderBottom: `${Math.max(1, sw || 2)}px solid ${stroke === 'none' ? 'rgba(255,255,255,0.35)' : stroke}` }}>
        {values.map((v, i) => {
          const grow = Math.min(1, Math.max(0, (t - i * 0.06) / 0.45));
          return (
            <div key={i} style={{ flex: 1, height: '100%', display: 'flex', flexDirection: 'column', justifyContent: 'flex-end', alignItems: 'center' }}>
              <div style={{ width: '70%', height: `${(Math.abs(v) / max) * 86 * grow}%`, background: fill, borderRadius: frameMin * 0.006 }} />
              {el.labels[i] ? (
                <div dir="auto" style={{ marginTop: 4, fontSize: frameMin * 0.022, color: preset.palette.muted, fontFamily: fontStack(preset.bodyFont) }}>
                  {el.labels[i]}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
    );
  } else if (el.type === 'particles') {
    const count = Math.max(4, Math.min(40, Math.round(el.values[0] || 16)));
    const rand = mulberry32(el.seed || 1);
    const dots = Array.from({ length: count }, () => ({ x: rand(), y: rand(), r: 0.3 + rand() * 0.7, phase: rand() }));
    body = (
      <div style={{ position: 'relative', width: '100%', height: '100%' }}>
        {dots.map((d, i) => (
          <div
            key={i}
            style={{
              position: 'absolute',
              left: `${d.x * 100}%`,
              top: `${(((d.y + t * (0.15 + d.phase) * (el.values[1] ?? 1)) % 1) + 1) % 1 * 100}%`,
              width: Math.max(2, d.r * frameMin * 0.012),
              height: Math.max(2, d.r * frameMin * 0.012),
              borderRadius: 99,
              background: fill,
              opacity: 0.35 + 0.65 * d.r,
            }}
          />
        ))}
      </div>
    );
  }

  return (
    <div style={box}>
      {body}
      {children}
    </div>
  );
}

export function GraphicView({ graphic, preset }: { graphic: TimelineGraphic; preset: StylePreset }) {
  const frame = useCurrentFrame();
  const { width, height } = useVideoConfig();
  const t = graphic.durationInFrames <= 1 ? 1 : frame / (graphic.durationInFrames - 1);
  const bg =
    graphic.background === 'solid'
      ? paint(graphic.color, '#0b1220')
      : graphic.background === 'dim'
        ? 'rgba(0,0,0,0.5)'
        : 'transparent';
  const roots = graphic.elements.filter((e) => !e.parent || !graphic.elements.some((p) => p.id === e.parent));
  const frameMin = Math.min(width, height);
  return (
    <AbsoluteFill style={{ background: bg, overflow: 'hidden' }}>
      {roots.map((el) => (
        <ElementView key={el.id} el={el} elements={graphic.elements} t={t} bounds={{ x: 0, y: 0, w: width, h: height }} preset={preset} frameMin={frameMin} />
      ))}
    </AbsoluteFill>
  );
}
