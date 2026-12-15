import { describe, expect, it } from 'vitest';
import { cleanSpeech, DEFAULT_SPEECH, speakableText, voiceFor } from './speech';

describe('speakableText', () => {
  it('skips actions between asterisks, thoughts, image prompts and HTML tags', () => {
    const text = '*She smiles.* "Hello there," she said. [This is odd,] she thought.\n<image>a smiling woman (img0:0)</image>\n<b>Come in</b>.';
    expect(speakableText(text)).toBe('"Hello there," she said.\nCome in .');
  });

  it('reads the actions when asked, without the asterisks', () => {
    expect(speakableText('*She smiles.* Hi.', true)).toBe('She smiles. Hi.');
  });

  it('removes markdown marks and code blocks but keeps bold text', () => {
    expect(speakableText('# Title\n**Strong** and `code` and ~~gone~~\n```\nlet x = 1\n```\nEnd')).toBe('Title\nStrong and code and gone\nEnd');
  });

  it('gives nothing for a message that is only actions', () => {
    expect(speakableText('*nods* *leaves*')).toBe('');
  });
});

describe('cleanSpeech', () => {
  it('keeps valid values, limits the numbers and falls back for the rest', () => {
    expect(cleanSpeech(null)).toEqual(DEFAULT_SPEECH);
    expect(cleanSpeech({ auto: true, voice: 'Anna', rate: 9, pitch: 'x', readActions: 1, narratorVoice: 5 })).toEqual({ auto: true, voice: 'Anna', narratorVoice: '', voices: {}, rate: 2, pitch: 1, readActions: false });
  });
});

describe('voiceFor', () => {
  it('uses the narrator voice, then a voice of the character, then the general voice', () => {
    const settings = cleanSpeech({ voice: 'General', narratorVoice: 'Deep', voices: { '7': 'Anna', '8': '' } });
    expect(settings.voices).toEqual({ '7': 'Anna' });
    expect(voiceFor(settings, -2)).toBe('Deep');
    expect(voiceFor(settings, 7)).toBe('Anna');
    expect(voiceFor(settings, 8)).toBe('General');
    expect(voiceFor(cleanSpeech({ voice: 'General' }), -2)).toBe('General');
  });
});
