import type { Persona, Thread } from './types';

export interface LibraryPersona {
  id: string;
  name: string;
  description: string;
  reminder: string;
  avatarUrl: string;
  avatarSize: number;
  avatarShape: string;
}

// The part of the settings that picks a persona for a chat.
export interface PersonaLibrary {
  personas: LibraryPersona[];
  // Used by every chat that has no persona of its own and whose character has none locked.
  defaultPersonaId: string;
  // A persona locked to a character: character id -> persona id.
  personaByCharacter: Record<string, string>;
}

export const MAX_PERSONAS = 100;
// thread.personaId: empty follows the character's lock and then the default; this value uses no library persona in the chat.
export const NO_PERSONA = 'none';

const text = (value: unknown, max: number): string => (typeof value === 'string' ? value.slice(0, max) : '');

export function newPersona(id: string): LibraryPersona {
  return { id, name: 'New persona', description: '', reminder: '', avatarUrl: '', avatarSize: 1, avatarShape: '' };
}

export function cleanPersona(value: unknown, fallbackId: string): LibraryPersona | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const input = value as Record<string, unknown>;
  const size = typeof input.avatarSize === 'number' && Number.isFinite(input.avatarSize) ? Math.min(Math.max(input.avatarSize, 0.25), 8) : 1;
  return {
    id: text(input.id, 80) || fallbackId,
    name: text(input.name, 200).trim() || 'Persona',
    description: text(input.description, 20000),
    reminder: text(input.reminder, 20000),
    avatarUrl: text(input.avatarUrl, 2_000_000),
    avatarSize: size,
    avatarShape: input.avatarShape === 'circle' || input.avatarShape === 'square' ? input.avatarShape : '',
  };
}

export function cleanPersonas(value: unknown): LibraryPersona[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const list: LibraryPersona[] = [];
  for (const [index, item] of value.slice(0, MAX_PERSONAS).entries()) {
    const persona = cleanPersona(item, `persona-${index + 1}`);
    if (!persona) continue;
    let id = persona.id;
    for (let n = 2; seen.has(id); n += 1) id = `${persona.id}-${n}`;
    seen.add(id);
    list.push({ ...persona, id });
  }
  return list;
}

// Drops locks and a default that point at a persona that no longer exists.
export function cleanLibrary(value: Partial<PersonaLibrary>): PersonaLibrary {
  const personas = cleanPersonas(value.personas);
  const known = new Set(personas.map((persona) => persona.id));
  const locks = value.personaByCharacter && typeof value.personaByCharacter === 'object' ? value.personaByCharacter : {};
  return {
    personas,
    defaultPersonaId: typeof value.defaultPersonaId === 'string' && known.has(value.defaultPersonaId) ? value.defaultPersonaId : '',
    personaByCharacter: Object.fromEntries(Object.entries(locks).filter(([character, id]) => /^[1-9]\d*$/.test(character) && typeof id === 'string' && known.has(id))),
  };
}

export function personaFor(thread: Thread | undefined, library: Partial<PersonaLibrary> | undefined): LibraryPersona | undefined {
  const personas = library?.personas ?? [];
  if (!thread || personas.length === 0) return undefined;
  const own = typeof thread.personaId === 'string' ? thread.personaId : '';
  if (own === NO_PERSONA) return undefined;
  const byId = (id: string | undefined) => (id ? personas.find((persona) => persona.id === id) : undefined);
  return byId(own) ?? byId(library?.personaByCharacter?.[String(thread.characterId)]) ?? byId(library?.defaultPersonaId);
}

// The thread as the prompt and the window should see it: the chat's own persona text first, then the library persona; the character's own persona text comes after both.
export function withLibraryPersona(thread: Thread, library: Partial<PersonaLibrary> | undefined): Thread {
  const persona = personaFor(thread, library);
  if (!persona) return thread;
  const own: Persona = thread.userCharacter ?? {};
  const fill = (mine: string | undefined, library: string) => (mine?.trim() ? mine : library.trim() ? library : mine);
  const avatar = own.avatar?.url ? own.avatar : persona.avatarUrl ? { url: persona.avatarUrl, size: persona.avatarSize, ...(persona.avatarShape ? { shape: persona.avatarShape } : {}) } : own.avatar;
  const userCharacter: Persona = { ...own, name: fill(own.name, persona.name), roleInstruction: fill(own.roleInstruction, persona.description), reminderMessage: fill(own.reminderMessage, persona.reminder) };
  if (avatar) userCharacter.avatar = avatar;
  return { ...thread, userCharacter };
}

export const exportPersonas = (personas: LibraryPersona[]): string => `${JSON.stringify({ simpletavernPersonas: 1, personas }, null, 2)}\n`;

// Our own export, or a list or a single persona in the same shape. Throws a message about what is wrong.
export function parsePersonas(textValue: string, idPrefix: string): LibraryPersona[] {
  let data: unknown;
  try {
    data = JSON.parse(textValue);
  } catch {
    throw new Error('This is not JSON.');
  }
  const record = data && typeof data === 'object' ? (data as Record<string, unknown>) : null;
  const list = Array.isArray(data) ? data : record && Array.isArray(record.personas) ? record.personas : record ? [record] : [];
  const personas = list.flatMap((item, index) => {
    const id = `${idPrefix}-${index + 1}`;
    const persona = item && typeof item === 'object' ? cleanPersona({ ...(item as Record<string, unknown>), id }, id) : null;
    return persona && (persona.name !== 'Persona' || persona.description || persona.avatarUrl) ? [persona] : [];
  });
  if (personas.length === 0) throw new Error('No personas found in this text.');
  return personas;
}
