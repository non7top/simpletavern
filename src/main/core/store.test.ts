import { describe, expect, it } from 'vitest';
import { memoryStore } from '../../test/fixture';

describe('store', () => {
  it('creates a thread from the initial messages with the right speakers', () => {
    const store = memoryStore();
    const character = store.createCharacter({
      name: 'Ada',
      initialMessages: [
        { author: 'system', content: 'Scene.' },
        { author: 'ai', content: 'Hi.' },
        { author: 'user', content: 'Hey.' },
      ],
    });
    const thread = store.createThread(character.id, 'Test');
    expect(store.listMessages(thread.id).map((m) => [m.characterId, m.order])).toEqual([
      [-2, 0],
      [character.id, 1],
      [-1, 2],
    ]);
    expect(thread.shortcutButtons.length).toBeGreaterThan(0);
  });

  it("starts a thread with the character's own shortcut buttons when it has any", () => {
    const store = memoryStore();
    const shortcut = { name: 'Go', message: '/ai', insertionType: 'replace', autoSend: false, type: 'message' };
    const own = store.createCharacter({ name: 'Ada', shortcutButtons: [shortcut] });
    const plain = store.createCharacter({ name: 'Bob' });
    expect(store.createThread(own.id, 'A').shortcutButtons).toEqual([shortcut]);
    expect(store.createThread(plain.id, 'B').shortcutButtons.map((s) => s.name)).toContain('Narrator');
  });

  it('numbers messages per thread and cascades deletes', () => {
    const store = memoryStore();
    const character = store.createCharacter({ name: 'Ada' });
    const a = store.createThread(character.id, 'A');
    const b = store.createThread(character.id, 'B');
    store.insertMessage(a.id, { characterId: -1, message: 'one' });
    const two = store.insertMessage(a.id, { characterId: -1, message: 'two' });
    store.insertMessage(b.id, { characterId: -1, message: 'x' });
    expect(two.order).toBe(1);
    expect(store.listThreads(character.id)).toHaveLength(2);
    expect(store.listAllThreads().length).toBeGreaterThanOrEqual(2);
    store.deleteCharacter(character.id);
    expect(store.listCharacters()).toHaveLength(0);
    expect(store.listMessages(a.id)).toHaveLength(0);
    expect(store.hasData()).toBe(false);
  });

  it('keeps array fields marked in $types after edits', () => {
    const store = memoryStore();
    const character = store.createCharacter({ name: 'Ada' });
    const thread = store.createThread(character.id, 'T');
    const message = store.insertMessage(thread.id, { characterId: -1, message: 'x' });
    message.summariesUsed = [{ messageId: 1, level: 1 }];
    store.saveMessage(message);
    expect(store.getMessage(message.id)?.$types?.summariesUsed).toBe('arrayNonindexKeys');
  });
});
