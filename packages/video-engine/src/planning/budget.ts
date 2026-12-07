import { ABSOLUTE_MAX_GRAPHICS, type AnimationDensity, type GenerationSettings } from '@vf/contracts';

export interface AnimationBudget {
  mode: AnimationDensity;
  maxGraphics: number;
  /** What the planning prompt should tell the model. */
  guidance: string;
}

const NUMBER_WORDS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
};

/** A count the user wrote into the instructions, such as "nine illustrations". */
export function requestedGraphicCount(instructions: string): number | null {
  const text = instructions.toLowerCase();
  const digit = /\b(\d{1,2})\s+(?:custom\s+)?(?:illustration|graphic|animation|diagram|scene)s?\b/.exec(text);
  if (digit) return Math.min(ABSOLUTE_MAX_GRAPHICS, Math.max(0, Number(digit[1])));
  for (const [word, n] of Object.entries(NUMBER_WORDS)) {
    if (new RegExp(`\\b${word}\\s+(?:custom\\s+)?(?:illustration|graphic|animation|diagram|scene)s?\\b`).test(text)) return n;
  }
  return null;
}

export function resolveAnimationBudget(
  settings: GenerationSettings,
  facts: { durationSec: number; instructions: string; graphicsEnabled: boolean },
): AnimationBudget {
  const mode = settings.animationDensity ?? 'automatic';
  const ceiling = ABSOLUTE_MAX_GRAPHICS;
  if (!facts.graphicsEnabled) {
    return {
      mode,
      maxGraphics: 0,
      guidance: 'Custom graphics are off for this edit. Return an empty graphics array.',
    };
  }
  const requested = requestedGraphicCount(facts.instructions);
  let max = ceiling;
  let guidance: string;
  if (mode === 'minimal') {
    max = Math.min(ceiling, Math.max(1, Math.ceil(facts.durationSec / 45)));
    guidance = `Minimal density. Use at most ${max} custom graphics, and only where the footage and captions cannot carry the idea.`;
  } else if (mode === 'rich') {
    max = Math.min(ceiling, Math.max(3, Math.ceil(facts.durationSec / 8)));
    guidance = `Animation-rich. You may use up to ${max} custom graphics for distinct ideas. Do not add filler, and do not cover the footage for the whole video.`;
  } else if (mode === 'custom') {
    max = Math.min(ceiling, Math.max(0, settings.maxAnimations ?? 8));
    guidance = `The user set a maximum of ${max} custom graphics. Do not exceed it. Use fewer when the content does not need them.`;
  } else {
    max = ceiling;
    guidance = [
      `Automatic. Choose how many custom graphics this video actually needs.`,
      `Consider the instructions, the ${Math.round(facts.durationSec)} second duration, how many distinct ideas are spoken, the narrative shape, how hard the subject is, the requested visual style, and what the footage already shows.`,
      `The safety ceiling is ${ceiling}. That ceiling is not a target. A short or simple edit can use one graphic, or none.`,
      `A full-screen graphic is for an idea the footage cannot show. A transparent overlay is for a label that should leave the picture visible. Leave a moment alone when neither helps.`,
    ].join(' ');
  }
  if (requested !== null && mode !== 'custom') {
    max = Math.max(max, Math.min(ceiling, requested));
    guidance += ` The instructions ask for ${requested}. That count is allowed. Do not silently reduce it.`;
  }
  if (requested !== null && requested > ceiling) {
    guidance += ` ${requested} exceeds the safety ceiling of ${ceiling}, so stop at ${ceiling}.`;
  }
  return { mode, maxGraphics: max, guidance };
}
