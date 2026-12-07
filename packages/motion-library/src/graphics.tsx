import type { CSSProperties, ReactNode } from 'react';
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from 'remotion';
import {
  graphicLook,
  measurePath,
  pointAlong,
  resolveElements,
  travelU,
  type GraphicElement,
  type ResolvedNode,
  type StylePreset,
  type TimelineGraphic,
} from '@vf/contracts';
import { fontStack } from './fonts';
import { ICONS } from './icons';
import { ProceduralObject } from './objects';

const FALLBACK = '#f8fafc';

function paint(value: string | null, fallback: string): string {
  if (!value) return fallback;
  const linear = /^linear\((-?\d+),(#[0-9a-f]{6}(?:,#[0-9a-f]{6}){1,2})\)$/.exec(value);
  if (linear) return `linear-gradient(${linear[1]}deg, ${linear[2].split(',').join(', ')})`;
  const radial = /^radial\((#[0-9a-f]{6}(?:,#[0-9a-f]{6}){1,2})\)$/.exec(value);
  if (radial) return `radial-gradient(circle, ${radial[1].split(',').join(', ')})`;
  return value;
}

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

function PathShape({ el, node, fill, stroke }: { el: GraphicElement; node: ResolvedNode; fill: string; stroke: string }) {
  const w = Math.max(1, Math.abs(node.w));
  const h = Math.max(1, Math.abs(node.h));
  const measured = el.path ? measurePath(el.path, { width: w, height: h }) : null;
  if (!measured?.ok) return null;
  const draw = Math.min(1, Math.max(0, node.draw));
  return (
    <svg viewBox={`0 0 ${w} ${h}`} width="100%" height="100%" style={{ overflow: 'visible' }}>
      {measured.measured.subpaths.map((sub, index) => {
        const shown = sub.length * (index === measured.measured.subpath ? draw : 1);
        const pts = sub.points.map((p) => `${p.x.toFixed(2)},${p.y.toFixed(2)}`).join(' ');
        return (
          <polyline
            key={index}
            points={pts}
            fill={el.fill ? fill : 'none'}
            stroke={stroke === 'none' ? fill : stroke}
            strokeWidth={Math.max(1.25, el.strokeWidth * Math.min(w, h) * 4)}
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeDasharray={el.dash && el.dash > 0 ? `${el.dash} ${el.dash * 0.7}` : `${sub.length} ${sub.length}`}
            strokeDashoffset={el.dash && el.dash > 0 ? 0 : sub.length - shown}
          />
        );
      })}
    </svg>
  );
}

function ElementView({
  el,
  elements,
  nodes,
  t,
  preset,
  frameMin,
  ink,
  elevated,
}: {
  el: GraphicElement;
  elements: GraphicElement[];
  nodes: Map<string, ResolvedNode>;
  t: number;
  preset: StylePreset;
  frameMin: number;
  ink: string;
  elevated: string | null;
}) {
  const node = nodes.get(el.id);
  if (!node?.valid) return null;
  const directed = el.type === 'line' || el.type === 'arrow';
  const w = directed ? Math.max(Math.abs(node.dx), Math.abs(node.dy), 2) : Math.max(0, node.w);
  const h = directed ? Math.max(8, frameMin * 0.01) : Math.max(0, node.h);
  const fill = paint(el.fill, el.type === 'text' || el.type === 'math' ? ink : preset.palette.accent);
  const stroke = el.stroke ? paint(el.stroke, preset.palette.accent) : 'none';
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
    boxShadow: elevated && (el.type === 'rect' || el.type === 'ellipse' || el.type === 'object') ? elevated : undefined,
  };
  const children = kids.map((k) => (
    <ElementView key={k.id} el={k} elements={elements} nodes={nodes} t={t} preset={preset} frameMin={frameMin} ink={ink} elevated={elevated} />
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
          textShadow: elevated === null ? '0 2px 16px rgba(0,0,0,0.45)' : elevated === 'none' ? undefined : '0 1px 0 rgba(0,0,0,0.25)',
          whiteSpace: 'pre-wrap',
        }}
      >
        {el.type === 'math' ? <MathText text={el.text ?? ''} color={fill} size={size} /> : el.text}
      </div>
    );
  } else if (el.type === 'rect' || el.type === 'ellipse' || el.type === 'ring') {
    body = (
      <div
        style={{
          width: '100%',
          height: '100%',
          borderRadius: el.type === 'rect' ? el.radius * frameMin : 9999,
          background: el.type === 'ring' ? 'transparent' : fill,
          border: `${Math.max(el.type === 'ring' ? frameMin * 0.008 : 0, sw)}px solid ${stroke === 'none' ? fill : stroke}`,
          boxSizing: 'border-box',
        }}
      />
    );
  } else if (el.type === 'line' || el.type === 'arrow') {
    const len = Math.hypot(node.dx, node.dy) || 1;
    const angle = (Math.atan2(node.dy, node.dx) * 180) / Math.PI;
    const shown = len * Math.min(1, Math.max(0, node.draw));
    body = (
      <div style={{ position: 'absolute', left: 0, top: 0, width: shown, height: Math.max(2, sw || frameMin * 0.004), background: el.dash ? 'transparent' : fill, backgroundImage: el.dash ? `repeating-linear-gradient(90deg, ${fill} 0 ${el.dash}px, transparent ${el.dash}px ${el.dash * 1.7}px)` : undefined, transform: `rotate(${angle}deg)`, transformOrigin: '0 50%', borderRadius: 99 }}>
        {el.type === 'arrow' && node.draw > 0.85 ? (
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
    body = <PathShape el={el} node={node} fill={fill} stroke={stroke} />;
  } else if (el.type === 'object') {
    body = <ProceduralObject name={el.asset || el.text || 'object'} fill={fill} detail={el.seed || 2} />;
  } else if (el.type === 'icon' && el.icon && ICONS[el.icon as keyof typeof ICONS]) {
    const Icon = ICONS[el.icon as keyof typeof ICONS];
    body = (
      <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <Icon size={Math.min(w, h) * 0.72} color={fill} strokeWidth={1.8} />
      </div>
    );
  } else if (el.type === 'chart') {
    const values = el.values.length ? el.values : [0];
    const mode = el.asset === 'line' || el.asset === 'scatter' ? el.asset : 'bar';
    const max = Math.max(...values.map((v) => Math.abs(v)), 0.001);
    if (mode === 'bar') {
      body = (
        <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'flex-end', gap: w * 0.04, borderBottom: `${Math.max(1, sw || 2)}px solid ${stroke === 'none' ? 'rgba(127,127,127,0.45)' : stroke}` }}>
          {values.map((v, i) => {
            const grow = Math.min(1, Math.max(0, (t - i * 0.06) / 0.45));
            return (
            <div key={i} style={{ flex: 1, height: '100%', display: 'flex', flexDirection: 'column', justifyContent: 'flex-end', alignItems: 'center' }}>
              <div style={{ width: '70%', height: `${(Math.abs(v) / max) * 86 * grow}%`, background: fill, borderRadius: frameMin * 0.006 }} />
              {el.labels[i] ? <div dir="auto" style={{ marginTop: 4, fontSize: frameMin * 0.022, color: preset.palette.muted, fontFamily: fontStack(preset.bodyFont) }}>{el.labels[i]}</div> : null}
            </div>
          );})}
        </div>
      );
    } else {
      const pts = values.map((v, i) => {
        const x = values.length === 1 ? w / 2 : (i / (values.length - 1)) * w;
        const y = h - (Math.abs(v) / max) * h * 0.86;
        return `${x},${y}`;
      });
      body = (
        <svg viewBox={`0 0 ${w} ${h}`} width="100%" height="100%">
          <line x1="0" y1={h - 1} x2={w} y2={h - 1} stroke={stroke === 'none' ? ink : stroke} strokeWidth="2" />
          {mode === 'line' ? <polyline points={pts.join(' ')} fill="none" stroke={fill} strokeWidth="3" /> : null}
          {values.map((v, i) => {
            const x = values.length === 1 ? w / 2 : (i / (values.length - 1)) * w;
            const y = h - (Math.abs(v) / max) * h * 0.86;
            return <circle key={i} cx={x} cy={y} r={Math.max(3, frameMin * 0.006)} fill={fill} />;
          })}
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
  const look = graphicLook(graphic.look);
  const bg =
    graphic.background === 'solid'
      ? paint(graphic.color, look?.background ?? '#0b1220')
      : graphic.background === 'dim'
        ? 'rgba(0,0,0,0.5)'
        : 'transparent';
  const nodes = resolveElements(graphic.elements, t, width, height);
  const roots = graphic.elements.filter((e) => !e.parent || !graphic.elements.some((p) => p.id === e.parent));
  const frameMin = Math.min(width, height);
  const ink = look?.ink ?? preset.palette.text;
  const elevated = look ? look.shadow : null;
  return (
    <AbsoluteFill style={{ background: bg, overflow: 'hidden' }}>
      {roots.map((el) => (
        <ElementView key={el.id} el={el} elements={graphic.elements} nodes={nodes} t={t} preset={preset} frameMin={frameMin} ink={ink} elevated={elevated} />
      ))}
    </AbsoluteFill>
  );
}
