import type { CSSProperties, ReactNode } from 'react';
import { AbsoluteFill, interpolate, useCurrentFrame, useVideoConfig } from 'remotion';
import type { MotionScene, StylePreset } from '@vf/contracts';
import { enter, exit, fitFont, parseStat, type AnimCtx } from './anim';
import { fontStack } from './fonts';
import { ICONS } from './icons';

export interface SceneProps {
  scene: MotionScene;
  preset: StylePreset;
  motion: number;
  rtl: boolean;
}

function useCtx(scene: MotionScene, motion: number): AnimCtx & { u: number; width: number; height: number } {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  return { frame, fps, duration: scene.durationInFrames, motion, u: Math.min(width, height) / 1080, width, height };
}

function placementStyle(placement: MotionScene['placement'], height: number, width: number): CSSProperties {
  const tall = height > width;
  const pad = tall ? height * 0.12 : height * 0.08;
  if (placement === 'top') return { justifyContent: 'flex-start', paddingTop: pad };
  if (placement === 'bottom') return { justifyContent: 'flex-end', paddingBottom: tall ? height * 0.3 : height * 0.16 };
  return { justifyContent: 'center' };
}

function Layer({ children, style }: { children: ReactNode; style?: CSSProperties }) {
  return (
    <AbsoluteFill style={{ alignItems: 'center', display: 'flex', flexDirection: 'column', ...style }}>{children}</AbsoluteFill>
  );
}

function Card({
  preset,
  u,
  rtl,
  children,
  style,
}: {
  preset: StylePreset;
  u: number;
  rtl: boolean;
  children: ReactNode;
  style?: CSSProperties;
}) {
  const side = rtl ? 'borderRight' : 'borderLeft';
  return (
    <div
      dir={rtl ? 'rtl' : 'ltr'}
      style={{
        background: preset.palette.surface,
        border: `${2 * u}px solid ${preset.palette.surfaceBorder}`,
        [side]: `${10 * u}px solid ${preset.palette.accent}`,
        borderRadius: 28 * u,
        padding: `${34 * u}px ${44 * u}px`,
        backdropFilter: `blur(${18 * u}px)`,
        boxShadow: `0 ${24 * u}px ${70 * u}px rgba(0,0,0,0.45)`,
        maxWidth: '86%',
        color: preset.palette.text,
        ...style,
      }}
    >
      {children}
    </div>
  );
}

function IconBadge({ name, preset, size, scale = 1 }: { name: MotionScene['icon']; preset: StylePreset; size: number; scale?: number }) {
  const Icon = name ? ICONS[name] : null;
  if (!Icon) return null;
  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
        width: size * 1.7,
        height: size * 1.7,
        borderRadius: 99,
        background: preset.palette.accent,
        transform: `scale(${scale})`,
      }}
    >
      <Icon size={size} color={preset.palette.accentText} strokeWidth={2.4} />
    </span>
  );
}

function HookTitle({ scene, preset, motion, rtl }: SceneProps) {
  const c = useCtx(scene, motion);
  const words = scene.headline.split(/\s+/).filter(Boolean);
  const size = fitFont(scene.headline, 112 * c.u, 18);
  const out = exit(c);
  const bar = enter(c, 4 + words.length * 3, 90);
  return (
    <Layer style={{ ...placementStyle(scene.placement, c.height, c.width), opacity: out }}>
      <div
        dir={rtl ? 'rtl' : 'ltr'}
        style={{
          maxWidth: '88%',
          textAlign: 'center',
          fontFamily: fontStack(preset.headingFont),
          fontWeight: 800,
          fontSize: size,
          lineHeight: 1.08,
          color: preset.palette.text,
          textShadow: `0 ${6 * c.u}px ${30 * c.u}px rgba(0,0,0,0.55)`,
          letterSpacing: rtl ? 0 : -1.5 * c.u,
        }}
      >
        {words.map((w, k) => {
          const p = enter(c, k * 3);
          return (
            <span
              key={k}
              style={{
                display: 'inline-block',
                margin: `0 ${0.14 * size}px`,
                opacity: p,
                transform: `translateY(${(1 - p) * 60 * c.u * motion}px) scale(${0.85 + 0.15 * p})`,
              }}
            >
              {w}
            </span>
          );
        })}
      </div>
      <div
        style={{
          height: 12 * c.u,
          width: `${bar * 38}%`,
          marginTop: 22 * c.u,
          borderRadius: 99,
          background: preset.palette.accent,
        }}
      />
      {scene.subtext ? (
        <div
          dir={rtl ? 'rtl' : 'ltr'}
          style={{
            marginTop: 26 * c.u,
            maxWidth: '80%',
            textAlign: 'center',
            fontFamily: fontStack(preset.bodyFont),
            fontWeight: 500,
            fontSize: fitFont(scene.subtext, 46 * c.u, 40),
            color: preset.palette.muted,
            opacity: enter(c, 10),
          }}
        >
          {scene.subtext}
        </div>
      ) : null}
    </Layer>
  );
}

