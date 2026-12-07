import type { AnimationIntensity, EditingStyle } from './settings';

export interface StylePreset {
  id: EditingStyle;
  label: string;
  description: string;
  palette: {
    accent: string;
    accentText: string;
    text: string;
    muted: string;
    surface: string;
    surfaceBorder: string;
  };
  headingFont: string;
  bodyFont: string;
  caption: {
    maxWordsPerPage: number;
    maxCharsPerPage: number;
    fontSizeRatio: number;
    uppercase: boolean;
    box: boolean;
    pop: boolean;
  };
  /** Pauses longer than this inside kept speech are tightened. */
  maxPauseSec: number;
  /** Padding kept around each spoken word range. */
  wordPaddingSec: number;
  vignette: number;
  letterbox: boolean;
}

export const STYLE_PRESETS: Record<EditingStyle, StylePreset> = {
  educational: {
    id: 'educational',
    label: 'Educational',
    description: 'Clear key-point cards, bold captions with highlighted keywords.',
    palette: {
      accent: '#FFD23F',
      accentText: '#111111',
      text: '#FFFFFF',
      muted: 'rgba(255,255,255,0.78)',
      surface: 'rgba(14,14,18,0.72)',
      surfaceBorder: 'rgba(255,255,255,0.14)',
    },
    headingFont: 'Rubik',
    bodyFont: 'Heebo',
    caption: { maxWordsPerPage: 4, maxCharsPerPage: 26, fontSizeRatio: 0.062, uppercase: false, box: false, pop: true },
    maxPauseSec: 0.45,
    wordPaddingSec: 0.12,
    vignette: 0.25,
    letterbox: false,
  },
  cinematic: {
    id: 'cinematic',
    label: 'Cinematic',
    description: 'Warm film grade, elegant typography, slow push-ins.',
    palette: {
      accent: '#E9C46A',
      accentText: '#111111',
      text: '#F7F3EA',
      muted: 'rgba(247,243,234,0.75)',
      surface: 'rgba(10,10,10,0.55)',
      surfaceBorder: 'rgba(233,196,106,0.35)',
    },
    headingFont: 'Rubik',
    bodyFont: 'Heebo',
    caption: { maxWordsPerPage: 6, maxCharsPerPage: 38, fontSizeRatio: 0.045, uppercase: false, box: false, pop: false },
    maxPauseSec: 0.7,
    wordPaddingSec: 0.18,
    vignette: 0.55,
    letterbox: true,
  },
  minimal: {
    id: 'minimal',
    label: 'Minimal',
    description: 'Clean white type, restrained motion, no clutter.',
    palette: {
      accent: '#FFFFFF',
      accentText: '#000000',
      text: '#FFFFFF',
      muted: 'rgba(255,255,255,0.7)',
      surface: 'rgba(0,0,0,0.35)',
      surfaceBorder: 'rgba(255,255,255,0.12)',
    },
    headingFont: 'Heebo',
    bodyFont: 'Heebo',
    caption: { maxWordsPerPage: 5, maxCharsPerPage: 32, fontSizeRatio: 0.05, uppercase: false, box: false, pop: false },
    maxPauseSec: 0.55,
    wordPaddingSec: 0.14,
    vignette: 0.15,
    letterbox: false,
  },
  energetic: {
    id: 'energetic',
    label: 'Energetic',
    description: 'Fast pacing, punch zooms, big popping captions.',
    palette: {
      accent: '#3DF5C2',
      accentText: '#04110D',
      text: '#FFFFFF',
      muted: 'rgba(255,255,255,0.85)',
      surface: 'rgba(8,8,12,0.78)',
      surfaceBorder: 'rgba(61,245,194,0.45)',
    },
    headingFont: 'Rubik',
    bodyFont: 'Rubik',
    caption: { maxWordsPerPage: 3, maxCharsPerPage: 20, fontSizeRatio: 0.072, uppercase: true, box: true, pop: true },
    maxPauseSec: 0.3,
    wordPaddingSec: 0.08,
    vignette: 0.3,
    letterbox: false,
  },
};

export const INTENSITY_FACTORS: Record<AnimationIntensity, { motion: number; zoom: number }> = {
  subtle: { motion: 0.55, zoom: 0.5 },
  balanced: { motion: 1, zoom: 1 },
  bold: { motion: 1.4, zoom: 1.6 },
};

/** Wider frames fit more caption words per page. */
export function captionDensityFor(width: number, height: number): number {
  const r = width / Math.max(1, height);
  return r > 1.3 ? 1.6 : r > 0.9 ? 1.2 : 1;
}
