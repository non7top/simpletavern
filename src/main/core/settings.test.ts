import { describe, expect, it } from 'vitest';
import { memoryStore } from '../../test/fixture';
import { DEFAULT_SETTINGS, SettingsService } from './settings';
import type { Store } from './store';

const unreadable = { getKv: () => { throw new Error('database disk image is malformed'); } } as unknown as Store;

describe('SettingsService', () => {
  it('saves and reads settings', () => {
    const settings = new SettingsService(memoryStore());
    settings.save({ model: 'm' });
    expect(settings.get().model).toBe('m');
  });

  it('keeps only valid sampler values, in the sampler and in presets', () => {
    const settings = new SettingsService(memoryStore());
    expect(settings.get().sampler).toEqual({});
    settings.save({ sampler: { topP: 0.9, minP: 5 } as never, samplerPresets: { Creative: { topK: 80, seed: -3 } as never, '  ': { topP: 1 } } });
    expect(settings.get().sampler).toEqual({ topP: 0.9 });
    expect(settings.get().samplerPresets).toEqual({ Creative: { topK: 80 } });
    settings.save({ model: 'other' });
    expect(settings.get().sampler).toEqual({ topP: 0.9 });
  });

  it('cleans the mode, the instruct template and the connection profiles', () => {
    const settings = new SettingsService(memoryStore());
    expect(settings.get().mode).toBe('chat');
    settings.save({ mode: 'text', instruct: { userPrefix: '<U>', stop: ['<E>'] } as never, profiles: { Local: { baseUrl: 'http://x/v1', mode: 'text' } as never, ' ': {} as never } });
    expect(settings.get().mode).toBe('text');
    expect(settings.get().instruct.userPrefix).toBe('<U>');
    expect(settings.get().instruct.stop).toEqual(['<E>']);
    expect(Object.keys(settings.get().profiles)).toEqual(['Local']);
    expect(settings.get().profiles.Local).toMatchObject({ baseUrl: 'http://x/v1', mode: 'text', model: '' });
    settings.save({ mode: 'bogus' as never });
    expect(settings.get().mode).toBe('chat');
  });

  it('stops on unreadable settings in a normal library', () => {
    expect(() => new SettingsService(unreadable).get()).toThrow(/malformed/);
  });

  it('falls back to the defaults when the library is read-only and damaged', () => {
    expect(new SettingsService(unreadable, true).get()).toEqual(DEFAULT_SETTINGS);
  });
});