function KeyPoint({ scene, preset, motion, rtl }: SceneProps) {
  const c = useCtx(scene, motion);
  const p = enter(c);
  const out = exit(c);
  const dir = rtl ? -1 : 1;
  return (
    <Layer style={{ ...placementStyle(scene.placement, c.height, c.width), opacity: out * p }}>
      <Card
        preset={preset}
        u={c.u}
        rtl={rtl}
        style={{ transform: `translateX(${(1 - p) * -120 * c.u * motion * dir}px) scale(${0.94 + 0.06 * p})` }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 22 * c.u }}>
          <IconBadge name={scene.icon} preset={preset} size={40 * c.u} scale={enter(c, 4, 200)} />
          <div style={{ fontFamily: fontStack(preset.headingFont), fontWeight: 800, fontSize: fitFont(scene.headline, 64 * c.u, 28), lineHeight: 1.15 }}>
            {scene.headline}
          </div>
        </div>
        {scene.subtext ? (
          <div
            style={{
              marginTop: 14 * c.u,
              fontFamily: fontStack(preset.bodyFont),
              fontSize: fitFont(scene.subtext, 40 * c.u, 60),
              color: preset.palette.muted,
              lineHeight: 1.3,
              opacity: enter(c, 6),
            }}
          >
            {scene.subtext}
          </div>
        ) : null}
      </Card>
    </Layer>
  );
}

function BulletList({ scene, preset, motion, rtl }: SceneProps) {
  const c = useCtx(scene, motion);
  const p = enter(c);
  const out = exit(c);
  const items = scene.items.length ? scene.items : scene.subtext ? [scene.subtext] : [];
  const stagger = Math.max(4, Math.min(18, Math.floor((c.duration * 0.5) / Math.max(1, items.length))));
  return (
    <Layer style={{ ...placementStyle(scene.placement, c.height, c.width), opacity: out }}>
      <Card preset={preset} u={c.u} rtl={rtl} style={{ opacity: p, transform: `scale(${0.92 + 0.08 * p})`, minWidth: '62%' }}>
        <div style={{ fontFamily: fontStack(preset.headingFont), fontWeight: 800, fontSize: fitFont(scene.headline, 58 * c.u, 26), marginBottom: 18 * c.u }}>
          {scene.headline}
        </div>
        {items.map((item, k) => {
          const ip = enter(c, 6 + k * stagger);
          return (
            <div
              key={k}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 18 * c.u,
                marginTop: 14 * c.u,
                opacity: ip,
                transform: `translateY(${(1 - ip) * 24 * c.u * motion}px)`,
              }}
            >
              <div
                style={{
                  flex: 'none',
                  width: 40 * c.u,
                  height: 40 * c.u,
                  borderRadius: 99,
                  background: preset.palette.accent,
                  color: preset.palette.accentText,
                  fontFamily: fontStack(preset.headingFont),
                  fontWeight: 800,
                  fontSize: 24 * c.u,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                {k + 1}
              </div>
              <div style={{ fontFamily: fontStack(preset.bodyFont), fontWeight: 500, fontSize: fitFont(item, 42 * c.u, 30), lineHeight: 1.25 }}>
                {item}
              </div>
            </div>
          );
        })}
      </Card>
    </Layer>
  );
}

