import { describe, expect, it, vi } from 'vitest';
import { bus, uiServices } from './bus';

describe('renderer bus', () => {
  it('delivers an event to its listeners until they unsubscribe, and survives a throwing one', () => {
    const seen: unknown[] = [];
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    bus.on('t:one', () => {
      throw new Error('x');
    });
    const off = bus.on('t:one', (payload) => void seen.push(payload));
    bus.emit('t:one', 1);
    off();
    bus.emit('t:one', 2);
    expect(seen).toEqual([1]);
    quiet.mockRestore();
  });

  it('lets one component look up what another provided', () => {
    uiServices.provide('speech', 'test-service', { ok: true });
    expect(uiServices.use('test-service')).toEqual({ ok: true });
    expect(uiServices.use('missing')).toBeUndefined();
  });
});
