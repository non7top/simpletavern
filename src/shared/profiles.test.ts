import { describe, expect, it } from 'vitest';
import { INSTRUCT_PRESETS } from './instruct';
import { cleanProfile, cleanProfiles, matchingProfile, profileOf } from './profiles';

const base = { backend: 'openai' as const, baseUrl: 'http://localhost:1234/v1', apiKey: '', model: 'm', backgroundModel: '', contextTokens: 0, mode: 'chat' as const, instruct: INSTRUCT_PRESETS.ChatML };

describe('cleanProfile', () => {
  it('keeps valid values and falls back for the rest', () => {
    expect(cleanProfile({ baseUrl: 'http://x/v1', model: 5, contextTokens: -4, mode: 'weird', instruct: { userPrefix: 'U:' } })).toEqual({
      backend: 'openai',
      baseUrl: 'http://x/v1',
      apiKey: '',
      model: '',
      backgroundModel: '',
      contextTokens: 0,
      mode: 'chat',
      instruct: { ...INSTRUCT_PRESETS.ChatML, userPrefix: 'U:' },
    });
    expect(cleanProfile({ mode: 'text', contextTokens: 8192.7 })).toMatchObject({ mode: 'text', contextTokens: 8192 });
    expect(cleanProfile(null).baseUrl).toBe('');
  });
});

describe('cleanProfiles', () => {
  it('drops unnamed profiles and cleans the others', () => {
    const cleaned = cleanProfiles({ Local: base, '  ': base, Bad: 'x' });
    expect(Object.keys(cleaned)).toEqual(['Local', 'Bad']);
    expect(cleaned.Local).toEqual(base);
    expect(cleanProfiles(null)).toEqual({});
  });
});

describe('matchingProfile', () => {
  it('names the profile that equals the current connection settings', () => {
    const profiles = cleanProfiles({ Local: base, Remote: { ...base, baseUrl: 'https://api.example/v1', apiKey: 'k' } });
    expect(matchingProfile(base, profiles)).toBe('Local');
    expect(matchingProfile({ ...base, model: 'other' }, profiles)).toBeNull();
    expect(matchingProfile(profileOf({ ...base, baseUrl: 'https://api.example/v1', apiKey: 'k' }), profiles)).toBe('Remote');
  });
});

describe('connection type', () => {
  it('defaults to OpenAI compatible and keeps a known one', () => {
    expect(cleanProfile({}).backend).toBe('openai');
    expect(cleanProfile({ backend: 'nope' }).backend).toBe('openai');
    expect(cleanProfile({ backend: 'gemini' }).backend).toBe('gemini');
  });
});