function Stat({ scene, preset, motion, rtl }: SceneProps) {
  const c = useCtx(scene, motion);
  const p = enter(c, 0, 110);
  const out = exit(c);
  const stat = parseStat(scene.value ?? scene.headline);
  const count = interpolate(c.frame, [0, Math.min(36, c.duration * 0.6)], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const eased = 1 - Math.pow(1 - count, 3);
  const shown =
    stat.number === null ? (scene.value ?? '') : `${stat.prefix}${(stat.number * eased).toFixed(stat.decimals)}${stat.suffix}`;
  return (
    <Layer style={{ ...placementStyle(scene.placement, c.height, c.width), opacity: out }}>
      <div dir={rtl ? 'rtl' : 'ltr'} style={{ textAlign: 'center', transform: `scale(${0.7 + 0.3 * p})`, opacity: p }}>
        <div
          style={{
            fontFamily: fontStack(preset.headingFont),
            fontWeight: 800,
            fontSize: fitFont(shown, 220 * c.u, 6),
            lineHeight: 1,
            color: preset.palette.accent,
            textShadow: `0 ${10 * c.u}px ${50 * c.u}px rgba(0,0,0,0.5)`,
            direction: 'ltr',
          }}
        >
          {shown}
        </div>
        {scene.value ? (
          <div
            style={{
              marginTop: 18 * c.u,
              fontFamily: fontStack(preset.bodyFont),
              fontWeight: 700,
              fontSize: fitFont(scene.headline, 52 * c.u, 30),
              color: preset.palette.text,
              textShadow: `0 ${4 * c.u}px ${20 * c.u}px rgba(0,0,0,0.6)`,
              opacity: enter(c, 8),
            }}
          >
            {scene.headline}
          </div>
        ) : null}
      </div>
    </Layer>
  );
}

function Quote({ scene, preset, motion, rtl }: SceneProps) {
  const c = useCtx(scene, motion);
  const p = enter(c, 0, 80);
  const out = exit(c, 12);
  return (
    <Layer style={{ ...placementStyle(scene.placement, c.height, c.width), opacity: out * p }}>
      <div dir={rtl ? 'rtl' : 'ltr'} style={{ maxWidth: '84%', textAlign: 'center', transform: `scale(${0.96 + 0.04 * p})` }}>
        <div style={{ fontFamily: 'Georgia, serif', fontSize: 180 * c.u, lineHeight: 0.6, color: preset.palette.accent }}>“</div>
        <div
          style={{
            fontFamily: fontStack(preset.bodyFont),
            fontWeight: 700,
            fontSize: fitFont(scene.headline, 66 * c.u, 40),
            lineHeight: 1.25,
            color: preset.palette.text,
            textShadow: `0 ${4 * c.u}px ${24 * c.u}px rgba(0,0,0,0.6)`,
          }}
        >
          {scene.headline}
        </div>
        {scene.subtext ? (
          <div style={{ marginTop: 20 * c.u, fontFamily: fontStack(preset.bodyFont), fontSize: 36 * c.u, color: preset.palette.muted }}>
            — {scene.subtext}
          </div>
        ) : null}
      </div>
    </Layer>
  );
}

function Chapter({ scene, preset, motion, rtl }: SceneProps) {
  const c = useCtx(scene, motion);
  const p = enter(c);
  const out = exit(c);
  return (
    <Layer style={{ justifyContent: 'flex-start', paddingTop: c.height * (c.height > c.width ? 0.1 : 0.07), opacity: out }}>
      <div
        dir={rtl ? 'rtl' : 'ltr'}
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 18 * c.u,
          padding: `${16 * c.u}px ${30 * c.u}px`,
          borderRadius: 99,
          background: preset.palette.surface,
          border: `${2 * c.u}px solid ${preset.palette.surfaceBorder}`,
          transform: `translateY(${(1 - p) * -80 * c.u * motion}px)`,
          opacity: p,
        }}
      >
        {scene.value ? (
          <span
            style={{
              fontFamily: fontStack(preset.headingFont),
              fontWeight: 800,
              fontSize: 34 * c.u,
              color: preset.palette.accentText,
              background: preset.palette.accent,
              borderRadius: 99,
              padding: `${4 * c.u}px ${16 * c.u}px`,
            }}
          >
            {scene.value}
          </span>
        ) : null}
        <IconBadge name={scene.icon} preset={preset} size={26 * c.u} />
        <span style={{ fontFamily: fontStack(preset.headingFont), fontWeight: 700, fontSize: fitFont(scene.headline, 44 * c.u, 26), color: preset.palette.text }}>
          {scene.headline}
        </span>
      </div>
    </Layer>
  );
}

