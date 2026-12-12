import '@fontsource/heebo/400.css';
import '@fontsource/heebo/500.css';
import '@fontsource/heebo/700.css';
import '@fontsource/heebo/800.css';
import '@fontsource/rubik/500.css';
import '@fontsource/rubik/700.css';
import '@fontsource/rubik/800.css';
import { continueRender, delayRender } from 'remotion';

const FONT_FACES = ['400 1em Heebo', '500 1em Heebo', '700 1em Heebo', '800 1em Heebo', '700 1em Rubik', '800 1em Rubik', '500 1em Rubik'];
const SAMPLE = 'Aa אבג 123';

let loading: Promise<void> | null = null;

export function ensureFontsLoaded(): Promise<void> {
  if (typeof document === 'undefined' || !('fonts' in document)) return Promise.resolve();
  loading ??= Promise.all(FONT_FACES.map((f) => document.fonts.load(f, SAMPLE)))
    .then(() => undefined)
    .catch(() => undefined);
  return loading;
}

/** Blocks Remotion rendering until the bundled fonts are ready. */
export function useFontsReady(): void {
  if (typeof window === 'undefined') return;
  if (fontHandle === null) {
    fontHandle = delayRender('Loading fonts');
    ensureFontsLoaded().then(() => {
      if (fontHandle !== null) continueRender(fontHandle);
    });
  }
}
let fontHandle: number | null = null;

export const FONT_STACK = {
  Heebo: '"Heebo", "Arial Hebrew", "Helvetica Neue", Arial, sans-serif',
  Rubik: '"Rubik", "Heebo", "Arial Hebrew", "Helvetica Neue", Arial, sans-serif',
} as const;

export function fontStack(name: string): string {
  return FONT_STACK[name as keyof typeof FONT_STACK] ?? FONT_STACK.Heebo;
}
