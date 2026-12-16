import { describe, expect, it } from 'vitest';
import { memoryStore } from '../../test/fixture';
import { characterToCard, embedCardInPng, exportCard, loreForCharacter } from './cardExport';
import { createImportedCharacter } from './cardImport';
import { cardJsonFromPng, characterFromCard, characterFromCardFile, isPng } from './characterCard';

const CARD = {
  spec: 'chara_card_v2',
  spec_version: '2.0',
  data: {
    name: 'Mira',
    description: 'A ship mechanic.',
    first_mes: 'Hand me that wrench.',
    system_prompt: 'Write in third person.',
    post_history_instructions: 'Stay in character.',
    alternate_greetings: ['Oh, it is you.'],
    creator: 'someone',
    creator_notes: 'Best with 8k context.',
    tags: ['sci-fi'],
    character_book: { entries: [{ keys: ['engine'], content: 'Old engine.' }, { keys: [], content: 'Always known.', constant: true }] },
  },
};

function imported() {
  const store = memoryStore();
  const character = createImportedCharacter(store, characterFromCard(CARD));
  return { store, character };
}

describe('characterToCard', () => {
  it('writes a version 2 card from the character and its lore', () => {
    const { store, character } = imported();
    const card = characterToCard(character, loreForCharacter(store, character));
    expect(card.spec).toBe('chara_card_v2');
    expect(card.data).toMatchObject({
      name: 'Mira',
      description: 'A ship mechanic.',
      first_mes: 'Hand me that wrench.',
      system_prompt: 'Write in third person.',
      post_history_instructions: 'Stay in character.',
      alternate_greetings: ['Oh, it is you.'],
      creator: 'someone',
      creator_notes: 'Best with 8k context.',
      tags: ['sci-fi'],
    });
    const book = card.data.character_book as { entries: { keys: string[]; content: string; constant: boolean }[] };
    expect(book.entries.map((entry) => [entry.keys, entry.content, entry.constant])).toEqual([
      [['engine'], 'Old engine.', false],
      [[], 'Always known.', true],
    ]);
  });

  it('leaves out a preset writing style and a book that has no entries', () => {
    const store = memoryStore();
    const character = store.createCharacter({ name: 'Plain', generalWritingInstructions: '@roleplay2', initialMessages: [{ author: 'system', content: 'Narration.' }] });
    const card = characterToCard(character, []);
    expect(card.data.system_prompt).toBe('');
    expect(card.data.first_mes).toBe('');
    expect('character_book' in card.data).toBe(false);
  });

  it('writes the tags of the character, so tags changed in the app reach the card', () => {
    const store = memoryStore();
    const character = store.createCharacter({ name: 'T', tags: ['mine'], importedCard: { tags: ['from-card'] } });
    expect(characterToCard(character, []).data.tags).toEqual(['mine']);
    expect(characterToCard({ ...character, tags: undefined }, []).data.tags).toEqual(['from-card']);
  });

  it('puts extra greetings of the character before the ones kept from the card', () => {
    const store = memoryStore();
    const character = store.createCharacter({
      name: 'Two',
      initialMessages: [
        { author: 'ai', content: 'One' },
        { author: 'ai', content: 'Two' },
      ],
      importedCard: { alternateGreetings: ['Three', 'Two'] },
    });
    expect(characterToCard(character, []).data.alternate_greetings).toEqual(['Two', 'Three']);
  });
});

describe('exportCard', () => {
  it('writes JSON that reads back to the same character fields and lore', () => {
    const { store, character } = imported();
    const file = exportCard(character, loreForCharacter(store, character), 'json', null);
    const again = characterFromCardFile(file);
    expect(again.name).toBe(character.name);
    expect(again.roleInstruction).toBe(character.roleInstruction);
    expect(again.initialMessages).toEqual(character.initialMessages);
    expect(again.reminderMessage).toBe('Stay in character.');
    const second = createImportedCharacter(memoryStore(), again);
    expect(second.loreBookUrls).toHaveLength(1);
  });

  it('writes a PNG that carries the card, uses the given picture, and reads back', () => {
    const { store, character } = imported();
    const lore = loreForCharacter(store, character);
    const png = exportCard(character, lore, 'png', null);
    expect(isPng(png)).toBe(true);
    expect(JSON.parse(cardJsonFromPng(png) as string).data.name).toBe('Mira');
    expect(characterFromCardFile(png).name).toBe('Mira');
  });

  it('replaces a card that is already in the picture instead of adding a second one', () => {
    const { character } = imported();
    const first = exportCard(character, [], 'png', null);
    const second = embedCardInPng(first, JSON.stringify({ name: 'Newer' }));
    expect(characterFromCardFile(second).name).toBe('Newer');
    expect(second.length).toBeLessThan(first.length);
  });
});

describe('loreForCharacter', () => {
  it('lists only the entries of the character book addresses', () => {
    const { store, character } = imported();
    store.insertRawRow('lore', { id: 99, bookId: 5, bookUrl: '', text: 'Someone else.', triggers: ['x'] });
    expect(loreForCharacter(store, character).map((entry) => entry.text)).toEqual(['Old engine.', 'Always known.']);
  });
});