function LowerThird({ scene, preset, motion, rtl }: SceneProps) {
  const c = useCtx(scene, motion);
  const p = enter(c);
  const out = exit(c);
  const dir = rtl ? 1 : -1;
  const tall = c.height > c.width;
  return (
    <AbsoluteFill
      style={{
        justifyContent: 'flex-end',
        alignItems: rtl ? 'flex-end' : 'flex-start',
        padding: `0 ${c.width * 0.07}px ${c.height * (tall ? 0.33 : 0.14)}px`,
        opacity: out,
      }}
    >
      <div dir={rtl ? 'rtl' : 'ltr'} style={{ transform: `translateX(${(1 - p) * 140 * c.u * motion * dir}px)`, opacity: p }}>
        <div
          style={{
            display: 'inline-block',
            background: preset.palette.accent,
            color: preset.palette.accentText,
            fontFamily: fontStack(preset.headingFont),
            fontWeight: 800,
            fontSize: fitFont(scene.headline, 50 * c.u, 22),
            padding: `${10 * c.u}px ${24 * c.u}px`,
            borderRadius: 12 * c.u,
          }}
        >
          {scene.headline}
        </div>
        {scene.subtext ? (
          <div
            style={{
              marginTop: 10 * c.u,
              display: 'inline-block',
              background: preset.palette.surface,
              color: preset.palette.text,
              fontFamily: fontStack(preset.bodyFont),
              fontWeight: 500,
              fontSize: 34 * c.u,
              padding: `${8 * c.u}px ${20 * c.u}px`,
              borderRadius: 10 * c.u,
              opacity: enter(c, 6),
            }}
          >
            {scene.subtext}
          </div>
        ) : null}
      </div>
    </AbsoluteFill>
  );
}

function Keyword({ scene, preset, motion, rtl }: SceneProps) {
  const c = useCtx(scene, motion);
  const p = enter(c, 0, 220);
  const out = exit(c, 6);
  const wobble = Math.sin(c.frame / 4) * 1.5 * motion * (1 - Math.min(1, c.frame / 20));
  return (
    <Layer style={{ ...placementStyle(scene.placement, c.height, c.width), opacity: out }}>
      <div
        dir={rtl ? 'rtl' : 'ltr'}
        style={{
          fontFamily: fontStack(preset.headingFont),
          fontWeight: 800,
          fontSize: fitFont(scene.headline, 150 * c.u, 9),
          color: preset.palette.accentText,
          background: preset.palette.accent,
          padding: `${8 * c.u}px ${36 * c.u}px`,
          borderRadius: 22 * c.u,
          transform: `scale(${0.4 + 0.6 * p}) rotate(${(rtl ? 2 : -2) + wobble}deg)`,
          boxShadow: `0 ${20 * c.u}px ${60 * c.u}px rgba(0,0,0,0.45)`,
          textTransform: preset.caption.uppercase ? 'uppercase' : 'none',
        }}
      >
        {scene.headline}
      </div>
    </Layer>
  );
}

