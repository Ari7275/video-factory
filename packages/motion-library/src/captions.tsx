import { AbsoluteFill, Easing, interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';
import { captionStyleGeometry, layoutCaptionPage, type CaptionAnchor, type CaptionPage, type MotionScene, type StylePreset } from '@vf/contracts';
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

function findPageIndex(pages: CaptionPage[], frame: number): number {
  let lo = 0;
  let hi = pages.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const p = pages[mid]!;
    if (frame < p.fromFrame) hi = mid - 1;
    else if (frame >= p.toFrame) lo = mid + 1;
    else return mid;
  }
  return -1;
}

const overlaps = (o: MotionScene, page: CaptionPage) => o.fromFrame < page.toFrame && o.fromFrame + o.durationInFrames > page.fromFrame;

/**
 * The page's anchor, fixed for the whole page. A measured layout anchor of `top` or `raised` is kept
 * as written. A `bottom` page (every page written so far, and older pages without a layout) moves to
 * the top caption position when a bottom overlay (lower third, call to action, bottom placement)
 * overlaps it and no top overlay does, as captions did before Phase 7.
 */
function anchorFor(page: CaptionPage, overlays: MotionScene[]): CaptionAnchor {
  const written = page.layout?.anchor ?? 'bottom';
  if (written !== 'bottom') return written;
  const bottom = overlays.some((o) => overlaps(o, page) && (o.placement === 'bottom' || o.type === 'lowerThird' || o.type === 'callToAction'));
  const top = overlays.some((o) => overlaps(o, page) && o.placement === 'top');
  return bottom && !top ? 'top' : 'bottom';
}

/** Frames over which a caption eases to a new anchor. */
const ANCHOR_EASE_SEC = 0.3;

/**
 * Word-by-word captions. Geometry, line breaks and position come from the contracts safe-area module
 * (the same numbers the planners and the layout checks use). Lines are laid out by the measured
 * pager and drawn as unwrapped rows, so the Player and the render cannot wrap differently, and a
 * page never shows more lines than it measured (no clipping).
 */
export function Captions({ pages, preset, rtl, motion, overlays, plate = false }: CaptionsProps) {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const index = findPageIndex(pages, frame);
  if (index < 0) return null;
  const page = pages[index]!;
  const f = { width, height };
  const u = Math.min(width, height) / 1080;
  const g = captionStyleGeometry(f, preset, plate);
  const layout = layoutCaptionPage(page, f, preset, plate, anchorFor(page, overlays));
  const fontSize = layout.fontPx;
  const s = layout.scale;
  const lineHeight = g.lineHeightPx * s;

  // Stable per page; a short ease when the anchor changes from the page just before.
  let centerY = layout.rect.y + layout.rect.h / 2;
  const prev = index > 0 ? pages[index - 1]! : null;
  if (prev && prev.toFrame >= page.fromFrame - 1) {
    const prevAnchor = anchorFor(prev, overlays);
    if (prevAnchor !== layout.anchor) {
      const before = layoutCaptionPage(prev, f, preset, plate, prevAnchor);
      const from = before.rect.y + before.rect.h / 2;
      // A long jump (bottom to top) cuts instead of sliding across the picture it is avoiding.
      if (Math.abs(from - centerY) < height * 0.12) centerY = interpolate(frame - page.fromFrame, [0, Math.max(1, ANCHOR_EASE_SEC * fps)], [from, centerY], {
        extrapolateLeft: 'clamp',
        extrapolateRight: 'clamp',
        easing: Easing.out(Easing.cubic),
      });
    }
  }
  const top = centerY - layout.rect.h / 2;

  const enterP = preset.caption.pop
    ? spring({ frame: frame - page.fromFrame, fps, config: { damping: 14, stiffness: 220 * Math.max(0.6, motion) } })
    : 1;

  const rows: CaptionPage['tokens'][] = [];
  let k = 0;
  for (const count of layout.tokenLines) {
    rows.push(page.tokens.slice(k, k + count));
    k += count;
  }

  return (
    <AbsoluteFill style={{ pointerEvents: 'none' }}>
      <div style={{ position: 'absolute', left: 0, right: 0, top, display: 'flex', justifyContent: 'center' }}>
        <div
          dir={rtl ? 'rtl' : 'auto'}
          style={{
            boxSizing: 'border-box',
            padding: `${g.padY}px ${g.padX}px`,
            borderRadius: g.radius,
            background: plate ? 'rgba(15,23,42,0.9)' : 'transparent',
            textAlign: 'center',
            lineHeight: `${lineHeight}px`,
            transform: `scale(${0.82 + 0.18 * enterP})`,
            opacity: Math.min(1, enterP * 1.4),
          }}
        >
          {rows.map((row, r) => (
            <div key={r} dir={rtl ? 'rtl' : 'auto'} style={{ whiteSpace: 'nowrap', height: lineHeight, boxSizing: 'border-box' }}>
              {row.map((t, j) => {
                const isActive = frame >= t.fromFrame && frame < t.toFrame;
                const spoken = frame >= t.fromFrame;
                const highlightColor = preset.palette.accent;
                const color = plate
                  ? isActive || t.highlight
                    ? '#fbbf24'
                    : spoken
                      ? '#f8fafc'
                      : '#cbd5e1'
                  : isActive || t.highlight
                    ? highlightColor
                    : spoken
                      ? preset.palette.text
                      : preset.palette.muted;
                const boxed = preset.caption.box && isActive;
                const tokenRtl = /[֐-׿]/.test(t.text);
                return (
                  <span
                    key={j}
                    dir={tokenRtl ? 'rtl' : 'ltr'}
                    style={{
                      display: 'inline-block',
                      boxSizing: 'border-box',
                      unicodeBidi: 'isolate',
                      margin: `0 ${g.tokenMargin * s}px`,
                      fontFamily: fontStack(preset.bodyFont),
                      fontWeight: g.weight,
                      fontSize,
                      color: boxed ? preset.palette.accentText : color,
                      background: boxed ? highlightColor : 'transparent',
                      borderRadius: boxed ? fontSize * 0.18 : 0,
                      // Boxed styles pad every token so a word's width never changes when it becomes active.
                      padding: `0 ${g.tokenPadX * s}px`,
                      textTransform: preset.caption.uppercase ? 'uppercase' : 'none',
                      transform: isActive && preset.caption.pop ? `scale(${1 + 0.06 * motion})` : 'none',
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
          ))}
        </div>
      </div>
    </AbsoluteFill>
  );
}
