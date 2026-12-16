import { describe, expect, it } from 'vitest';
import { cleanLibrary, cleanPersonas, exportPersonas, NO_PERSONA, parsePersonas, personaFor, withLibraryPersona } from './personas';
import type { Thread } from './types';

const library = cleanLibrary({
  personas: [
    { id: 'a', name: 'Ada', description: 'A pilot.', reminder: 'Brave.', avatarUrl: 'data:image/png;base64,AA', avatarSize: 2, avatarShape: 'circle' },
    { id: 'b', name: 'Bo', description: 'A cook.' },
  ] as never,
  defaultPersonaId: 'a',
  personaByCharacter: { '7': 'b', '8': 'gone', x: 'a' },
});
const thread = (extra: Record<string, unknown> = {}) => ({ id: 1, characterId: 1, userCharacter: {}, ...extra }) as unknown as Thread;

describe('cleanLibrary', () => {
  it('keeps what points at a persona and drops the rest', () => {
    expect(library.defaultPersonaId).toBe('a');
    expect(library.personaByCharacter).toEqual({ '7': 'b' });
    expect(cleanLibrary({ personas: [], defaultPersonaId: 'a' }).defaultPersonaId).toBe('');
    expect(cleanPersonas([{ id: 'x' }, { id: 'x' }, 4]).map((persona) => persona.id)).toEqual(['x', 'x-2']);
  });
});

describe('personaFor', () => {
  it('goes chat, then the character lock, then the default, and none switches it off', () => {
    expect(personaFor(thread({ personaId: 'b' }), library)?.id).toBe('b');
    expect(personaFor(thread({ characterId: 7 }), library)?.id).toBe('b');
    expect(personaFor(thread(), library)?.id).toBe('a');
    expect(personaFor(thread({ personaId: NO_PERSONA }), library)).toBeUndefined();
    expect(personaFor(thread({ personaId: 'deleted', characterId: 7 }), library)?.id).toBe('b');
    expect(personaFor(thread(), { personas: [], defaultPersonaId: '', personaByCharacter: {} })).toBeUndefined();
  });
});

describe('a character as the persona', () => {
  const ann = { id: 4, name: 'Ann', roleInstruction: 'A baker.', reminderMessage: 'Kind.', avatar: { url: 'https://x/ann.png', size: 1.5 } } as never;
  const lookup = (id: number) => (id === 4 ? ann : undefined);

  it('reads the character as it is now and works without any library persona', () => {
    const merged = withLibraryPersona(thread({ personaId: 'character:4' }), { personas: [] }, lookup);
    expect(merged.userCharacter).toMatchObject({ name: 'Ann', roleInstruction: 'A baker.', reminderMessage: 'Kind.', avatar: { url: 'https://x/ann.png', size: 1.5 } });
  });
  it('can be the default or a lock, and a missing character is skipped', () => {
    const lib = cleanLibrary({ personas: library.personas, defaultPersonaId: 'character:4', personaByCharacter: { '7': 'character:9' } });
    expect(lib.defaultPersonaId).toBe('character:4');
    expect(personaFor(thread(), lib, lookup)?.name).toBe('Ann');
    expect(personaFor(thread({ characterId: 7 }), lib, lookup)?.name).toBe('Ann');
    expect(personaFor(thread({ personaId: 'character:9' }), { personas: [] }, lookup)).toBeUndefined();
    expect(cleanLibrary({ defaultPersonaId: 'character:x' }).defaultPersonaId).toBe('');
  });
});

describe('withLibraryPersona', () => {
  it('fills what the chat leaves empty and keeps the chat own text first', () => {
    const merged = withLibraryPersona(thread({ userCharacter: { name: 'Me', reminderMessage: '' } }), library);
    expect(merged.userCharacter).toMatchObject({ name: 'Me', roleInstruction: 'A pilot.', reminderMessage: 'Brave.', avatar: { url: 'data:image/png;base64,AA', size: 2, shape: 'circle' } });
    const own = withLibraryPersona(thread({ userCharacter: { avatar: { url: 'https://x/y.png' } } }), library);
    expect(own.userCharacter.avatar?.url).toBe('https://x/y.png');
  });
  it('leaves the thread alone without a persona, and does not change the original', () => {
    const plain = thread({ personaId: NO_PERSONA });
    expect(withLibraryPersona(plain, library)).toBe(plain);
    const original = thread();
    withLibraryPersona(original, library);
    expect(original.userCharacter).toEqual({});
  });
});

describe('parsePersonas', () => {
  it('round trips an export and reads a single persona', () => {
    const list = cleanPersonas(library.personas);
    expect(parsePersonas(exportPersonas(list), 'imp').map((persona) => ({ ...persona, id: '' }))).toEqual(list.map((persona) => ({ ...persona, id: '' })));
    expect(parsePersonas('{"name":"Cy","description":"A thief."}', 'imp')[0]).toMatchObject({ name: 'Cy', description: 'A thief.' });
  });
  it('explains what is wrong', () => {
    expect(() => parsePersonas('nope', 'x')).toThrow(/not JSON/);
    expect(() => parsePersonas('{}', 'x')).toThrow(/No personas/);
  });
});
