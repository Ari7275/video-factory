/**
 * Graphic looks change type, surface, stroke, shadow and density.
 * They are optional. A graphic with no look keeps the previous renderer.
 */

// The paint allowlist lives next to the looks that use it, and is exported through this module.
export * from './paint';

export const GRAPHIC_LOOKS = ['editorial', 'scientific', 'cinematic', 'infographic', 'minimal', 'product', 'playful'] as const;
export type GraphicLookId = (typeof GRAPHIC_LOOKS)[number];

export const GRAPHIC_FIDELITY = ['conceptual', 'geometric', 'quantitative', 'illustrative'] as const;
export type GraphicFidelity = (typeof GRAPHIC_FIDELITY)[number];

export interface GraphicLook {
  id: GraphicLookId;
  label: string;
  background: string;
  ink: string;
  muted: string;
  accent: string;
  accent2: string;
  surface: string;
  radius: number;
  shadow: string;
  glow: string;
  stroke: number;
  title: number;
  body: number;
  labelSize: number;
  /** How much of the frame a diagram should try to occupy. */
  density: 'airy' | 'regular' | 'compact';
}

export const LOOKS: Record<GraphicLookId, GraphicLook> = {
  editorial: {
    id: 'editorial',
    label: 'Premium editorial',
    background: '#f3efe6',
    ink: '#1c1917',
    muted: '#57534e',
    accent: '#9a3412',
    accent2: '#1d4ed8',
    surface: '#fffaf3',
    radius: 0.004,
    shadow: 'none',
    glow: 'none',
    stroke: 0.0035,
    title: 0.07,
    body: 0.038,
    labelSize: 0.026,
    density: 'airy',
  },
  scientific: {
    id: 'scientific',
    label: 'Scientific visualization',
    background: '#f8fafc',
    ink: '#0f172a',
    muted: '#475569',
    accent: '#0369a1',
    accent2: '#b45309',
    surface: '#ffffff',
    radius: 0.002,
    shadow: 'none',
    glow: 'none',
    stroke: 0.004,
    title: 0.052,
    body: 0.032,
    labelSize: 0.024,
    density: 'regular',
  },
  cinematic: {
    id: 'cinematic',
    label: 'Cinematic technical',
    background: '#14110e',
    ink: '#f5f0e8',
    muted: '#a8a29e',
    accent: '#e7c27a',
    accent2: '#f97316',
    surface: '#1c1917',
    radius: 0.006,
    shadow: '0 18px 40px rgba(0,0,0,0.35)',
    glow: 'none',
    stroke: 0.003,
    title: 0.074,
    body: 0.034,
    labelSize: 0.024,
    density: 'airy',
  },
  infographic: {
    id: 'infographic',
    label: 'Clean infographic',
    background: '#fff7ed',
    ink: '#1c1917',
    muted: '#78716c',
    accent: '#ea580c',
    accent2: '#0f766e',
    surface: '#ffffff',
    radius: 0.016,
    shadow: '0 10px 24px rgba(28,25,23,0.08)',
    glow: 'none',
    stroke: 0.006,
    title: 0.064,
    body: 0.036,
    labelSize: 0.026,
    density: 'regular',
  },
  minimal: {
    id: 'minimal',
    label: 'Minimal educational',
    background: '#ffffff',
    ink: '#111111',
    muted: '#6b7280',
    accent: '#111111',
    accent2: '#2563eb',
    surface: '#f5f5f4',
    radius: 0,
    shadow: 'none',
    glow: 'none',
    stroke: 0.0025,
    title: 0.056,
    body: 0.032,
    labelSize: 0.022,
    density: 'airy',
  },
  product: {
    id: 'product',
    label: 'Modern product',
    background: '#f3f4f6',
    ink: '#111827',
    muted: '#6b7280',
    accent: '#4f46e5',
    accent2: '#db2777',
    surface: '#ffffff',
    radius: 0.02,
    shadow: '0 12px 28px rgba(17,24,39,0.08)',
    glow: 'none',
    stroke: 0.004,
    title: 0.06,
    body: 0.034,
    labelSize: 0.024,
    density: 'regular',
  },
  playful: {
    id: 'playful',
    label: 'Playful illustration',
    background: '#fff1f2',
    ink: '#3f1d2e',
    muted: '#9d174d',
    accent: '#e11d48',
    accent2: '#0891b2',
    surface: '#ffffff',
    radius: 0.03,
    shadow: '0 8px 0 rgba(63,29,46,0.12)',
    glow: 'none',
    stroke: 0.008,
    title: 0.068,
    body: 0.036,
    labelSize: 0.028,
    density: 'compact',
  },
};

export function graphicLook(id: string | null | undefined): GraphicLook | null {
  if (!id) return null;
  return LOOKS[id as GraphicLookId] ?? null;
}

export function lookGuide(): string {
  return GRAPHIC_LOOKS.map((id) => {
    const look = LOOKS[id];
    return `${id}: ${look.label}. Surface ${look.background}, ink ${look.ink}, accent ${look.accent}. ${look.shadow === 'none' ? 'No glow.' : 'Soft elevation only.'} Density ${look.density}.`;
  }).join('\n');
}

/**
 * Converts a look's `shadow` (box-shadow syntax: `x y blur [spread] color`) into a CSS
 * `drop-shadow()` filter. A drop shadow follows the drawn alpha (ellipses, objects,
 * outlines) instead of the rectangular element box. `strength` scales the offset and
 * blur. Returns null for `none` or an unrecognized value.
 */
export function shadowFilter(shadow: string | null | undefined, strength = 1): string | null {
  if (!shadow || shadow === 'none') return null;
  const m = /^\s*(-?\d+(?:\.\d+)?)(?:px)?\s+(-?\d+(?:\.\d+)?)(?:px)?\s+(\d+(?:\.\d+)?)(?:px)?(?:\s+-?\d+(?:\.\d+)?(?:px)?)?\s+(rgba?\([\d.,\s]+\)|#[0-9a-fA-F]{3,8})\s*$/.exec(shadow);
  if (!m) return null;
  const k = Number.isFinite(strength) && strength > 0 ? strength : 1;
  const px = (v: string) => `${Math.round(Number(v) * k * 100) / 100}px`;
  return `drop-shadow(${px(m[1])} ${px(m[2])} ${px(m[3])} ${m[4].replace(/\s+/g, '')})`;
}
