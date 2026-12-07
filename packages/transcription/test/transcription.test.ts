import { describe, expect, it } from 'vitest';
import type { TranscriptData } from '@vf/contracts';
import { alignTokens, correctTranscriptWithScript, normalizeToken, scriptCorrectionPatches, tokenizeScript } from '../src/align';
import { buildSegments } from '../src/segments';
import { mapLanguage, parseWhisperJson } from '../src/whisper';

const seg = (from: number, to: number, text: string, p = 0.8) => ({ offsets: { from, to }, text, tokens: [{ text: text.trim(), p }] });

describe('parseWhisperJson', () => {
  it('converts word-level segments, skips non-speech markers and glues fragments', () => {
    const { language, words } = parseWhisperJson({
      result: { language: 'en' },
      transcription: [
        seg(0, 400, ' Hello'),
        seg(400, 420, ' [MUSIC]'),
        seg(500, 800, ' wor'),
        seg(800, 820, 'ld'),
        seg(900, 1200, ' again', 0.4),
      ],
    });
    expect(language).toBe('en');
    expect(words.map((w) => w.text)).toEqual(['Hello', 'world', 'again']);
    expect(words.map((w) => w.i)).toEqual([0, 1, 2]);
    expect(words[1]).toMatchObject({ start: 0.5, end: 0.82 });
    expect(words[2].confidence).toBeCloseTo(0.4);
  });

  it('keeps timestamps monotonic', () => {
    const { words } = parseWhisperJson({ transcription: [seg(0, 500, ' a'), seg(300, 200, ' b')] });
    expect(words[1].start).toBeGreaterThanOrEqual(words[0].end);
    expect(words[1].end).toBeGreaterThanOrEqual(words[1].start);
  });

  it('maps whisper language codes', () => {
    expect(mapLanguage('he')).toBe('he');
    expect(mapLanguage('iw')).toBe('he');
    expect(mapLanguage('en')).toBe('en');
    expect(mapLanguage(undefined)).toBe('en');
  });
});

describe('buildSegments', () => {
  it('splits on long gaps and maximum words', () => {
    const words = [0, 0.4, 0.8, 3, 3.4].map((s, i) => ({ i, text: `w${i}`, start: s, end: s + 0.3, confidence: null }));
    const segs = buildSegments(words, 16, 0.8);
    expect(segs.map((s) => [s.startWord, s.endWord])).toEqual([
      [0, 2],
      [3, 4],
    ]);
    expect(buildSegments(words.slice(0, 3), 2, 5)).toHaveLength(2);
  });
});

describe('script alignment', () => {
  it('normalises Hebrew niqqud and punctuation', () => {
    expect(normalizeToken('שָׁלוֹם,')).toBe('שלום');
    expect(normalizeToken('"Hello!"')).toBe('hello');
  });

  it('aligns recognised words to script tokens, tolerating insertions and deletions', () => {
    const script = tokenizeScript('The quick brown fox jumps over the lazy dog');
    const map = alignTokens(['the', 'quik', 'fox', 'um', 'jumps', 'over', 'the', 'lazy', 'dog'], script);
    expect(map[1]).toBe(1);
    expect(map[2]).toBe(3);
    expect(map[3]).toBe(-1);
    expect(map[8]).toBe(8);
  });

  it('corrects spellings from the script while preserving word count and timing', () => {
    const words = ['Spaced', 'repitition', 'helps', 'memmory'].map((text, i) => ({ i, text, start: i, end: i + 0.5, confidence: 0.5 }));
    const t: TranscriptData = { language: 'en', durationSec: 5, model: 'test', words, segments: buildSegments(words), correctedFromScript: false };
    const { transcript, replaced } = correctTranscriptWithScript(t, 'Spaced repetition helps memory.');
    expect(transcript.words.map((w) => w.text)).toEqual(['Spaced', 'repetition', 'helps', 'memory.']);
    expect(transcript.words.map((w) => w.start)).toEqual([0, 1, 2, 3]);
    expect(replaced).toBe(2);
    expect(transcript.correctedFromScript).toBe(true);
  });

  it('emits a patch for a close Hebrew misspelling and keeps a real deviation', () => {
    const words = ['זורגים', 'את', 'הכדור'].map((text, i) => ({ i, text, start: i, end: i + 0.4, confidence: 0.9 }));
    const transcript: TranscriptData = { language: 'he', durationSec: 3, model: 'test', words, segments: buildSegments(words), correctedFromScript: false };
    const patches = scriptCorrectionPatches(transcript, 'זורקים את הכדור אחר');
    expect(patches.map((p) => p.text[0])).toEqual(['זורקים']);
    expect(patches[0].startWord).toBe(0);
    expect(scriptCorrectionPatches(transcript, 'completely different sentence here now')).toEqual([]);
  });
});
