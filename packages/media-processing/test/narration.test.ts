import { describe, expect, it } from 'vitest';
import { parseSystemVoiceList } from '../src/narration';

describe('parseSystemVoiceList', () => {
  it('reads the current macOS line, where the language code has a single space before it', () => {
    const voices = parseSystemVoiceList('Carmit (Hebrew (Israel)) he_IL    # שלום, שמי כרמית.\n');
    expect(voices).toEqual([{ name: 'Carmit (Hebrew (Israel))', lang: 'he_IL' }]);
  });

  it('still reads the older wide-column listing', () => {
    const voices = parseSystemVoiceList('Carmit              he_IL    # Hello\nSamantha            en_US    # Hello\n');
    expect(voices.map((voice) => voice.lang)).toEqual(['he_IL', 'en_US']);
  });
});
