import type { CSSProperties } from 'react';
import {
  AbsoluteFill,
  Easing,
  interpolate,
  OffthreadVideo,
  Sequence,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion';
import { INTENSITY_FACTORS, STYLE_PRESETS, captionReserve, type ColorGrade, type Timeline, type Zoom } from '@vf/contracts';
import { Captions } from './captions';
import { useFontsReady } from './fonts';
import { GraphicView } from './graphics';
import { MotionSceneView } from './scenes';

export const COMPOSITION_ID = 'VideoFactory';

const GRADE_FILTERS: Record<ColorGrade, string> = {
  none: 'none',
  warm: 'sepia(0.12) saturate(1.12) contrast(1.05) brightness(1.02)',
  cool: 'hue-rotate(-6deg) saturate(0.95) contrast(1.06) brightness(1.02)',
  contrast: 'contrast(1.14) saturate(1.1)',
  film: 'contrast(1.08) saturate(0.88) sepia(0.1) brightness(0.98)',
  vivid: 'saturate(1.35) contrast(1.08) brightness(1.03)',
  mono: 'grayscale(1) contrast(1.12)',
};

export interface ZoomState {
  scale: number;
  originX: number;
  originY: number;
}

export function zoomAt(zooms: Zoom[], frame: number): ZoomState {
  let state: ZoomState = { scale: 1, originX: 0.5, originY: 0.5 };
  for (const z of zooms) {
    const local = frame - z.fromFrame;
    if (local < 0 || local >= z.durationInFrames) continue;
    let v: number;
    if (z.kind === 'punch') {
      const inF = Math.min(5, Math.floor(z.durationInFrames / 3));
      const outF = Math.min(8, Math.floor(z.durationInFrames / 3));
      v = interpolate(local, [0, inF, z.durationInFrames - outF, z.durationInFrames], [1, z.scale, z.scale, 1], {
        extrapolateLeft: 'clamp',
        extrapolateRight: 'clamp',
        easing: Easing.inOut(Easing.cubic),
      });
    } else {
      v = interpolate(local, [0, z.durationInFrames * 0.85, z.durationInFrames], [1, z.scale, 1], {
        extrapolateLeft: 'clamp',
        extrapolateRight: 'clamp',
        easing: Easing.inOut(Easing.sin),
      });
    }
    if (v > state.scale) state = { scale: v, originX: z.originX ?? 0.5, originY: z.originY ?? 0.5 };
  }
  return state;
}

function ProgressBar({ color, durationInFrames, rtl }: { color: string; durationInFrames: number; rtl: boolean }) {
  const frame = useCurrentFrame();
  const { width, height } = useVideoConfig();
  const p = frame / Math.max(1, durationInFrames - 1);
  return (
    <AbsoluteFill style={{ pointerEvents: 'none' }}>
      <div style={{ position: 'absolute', top: 0, [rtl ? 'right' : 'left']: 0, height: Math.max(6, height * 0.004), width: width * p, background: color, opacity: 0.9 }} />
    </AbsoluteFill>
  );
}

interface TransitionLook {
  overlay: { color: string; opacity: number } | null;
  shiftX: number;
  blur: number;
}

/** Transitions are drawn over the already-assembled video, centered on each cut join. */
export function transitionAt(props: Timeline, frame: number, width: number): TransitionLook {
  const look: TransitionLook = { overlay: null, shiftX: 0, blur: 0 };
  const t = props.transition ?? { style: 'none', fadeInOut: false };
  const fps = props.fps;
  if (t.style !== 'none') {
    const half = { fade: 5, dipToBlack: 7, flash: 4, whip: 5 }[t.style];
    for (let k = 1; k < props.cuts.length; k++) {
      const join = Math.round(props.cuts[k].outStart * fps);
      const d = frame - join;
      if (Math.abs(d) > half) continue;
      const peak = 1 - Math.abs(d) / (half + 1);
      if (t.style === 'fade') look.overlay = { color: '#000', opacity: 0.55 * peak };
      else if (t.style === 'dipToBlack') look.overlay = { color: '#000', opacity: Math.min(1, peak * 1.3) };
      else if (t.style === 'flash') look.overlay = { color: '#fff', opacity: 0.85 * peak };
      else {
        look.shiftX = (d < 0 ? -1 : 1) * -(1 - Math.abs(d) / (half + 1)) * width * 0.08;
        look.blur = peak * 14;
      }
      break;
    }
  }
  if (t.fadeInOut) {
    const len = Math.min(Math.round(fps * 0.6), Math.floor(props.durationInFrames / 4));
    const edge = Math.min(frame, props.durationInFrames - 1 - frame);
    if (len > 0 && edge < len) {
      const o = 1 - edge / len;
      if (!look.overlay || look.overlay.opacity < o) look.overlay = { color: '#000', opacity: o };
    }
  }
  return look;
}

export function VideoFactoryComposition(props: Timeline) {
  useFontsReady();
  const frame = useCurrentFrame();
  const { width, height } = useVideoConfig();
  const preset = STYLE_PRESETS[props.style] ?? STYLE_PRESETS.educational;
  const factors = INTENSITY_FACTORS[props.intensity] ?? INTENSITY_FACTORS.balanced;
  const rtl = props.direction === 'rtl';
  const styleLook = props.styleLook ?? true;
  const fit = props.fit ?? 'cover';
  const focusX = props.focusX ?? 0.5;
  const focusY = props.focusY ?? 0.5;
  const zoom = zoomAt(props.zooms, frame);
  const drift = props.drift ? 1 + 0.03 * (frame / Math.max(1, props.durationInFrames)) : 1;
  const tr = transitionAt(props, frame, width);
  const filter = [GRADE_FILTERS[props.colorGrade] ?? 'none', tr.blur > 0 ? `blur(${tr.blur}px)` : '']
    .filter((f) => f && f !== 'none')
    .join(' ') || 'none';

  const videoStyle: CSSProperties = {
    width: '100%',
    height: '100%',
    objectFit: fit,
    objectPosition: fit === 'cover' ? `${focusX * 100}% ${focusY * 100}%` : '50% 50%',
    filter,
  };
  const letterbox = styleLook && preset.letterbox && width > height ? height * 0.06 : 0;
  const layout = props.layout ?? 'single';
  const graphics = (props.graphics ?? []).filter((g) => g.enabled !== false);

  return (
    <AbsoluteFill style={{ backgroundColor: '#000' }}>
      {fit === 'contain' && props.videoSrc && layout === 'single' ? (
        <AbsoluteFill style={{ transform: 'scale(1.15)' }}>
          <OffthreadVideo src={props.videoSrc} muted style={{ width: '100%', height: '100%', objectFit: 'cover', filter: 'blur(40px) brightness(0.55)' }} />
        </AbsoluteFill>
      ) : null}
      <AbsoluteFill
        style={{
          transform: `translateX(${tr.shiftX}px) scale(${zoom.scale * drift})`,
          transformOrigin: `${zoom.originX * 100}% ${zoom.originY * 100}%`,
        }}
      >
        {props.videoSrc && layout !== 'split' ? <OffthreadVideo src={props.videoSrc} style={videoStyle} /> : null}
        {props.videoSrc && layout === 'split' ? (
          <>
            <OffthreadVideo src={props.videoSrc} style={{ ...videoStyle, opacity: 0 }} />
            <OffthreadVideo muted src={props.videoSrc} style={{ ...videoStyle, position: 'absolute', width: '50%', objectPosition: '30% 50%' }} />
            <OffthreadVideo muted src={props.videoSrc} style={{ ...videoStyle, position: 'absolute', left: '50%', width: '50%', objectPosition: '70% 50%' }} />
          </>
        ) : null}
        {props.videoSrc && layout === 'pip' ? (
          <OffthreadVideo
            muted
            src={props.videoSrc}
            style={{
              ...videoStyle,
              position: 'absolute',
              left: '68%',
              top: '62%',
              width: '28%',
              height: '28%',
              borderRadius: Math.min(width, height) * 0.02,
              boxShadow: '0 12px 40px rgba(0,0,0,0.45)',
              border: '2px solid rgba(255,255,255,0.85)',
            }}
          />
        ) : null}
      </AbsoluteFill>
      {styleLook && preset.vignette > 0 ? (
        <AbsoluteFill
          style={{
            background: `radial-gradient(ellipse at 50% 45%, rgba(0,0,0,0) 55%, rgba(0,0,0,${preset.vignette}) 100%)`,
            pointerEvents: 'none',
          }}
        />
      ) : null}
      {styleLook && props.captions.enabled ? (
        <AbsoluteFill
          style={{
            // Darkens the reserved caption band (plus a soft fade above it) so captions stay readable.
            background: `linear-gradient(to top, rgba(0,0,0,0.35) 0%, rgba(0,0,0,0) ${Math.round(
              Math.min(45, Math.max(20, (1 - captionReserve({ width, height }, preset, !props.videoSrc).y / height) * 100 + 10)),
            )}%)`,
            pointerEvents: 'none',
          }}
        />
      ) : null}
      {tr.overlay ? <AbsoluteFill style={{ background: tr.overlay.color, opacity: tr.overlay.opacity, pointerEvents: 'none' }} /> : null}
      {graphics.map((graphic) => (
        <Sequence key={graphic.id} from={graphic.fromFrame} durationInFrames={graphic.durationInFrames} layout="none">
          <GraphicView graphic={graphic} preset={preset} />
        </Sequence>
      ))}
      {props.overlays.map((scene) => (
        <Sequence key={scene.id} from={scene.fromFrame} durationInFrames={scene.durationInFrames} layout="none">
          <MotionSceneView scene={scene} preset={preset} motion={factors.motion} rtl={rtl} />
        </Sequence>
      ))}
      {props.captions.enabled ? (
        <Captions pages={props.captions.pages} preset={preset} rtl={rtl} motion={factors.motion} overlays={props.overlays} plate={!props.videoSrc} />
      ) : null}
      {letterbox ? (
        <>
          <div style={{ position: 'absolute', top: 0, left: 0, right: 0, height: letterbox, background: '#000' }} />
          <div style={{ position: 'absolute', bottom: 0, left: 0, right: 0, height: letterbox, background: '#000' }} />
        </>
      ) : null}
      {props.showProgressBar ? <ProgressBar color={preset.palette.accent} durationInFrames={props.durationInFrames} rtl={rtl} /> : null}
    </AbsoluteFill>
  );
}
