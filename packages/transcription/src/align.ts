import type { TranscriptCorrection, TranscriptData, TranscriptWord } from '@vf/contracts';
import { buildSegments } from './segments';

/** Lowercases and strips punctuation and Hebrew diacritics for fuzzy comparison. */
export function normalizeToken(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/[\u0591-\u05C7]/g, '')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '');
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = new Array<number>(b.length + 1);
  let cur = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    cur[0] = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    [prev, cur] = [cur, prev];
  }
  return prev[b.length];
}

export function similarity(a: string, b: string): number {
  const na = normalizeToken(a);
  const nb = normalizeToken(b);
  if (!na && !nb) return 1;
  const len = Math.max(na.length, nb.length);
  return len ? 1 - levenshtein(na, nb) / len : 0;
}

export function tokenizeScript(script: string): string[] {
  return script
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .filter((t) => normalizeToken(t).length > 0 || /[\p{L}\p{N}]/u.test(t));
}

/**
 * Global alignment (Needleman–Wunsch) between recognized words and script tokens.
 * Returns, for each transcript word, the index of the aligned script token or -1.
 */
export function alignTokens(words: string[], script: string[]): number[] {
  const n = words.length;
  const m = script.length;
  const GAP = -0.6;
  const score = new Float32Array((n + 1) * (m + 1));
  const move = new Uint8Array((n + 1) * (m + 1)); // 0 diag, 1 up (skip word), 2 left (skip script)
  const at = (i: number, j: number) => i * (m + 1) + j;
  for (let i = 1; i <= n; i++) {
    score[at(i, 0)] = i * GAP;
    move[at(i, 0)] = 1;
  }
  for (let j = 1; j <= m; j++) {
    score[at(0, j)] = j * GAP;
    move[at(0, j)] = 2;
  }
  const normW = words.map(normalizeToken);
  const normS = script.map(normalizeToken);
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      const a = normW[i - 1];
      const b = normS[j - 1];
      const len = Math.max(a.length, b.length);
      const sim = a === b ? 1 : len ? 1 - levenshtein(a, b) / len : 0;
      const diag = score[at(i - 1, j - 1)] + (sim >= 0.5 ? sim : sim - 1);
      const up = score[at(i - 1, j)] + GAP;
      const left = score[at(i, j - 1)] + GAP;
      if (diag >= up && diag >= left) {
        score[at(i, j)] = diag;
        move[at(i, j)] = 0;
      } else if (up >= left) {
        score[at(i, j)] = up;
        move[at(i, j)] = 1;
      } else {
        score[at(i, j)] = left;
        move[at(i, j)] = 2;
      }
    }
  }
  const result = new Array<number>(n).fill(-1);
  let i = n;
  let j = m;
  while (i > 0 || j > 0) {
    const mv = move[at(i, j)];
    if (i > 0 && j > 0 && mv === 0) {
      result[i - 1] = j - 1;
      i--;
      j--;
    } else if (i > 0 && (j === 0 || mv === 1)) {
      i--;
    } else {
      j--;
    }
  }
  return result;
}

/**
 * Corrects recognized word spellings using the speaker's original script while keeping
 * the original word count and timestamps (so word indices stay stable).
 */
export function correctTranscriptWithScript(transcript: TranscriptData, script: string): {
  transcript: TranscriptData;
  replaced: number;
} {
  const tokens = tokenizeScript(script);
  if (!tokens.length || !transcript.words.length) return { transcript, replaced: 0 };
  const mapping = alignTokens(
    transcript.words.map((w) => w.text),
    tokens,
  );
  let replaced = 0;
  const words: TranscriptWord[] = transcript.words.map((w, k) => {
    const j = mapping[k];
    if (j < 0) return w;
    const candidate = tokens[j];
    if (similarity(w.text, candidate) < 0.34) return w;
    if (candidate !== w.text) replaced++;
    return { ...w, text: candidate };
  });
  return {
    transcript: { ...transcript, words, segments: buildSegments(words), correctedFromScript: true },
    replaced,
  };
}

/**
 * Script alignment as patches, so the raw word list can stay intact.
 * Only a close spelling match is rewritten. Insertions in the speech are kept.
 * A weak match is left alone so a real deviation from the script survives.
 */
export function scriptCorrectionPatches(transcript: TranscriptData, script: string): TranscriptCorrection[] {
  const tokens = tokenizeScript(script);
  if (!tokens.length || !transcript.words.length) return [];
  const mapping = alignTokens(transcript.words.map((w) => w.text), tokens);
  const patches: TranscriptCorrection[] = [];
  for (let i = 0; i < transcript.words.length; i++) {
    const j = mapping[i];
    if (j < 0) continue;
    const candidate = tokens[j];
    const sim = similarity(transcript.words[i].text, candidate);
    if (sim < 0.55 || candidate === transcript.words[i].text) continue;
    patches.push({
      startWord: i,
      endWord: i,
      text: [candidate],
      confidence: sim >= 0.8 ? 'high' : 'uncertain',
      reason: 'Aligned with the supplied script',
      expected: transcript.words[i].text,
      source: 'script',
    });
  }
  return patches;
}
