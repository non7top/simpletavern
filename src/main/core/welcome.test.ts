import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { makeDumpJson, memoryStore } from '../../test/fixture';
import { exportDump, importDump, parseDumpBuffer } from './dump';
import { openLibraryFolder } from './openLibrary';
import { dismissWelcome, hasUserData, quickChat, seedWelcome, welcomeState } from './welcome';

const seeded = () => {
  const store = memoryStore();
  seedWelcome(store, 1000);
  return store;
};

describe('welcome', () => {
  it('seeds an assistant with a chat ready and a pending panel', () => {
    const store = seeded();
    const { panel, assistant } = welcomeState(store);
    expect(panel).toBe(true);
    expect(store.getCharacter(assistant?.characterId ?? 0)?.name).toBe('Assistant');
    expect(store.listMessages(assistant?.threadId ?? 0)).toHaveLength(1);
    dismissWelcome(store);
    expect(welcomeState(store).panel).toBe(false);
  });

  it('offers nothing in a library that was never seeded', () => {
    expect(welcomeState(memoryStore())).toEqual({ panel: false, assistant: null });
  });

  it('forgets a deleted assistant, even when its id is reused', () => {
    const store = seeded();
    store.deleteCharacter(1);
    expect(welcomeState(store).assistant).toBeNull();
    expect(store.createCharacter({ name: 'Other' }, 2000).id).toBe(1);
    expect(welcomeState(store).assistant).toBeNull();
    expect(() => quickChat(store)).toThrow('deleted');
  });

  it('does not count the untouched welcome chat as user data', () => {
    const store = seeded();
    expect(hasUserData(store)).toBe(false);
    store.insertMessage(1, { characterId: -1, message: 'Hi' });
    expect(hasUserData(store)).toBe(true);
  });

  it('counts an edited assistant and an added character as user data', () => {
    const edited = seeded();
    edited.saveCharacter({ ...(edited.getCharacter(1) as NonNullable<ReturnType<typeof edited.getCharacter>>), name: 'Mine' });
    expect(hasUserData(edited)).toBe(true);
    const added = seeded();
    added.createCharacter({ name: 'Mine' });
    expect(hasUserData(added)).toBe(true);
  });

  it('leaves no trace of the assistant after a replacing import', () => {
    const store = seeded();
    const dump = makeDumpJson();
    importDump(store, parseDumpBuffer(Buffer.from(dump)), 'replace');
    expect(exportDump(store)).toBe(dump);
    expect(welcomeState(store).assistant).toBeNull();
  });

  it('reuses an unused chat for a quick start and opens a new one after use', () => {
    const store = seeded();
    expect(quickChat(store).id).toBe(1);
    store.insertMessage(1, { characterId: -1, message: 'Hi' });
    expect(quickChat(store, 2000).id).toBe(2);
  });

  it('knows a library was just created only the first time', () => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'simpletavern-welcome-'));
    try {
      for (const expected of [true, false]) {
        const outcome = openLibraryFolder({ folder, configured: false });
        expect(outcome.ok && outcome.created).toBe(expected);
        if (outcome.ok) outcome.db.close();
      }
      const readOnly = openLibraryFolder({ folder, configured: false, mode: 'readonly' });
      expect(readOnly.ok && readOnly.created).toBe(false);
      if (readOnly.ok) readOnly.db.close();
    } finally {
      fs.rmSync(folder, { recursive: true, force: true });
    }
  });
});
