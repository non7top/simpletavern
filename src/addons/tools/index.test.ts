import { describe, expect, it, vi } from 'vitest';
import type { AddonContext, ToolSpec } from '../../main/addons/api';
import { newCharacterRow, newThreadRow } from '../../main/core/rows';
import type { Thread } from '../../shared/types';
import { lorebook } from '../lorebook';
import { tools } from './index';

const info = { threadId: 1, characterId: 1, signal: new AbortController().signal };

function register() {
  let thread = newThreadRow({ characterId: 1, name: 'T', loreBookId: 1 }, 1, 0) as Thread;
  const specs = new Map<string, ToolSpec>();
  const changed = vi.fn();
  const lore = (id: number, text: string, triggers: string[], bookId = 1) => ({ seq: id, row: { id, bookId, bookUrl: '', text, triggers } });
  const context = {
    store: {
      getThread: () => thread,
      saveThread: (next: Thread) => {
        thread = next;
      },
      getCharacter: () => newCharacterRow({ name: 'C' }, 1, 0),
      rawRows: () => [lore(1, 'The ferryman takes silver.', ['hollow']), lore(2, 'The gate is iron.', ['gate']), lore(3, 'Another chat gate.', ['gate'], 2)],
    },
    settings: { get: (defaults: object) => defaults },
    services: { use: () => undefined },
    ipc: { handle: () => undefined },
    notify: { threadChanged: changed },
    tools: { register: (spec: ToolSpec) => specs.set(spec.name, spec) },
  } as unknown as AddonContext;
  tools.register(context);
  lorebook.register(context);
  const run = async (name: string, args: Record<string, unknown>) => specs.get(name)?.run(args, info);
  return { specs, run, changed, thread: () => thread };
}

describe('the first tools', () => {
  it('rolls dice and refuses anything else', async () => {
    const { run } = register();
    expect(await run('roll_dice', { dice: '2d1+3' })).toBe('2d1+3 = 5');
    await expect(run('roll_dice', { dice: 'a lot' })).rejects.toThrow(/d20/);
  });

  it('sets and reads a chat variable, asking first only for setting', async () => {
    const { run, specs, changed, thread } = register();
    expect([specs.get('set_variable')?.sideEffect, specs.get('get_variable')?.sideEffect]).toEqual([true, undefined]);
    expect(await run('get_variable', { name: 'mood' })).toContain('not set');
    await run('set_variable', { name: 'mood', value: 'calm' });
    expect(thread().variables).toEqual({ mood: 'calm' });
    expect(changed).toHaveBeenCalledWith(1);
    expect(await run('get_variable', { name: 'mood' })).toBe('calm');
    await expect(run('set_variable', { name: 'a=b', value: 'x' })).rejects.toThrow();
  });

  it('searches the lore of this chat by trigger or by word', async () => {
    const { run } = register();
    expect(await run('search_lore', { query: 'the gate' })).toBe('- The gate is iron.');
    expect(await run('search_lore', { query: 'silver' })).toBe('- The ferryman takes silver.');
    expect(await run('search_lore', { query: 'dragons' })).toContain('Nothing');
  });
});
