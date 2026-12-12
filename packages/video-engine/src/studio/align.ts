export interface SpokenWord {
  text: string;
  start: number;
  end: number;
}

/**
 * Places the script's own words on the speech clock.
 * When the recognizer's word count is close, those times are used.
 * Otherwise the words are spread across the measured scene by length.
 */
export function alignScriptToSpeech(script: string, heard: SpokenWord[], window: { start: number; end: number }): { words: SpokenWord[]; method: 'aligned' | 'estimated' } {
  const scriptWords = script.split(/\s+/).filter(Boolean).slice(0, 400);
  if (!scriptWords.length || window.end <= window.start) return { words: [], method: 'estimated' };
  const usable = heard
    .filter((word) => Number.isFinite(word.start) && Number.isFinite(word.end) && word.end > word.start)
    .sort((a, b) => a.start - b.start);
  const ratio = usable.length / scriptWords.length;
  if (usable.length >= 2 && ratio >= 0.55 && ratio <= 1.7) {
    const words = scriptWords.map((text, index) => {
      const slot = slotAt(index, scriptWords.length, usable);
      return { text, start: slot.start, end: Math.max(slot.start + 0.05, slot.end) };
    });
    return { words, method: 'aligned' };
  }
  return { words: spreadByLength(scriptWords, window.start, window.end), method: 'estimated' };
}

export function spreadByLength(words: string[], start: number, end: number): SpokenWord[] {
  if (!words.length || end <= start) return [];
  const weights = words.map((word) => Math.max(1, [...word].length));
  const sum = weights.reduce((total, weight) => total + weight, 0);
  const span = Math.max(0.2, end - start - 0.08);
  let cursor = start;
  return words.map((text, index) => {
    const duration = (weights[index]! / sum) * span;
    const word = { text, start: cursor, end: cursor + Math.max(0.05, duration) };
    cursor += duration;
    return word;
  });
}

function slotAt(index: number, count: number, heard: SpokenWord[]): SpokenWord {
  if (heard.length === count) return heard[index]!;
  const pos = count <= 1 ? 0 : (index / (count - 1)) * (heard.length - 1);
  const left = Math.floor(pos);
  const right = Math.min(heard.length - 1, left + 1);
  const mix = pos - left;
  const a = heard[left]!;
  const b = heard[right]!;
  return {
    text: a.text,
    start: a.start + (b.start - a.start) * mix,
    end: a.end + (b.end - a.end) * mix,
  };
}