function CallToAction({ scene, preset, motion, rtl }: SceneProps) {
  const c = useCtx(scene, motion);
  const p = enter(c, 0, 120);
  const out = exit(c);
  const pulse = 1 + Math.sin((c.frame / c.fps) * Math.PI * 2 * 0.9) * 0.035 * motion;
  return (
    <Layer style={{ ...placementStyle(scene.placement === 'top' ? 'top' : 'bottom', c.height, c.width), opacity: out }}>
      <div dir={rtl ? 'rtl' : 'ltr'} style={{ textAlign: 'center', opacity: p, transform: `translateY(${(1 - p) * 60 * c.u}px)` }}>
        {scene.icon ? (
          <div style={{ marginBottom: 18 * c.u }}>
            <IconBadge name={scene.icon} preset={preset} size={44 * c.u} scale={pulse} />
          </div>
        ) : null}
        <div
          style={{
            display: 'inline-block',
            background: preset.palette.accent,
            color: preset.palette.accentText,
            fontFamily: fontStack(preset.headingFont),
            fontWeight: 800,
            fontSize: fitFont(scene.headline, 62 * c.u, 20),
            padding: `${22 * c.u}px ${54 * c.u}px`,
            borderRadius: 99,
            transform: `scale(${pulse})`,
            boxShadow: `0 ${16 * c.u}px ${50 * c.u}px rgba(0,0,0,0.45)`,
          }}
        >
          {scene.headline}
        </div>
        {scene.subtext ? (
          <div
            style={{
              marginTop: 20 * c.u,
              fontFamily: fontStack(preset.bodyFont),
              fontWeight: 500,
              fontSize: 38 * c.u,
              color: preset.palette.text,
              textShadow: `0 ${3 * c.u}px ${18 * c.u}px rgba(0,0,0,0.7)`,
            }}
          >
            {scene.subtext}
          </div>
        ) : null}
      </div>
    </Layer>
  );
}

function Illustration({ scene, preset, motion, rtl }: SceneProps) {
  const c = useCtx(scene, motion);
  const pop = enter(c, 0, 180);
  const out = exit(c);
  const Icon = scene.icon ? ICONS[scene.icon] : ICONS.sparkles;
  const float = Math.sin((c.frame / c.fps) * Math.PI * 1.2) * 10 * c.u * motion;
  const ring = interpolate(c.frame, [0, c.fps * 0.8], [0.6, 1.25], { extrapolateRight: 'clamp' });
  const ringOpacity = interpolate(c.frame, [0, c.fps * 0.8], [0.7, 0], { extrapolateRight: 'clamp' });
  const size = 150 * c.u;
  return (
    <Layer style={{ ...placementStyle(scene.placement, c.height, c.width), opacity: out }}>
      <div style={{ position: 'relative', width: size * 1.8, height: size * 1.8, transform: `translateY(${float}px) scale(${0.3 + 0.7 * pop})` }}>
        <div
          style={{
            position: 'absolute',
            inset: 0,
            borderRadius: 999,
            border: `${6 * c.u}px solid ${preset.palette.accent}`,
            transform: `scale(${ring})`,
            opacity: ringOpacity,
          }}
        />
        <div
          style={{
            position: 'absolute',
            inset: 0,
            borderRadius: 999,
            background: preset.palette.surface,
            border: `${3 * c.u}px solid ${preset.palette.surfaceBorder}`,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            boxShadow: `0 ${20 * c.u}px ${60 * c.u}px rgba(0,0,0,0.4)`,
          }}
        >
          <Icon size={size} color={preset.palette.accent} strokeWidth={1.8} />
        </div>
      </div>
      {scene.headline ? (
        <div
          dir={rtl ? 'rtl' : 'ltr'}
          style={{
            marginTop: 28 * c.u,
            maxWidth: '80%',
            textAlign: 'center',
            fontFamily: fontStack(preset.headingFont),
            fontWeight: 800,
            fontSize: fitFont(scene.headline, 58 * c.u, 26),
            color: preset.palette.text,
            textShadow: `0 ${4 * c.u}px ${22 * c.u}px rgba(0,0,0,0.6)`,
            opacity: enter(c, 8),
          }}
        >
          {scene.headline}
        </div>
      ) : null}
    </Layer>
  );
}

const REGISTRY: Record<MotionScene['type'], (p: SceneProps) => ReactNode> = {
  illustration: Illustration,
  hookTitle: HookTitle,
  keyPoint: KeyPoint,
  bulletList: BulletList,
  stat: Stat,
  quote: Quote,
  chapter: Chapter,
  lowerThird: LowerThird,
  keyword: Keyword,
  callToAction: CallToAction,
};

export function MotionSceneView(props: SceneProps) {
  const Component = REGISTRY[props.scene.type] ?? KeyPoint;
  return <Component {...props} />;
}
