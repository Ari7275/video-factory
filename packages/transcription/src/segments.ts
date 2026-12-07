import type { TranscriptSegment, TranscriptWord } from '@vf/contracts';

const SENTENCE_END = /[.!?…]["'”״)]*$/;

/** Groups words into readable sentence-like segments for display and AI context. */
export function buildSegments(words: TranscriptWord[], maxWords = 16, maxGapSec = 0.8): TranscriptSegment[] {
  const segments: TranscriptSegment[] = [];
  let startIdx = 0;
  for (let k = 0; k < words.length; k++) {
    const w = words[k];
    const next = words[k + 1];
    const count = k - startIdx + 1;
    const gap = next ? next.start - w.end : Infinity;
    if (!next || SENTENCE_END.test(w.text) || gap > maxGapSec || count >= maxWords) {
      const slice = words.slice(startIdx, k + 1);
      segments.push({
        startWord: words[startIdx].i,
        endWord: w.i,
        start: words[startIdx].start,
        end: w.end,
        text: slice.map((x) => x.text).join(' '),
      });
      startIdx = k + 1;
    }
  }
  return segments;
}
