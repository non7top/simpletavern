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

  it('stops on unreadable settings in a normal library', () => {
    expect(() => new SettingsService(unreadable).get()).toThrow(/malformed/);
  });

  it('falls back to the defaults when the library is read-only and damaged', () => {
    expect(new SettingsService(unreadable, true).get()).toEqual(DEFAULT_SETTINGS);
  });
});
