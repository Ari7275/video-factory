import { describe, expect, it } from 'vitest';
import { chooseSpeechEngine, isNarrationVoice, pickSystemVoice, speechLanguage, speechTempo } from '../src/speech';

const voices = [
  { name: 'Carmit (Hebrew (Israel))', lang: 'he_IL' },
  { name: 'Eddy (English (US))', lang: 'en_US' },
  { name: 'Bad News', lang: 'en_US' },
  { name: 'Daniel', lang: 'en_GB' },
];

describe('local speech selection', () => {
  it('uses Chatterbox for English when it is installed and Automatic is selected', () => {
    expect(chooseSpeechEngine('auto', true, 'en')).toEqual({ engine: 'chatterbox', unavailable: false, hebrewOnMac: false });
    expect(chooseSpeechEngine('auto', false, 'en')).toEqual({ engine: 'system', unavailable: false, hebrewOnMac: false });
  });

  it('keeps Hebrew on the Mac voice, and still refuses a missing Chatterbox install', () => {
    expect(chooseSpeechEngine('auto', true, 'he')).toEqual({ engine: 'system', unavailable: false, hebrewOnMac: true });
    expect(chooseSpeechEngine('chatterbox', true, 'he')).toEqual({ engine: 'system', unavailable: false, hebrewOnMac: true });
    expect(chooseSpeechEngine('system', true, 'he').engine).toBe('system');
    expect(chooseSpeechEngine('chatterbox', false, 'en')).toEqual({ engine: 'chatterbox', unavailable: true, hebrewOnMac: false });
    expect(chooseSpeechEngine('chatterbox', false, 'he')).toEqual({ engine: 'chatterbox', unavailable: true, hebrewOnMac: false });
  });

  it('keeps Hebrew and English on their own installed voices', () => {
    expect(pickSystemVoice(voices, 'he', null)).toBe('Carmit (Hebrew (Israel))');
    expect(pickSystemVoice(voices, 'en', null)).toBe('Eddy (English (US))');
    expect(pickSystemVoice(voices, 'en', 'Daniel')).toBe('Daniel');
    expect(() => pickSystemVoice(voices, 'en', 'Carmit (Hebrew (Israel))')).toThrow(/not English/);
    expect(() => pickSystemVoice([{ name: 'Carmit', lang: 'he_IL' }], 'en', null)).toThrow(/English/);
    expect(() => pickSystemVoice([{ name: 'Eddy', lang: 'en_US' }], 'he', null)).toThrow(/Hebrew/);
    expect(isNarrationVoice({ name: 'Bad News', lang: 'en_US' })).toBe(false);
    expect(isNarrationVoice({ name: 'Eddy (English (US))', lang: 'en_US' })).toBe(true);
  });

  it('detects the script and maps the speed control onto one tempo stage', () => {
    expect(speechLanguage('השריר מתכווץ כאשר אות עצבי מגיע אליו.')).toBe('he');
    expect(speechLanguage('The muscle contracts when a nerve signal arrives.')).toBe('en');
    expect(speechLanguage('ignored', 'he')).toBe('he');
    expect(speechTempo(165)).toBe(1);
    expect(speechTempo(80)).toBe(0.5);
    expect(speechTempo(330)).toBe(2);
    expect(speechTempo(198)).toBe(1.2);
  });
});
