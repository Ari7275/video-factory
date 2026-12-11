import { AbsoluteFill, spring, useCurrentFrame, useVideoConfig } from 'remotion';
import type { CaptionPage, MotionScene, StylePreset } from '@vf/contracts';
import { fontStack } from './fonts';

export interface CaptionsProps {
  pages: CaptionPage[];
  preset: StylePreset;
  rtl: boolean;
  motion: number;
  overlays: MotionScene[];
  /** No camera picture underneath. Captions need their own plate so light diagrams stay readable. */
  plate?: boolean;
}

function findPage(pages: CaptionPage[], frame: number): CaptionPage | null {
  let lo = 0;
  let hi = pages.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const p = pages[mid];
    if (frame < p.fromFrame) hi = mid - 1;
    else if (frame >= p.toFrame) lo = mid + 1;
    else return p;
  }
  return null;
}

export function Captions({ pages, preset, rtl, motion, overlays, plate = false }: CaptionsProps) {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const page = findPage(pages, frame);
  if (!page) return null;
  const u = Math.min(width, height) / 1080;
  const tall = height > width;
  const overlayAtBottom = overlays.some(
    (o) => (o.placement === 'bottom' || o.type === 'lowerThird' || o.type === 'callToAction') && frame >= o.fromFrame && frame < o.fromFrame + o.durationInFrames,
  );
  const overlayCenter = overlays.some(
    (o) => o.placement === 'center' && frame >= o.fromFrame && frame < o.fromFrame + o.durationInFrames,
  );
  // Keep captions inside the Instagram-safe area and away from active overlays.
  let bottom = tall ? height * 0.24 : height * 0.1;
  if (overlayAtBottom) bottom = tall ? height * (overlayCenter ? 0.13 : 0.47) : height * 0.32;
  const enterP = preset.caption.pop
    ? spring({ frame: frame - page.fromFrame, fps, config: { damping: 14, stiffness: 220 * Math.max(0.6, motion) } })
    : 1;
  const fontSize = preset.caption.fontSizeRatio * Math.min(width, height * 0.5625) * (tall ? 1 : 0.8);

  return (
    <AbsoluteFill style={{ justifyContent: 'flex-end', alignItems: 'center', paddingBottom: bottom, pointerEvents: 'none' }}>
      <div
        dir={rtl ? 'rtl' : 'auto'}
        style={{
          maxWidth: '88%',
          paddingInline: plate ? fontSize * 0.7 : width * 0.06,
          paddingBlock: plate ? fontSize * 0.28 : 0,
          borderRadius: plate ? fontSize * 0.35 : 0,
          background: plate ? 'rgba(15,23,42,0.9)' : 'transparent',
          textAlign: 'center',
          maxHeight: fontSize * 1.18 * 2.3,
          overflow: 'hidden',
          lineHeight: 1.18,
          transform: `scale(${0.82 + 0.18 * enterP})`,
          opacity: Math.min(1, enterP * 1.4),
        }}
      >
        {page.tokens.map((t, k) => {
          const active = frame >= t.fromFrame && frame < t.toFrame;
          const spoken = frame >= t.fromFrame;
          const highlightColor = preset.palette.accent;
          const color = plate
            ? active || t.highlight
              ? '#fbbf24'
              : spoken
                ? '#f8fafc'
                : '#cbd5e1'
            : active || t.highlight
              ? highlightColor
              : spoken
                ? preset.palette.text
                : preset.palette.muted;
          const boxed = preset.caption.box && active;
          const tokenRtl = /[\u0590-\u05FF]/.test(t.text);
          return (
            <span
              key={k}
              dir={tokenRtl ? 'rtl' : 'ltr'}
              style={{
                display: 'inline-block',
                unicodeBidi: 'isolate',
                margin: `0 ${fontSize * 0.13}px`,
                fontFamily: fontStack(preset.bodyFont),
                fontWeight: 800,
                fontSize,
                color: boxed ? preset.palette.accentText : color,
                background: boxed ? highlightColor : 'transparent',
                borderRadius: boxed ? fontSize * 0.18 : 0,
                padding: boxed ? `0 ${fontSize * 0.14}px` : 0,
                textTransform: preset.caption.uppercase ? 'uppercase' : 'none',
                transform: active && preset.caption.pop ? `scale(${1 + 0.06 * motion})` : 'none',
                WebkitTextStroke: boxed || plate ? '0' : `${fontSize * 0.035}px rgba(0,0,0,0.85)`,
                paintOrder: 'stroke fill',
                textShadow: plate ? 'none' : `0 ${4 * u}px ${18 * u}px rgba(0,0,0,0.65)`,
              }}
            >
              {t.text}
            </span>
          );
        })}
      </div>
    </AbsoluteFill>
  );
}
