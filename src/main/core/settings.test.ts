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

  it('stops on unreadable settings in a normal library', () => {
    expect(() => new SettingsService(unreadable).get()).toThrow(/malformed/);
  });

  it('falls back to the defaults when the library is read-only and damaged', () => {
    expect(new SettingsService(unreadable, true).get()).toEqual(DEFAULT_SETTINGS);
  });
});
