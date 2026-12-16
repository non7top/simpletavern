import { describe, expect, it } from 'vitest';
import { memoryStore } from '../../test/fixture';
import { addCharacterShortcut } from '../../shared/chatCharacters';
import { applyGroup, DEFAULT_GROUP, memberIds, readGroup } from '../../shared/group';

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

  it('branches a chat up to a message into an ordinary thread that remembers its parent', () => {
    const store = memoryStore();
    const character = store.createCharacter({ name: 'Ada' });
    const parent = store.createThread(character.id, 'Story');
    const one = store.insertMessage(parent.id, { characterId: -1, message: 'one' });
    const two = store.insertMessage(parent.id, { characterId: character.id, message: 'two', variants: ['alt', null] });
    two.messageIdsUsed = [one.id];
    two.summariesUsed = [{ messageId: one.id, level: 2 }];
    store.saveMessage(two);
    store.insertMessage(parent.id, { characterId: -1, message: 'three' });
    store.insertRawRow('lore', { id: 1, bookId: parent.loreBookId, bookUrl: '', text: 'Fact', triggers: [], embeddings: {} });
    store.insertRawRow('lore', { id: 2, bookId: 99, bookUrl: '', text: 'Other book', triggers: [], embeddings: {} });

    const branch = store.branchThread(parent.id, two.id);
    expect(branch.id).not.toBe(parent.id);
    expect(branch.name).toBe('Story (branch)');
    expect(branch.branchedFrom).toEqual({ threadId: parent.id, messageId: two.id });
    const copied = store.listMessages(branch.id);
    expect(copied.map((message) => message.message)).toEqual(['one', 'two']);
    expect(copied.map((message) => message.order)).toEqual([0, 1]);
    expect(copied[1].variants).toEqual(['alt', null]);
    expect(copied[1].messageIdsUsed).toEqual([copied[0].id]);
    expect(copied[1].summariesUsed).toEqual([{ messageId: copied[0].id, level: 2 }]);
    expect(store.listMessages(parent.id)).toHaveLength(3);

    const lore = store.rawRows('lore').map(({ row }) => [row.bookId, row.text, row.id]);
    expect(lore).toEqual([[parent.loreBookId, 'Fact', 1], [99, 'Other book', 2], [branch.loreBookId, 'Fact', 3]]);
    expect(branch.loreBookId).toBe(branch.id);
    expect(store.listThreads(character.id).find((summary) => summary.id === branch.id)?.parentId).toBe(parent.id);
    expect(store.listThreads(character.id).find((summary) => summary.id === parent.id)?.parentId).toBeUndefined();

    store.deleteThread(parent.id);
    expect(store.listThreads(character.id).find((summary) => summary.id === branch.id)?.parentId).toBeUndefined();
    expect(() => store.branchThread(branch.id, 99999)).toThrow(/not found/);
  });

  it('a branch keeps the group settings and the added characters', () => {
    const store = memoryStore();
    const first = store.createCharacter({ name: 'Ada' });
    const second = store.createCharacter({ name: 'Bo' });
    const parent = store.createThread(first.id, 'Story');
    parent.shortcutButtons = addCharacterShortcut(parent.shortcutButtons, second);
    store.saveThread(applyGroup(parent, { ...DEFAULT_GROUP, order: 'natural', muted: [second.id], turns: 2 }));
    const message = store.insertMessage(parent.id, { characterId: -1, message: 'hello' });
    const branch = store.branchThread(parent.id, message.id);
    expect(readGroup(branch)).toEqual({ ...DEFAULT_GROUP, order: 'natural', muted: [second.id], turns: 2 });
    expect(memberIds(branch)).toEqual([first.id, second.id]);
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

describe('character library', () => {
  it('adds and removes tags and the favorite flag for several characters, and lists them', () => {
    const store = memoryStore();
    const a = store.createCharacter({ name: 'A', tags: ['elf'] });
    const b = store.createCharacter({ name: 'B' });
    store.updateCharacters([a.id, b.id], { addTags: ['mage'], favorite: true });
    store.updateCharacters([a.id], { removeTags: ['ELF'] });
    const listed = new Map(store.listCharacters().map((item) => [item.id, item]));
    expect(listed.get(a.id)).toMatchObject({ tags: ['mage'], favorite: true });
    expect(listed.get(b.id)).toMatchObject({ tags: ['mage'], favorite: true });
    expect(listed.get(a.id)?.creationTime).toBeGreaterThan(0);
  });

  it('leaves no key behind when the tags and the flag are cleared', () => {
    const store = memoryStore();
    const a = store.createCharacter({ name: 'A', tags: ['elf'], favorite: true });
    store.updateCharacters([a.id], { removeTags: ['elf'], favorite: false });
    const saved = store.getCharacter(a.id) as unknown as Record<string, unknown>;
    expect('tags' in saved).toBe(false);
    expect('favorite' in saved).toBe(false);
  });

  it('starts a chat with the alternate greetings of a card as swipes of the first greeting', () => {
    const store = memoryStore();
    const card = store.createCharacter({ name: 'A', initialMessages: [{ author: 'ai', content: 'Hello.' }], importedCard: { alternateGreetings: ['Hi there.', 'Yo.'] } });
    const first = store.listMessages(store.createThread(card.id).id)[0];
    expect(first.message).toBe('Hello.');
    expect(first.variants).toEqual([null, 'Hi there.', 'Yo.']);
    const plain = store.createCharacter({ name: 'B', initialMessages: [{ author: 'ai', content: 'Hello.' }] });
    expect(store.listMessages(store.createThread(plain.id).id)[0].variants).toEqual([null]);
  });

  it('duplicates a character with its text and tags, as a new character with no chats and no favorite', () => {
    const store = memoryStore();
    const source = store.createCharacter({ name: 'A', roleInstruction: 'Kind.', tags: ['elf'], favorite: true, loreBookUrls: ['https://example.test/book'], initialMessages: [{ author: 'ai', content: 'Hi.' }] });
    store.createThread(source.id);
    const copy = store.duplicateCharacter(source.id);
    expect(copy.id).not.toBe(source.id);
    expect(copy).toMatchObject({ name: 'A (copy)', roleInstruction: 'Kind.', tags: ['elf'], loreBookUrls: ['https://example.test/book'], uuid: null });
    expect('favorite' in copy).toBe(false);
    copy.roleInstruction = 'Changed.';
    expect(store.getCharacter(source.id)?.roleInstruction).toBe('Kind.');
    expect(store.listCharacters().find((item) => item.id === copy.id)?.threadCount).toBe(0);
  });

  it('does not duplicate the hidden narrator or a missing character', () => {
    const store = memoryStore();
    expect(() => store.duplicateCharacter(99)).toThrow('not found');
    expect(() => store.duplicateCharacter(store.narratorCharacter().id)).toThrow('not found');
  });
});

describe('chats without a character', () => {
  it('makes one hidden narrator on first use and reuses it', () => {
    const store = memoryStore();
    const first = store.narratorCharacter();
    expect(first).toMatchObject({ name: 'Narrator', hidden: true });
    expect(store.narratorCharacter().id).toBe(first.id);
    expect(store.listCharacters().find((item) => item.id === first.id)?.hidden).toBe(true);
    expect(store.listCharacters().filter((item) => item.hidden)).toHaveLength(1);
  });

  it('stores the no-user and no-character flags on a new chat only when asked', () => {
    const store = memoryStore();
    const character = store.createCharacter({ name: 'A' });
    const plain = store.createThread(character.id);
    expect('withoutUser' in plain || 'withoutCharacter' in plain).toBe(false);
    const flagged = store.createThread(character.id, undefined, Date.now(), { withoutUser: true, withoutCharacter: true });
    expect(store.getThread(flagged.id)).toMatchObject({ withoutUser: true, withoutCharacter: true });
  });
});
