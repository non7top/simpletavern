import { cleanTags } from '../../shared/characterLibrary';
import type { Character } from '../../shared/types';
import type { CardLoreEntry } from './cardImport';
import { stripCardChunks } from './characterCard';
import type { Store } from './store';

// A transparent 1x1 picture, for a character that has no avatar to carry the card.
const BLANK_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let bit = 0; bit < 8; bit += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(bytes: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function textChunk(keyword: string, text: string): Buffer {
  const data = Buffer.concat([Buffer.from(keyword, 'latin1'), Buffer.from([0]), Buffer.from(text, 'latin1')]);
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write('tEXt', 4, 'latin1');
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, tail]);
}

// The card goes in a `chara` text chunk before IEND, base64 of the JSON, as the other card tools write it.
export function embedCardInPng(png: Buffer, cardJson: string): Buffer {
  const clean = stripCardChunks(png);
  const iend = clean.length - 12;
  return Buffer.concat([clean.subarray(0, iend), textChunk('chara', Buffer.from(cardJson, 'utf8').toString('base64')), clean.subarray(iend)]);
}

// The lore entries a character uses through its book addresses, in their stored order.
export function loreForCharacter(store: Store, character: Character): CardLoreEntry[] {
  const urls = new Set(character.loreBookUrls);
  return store.rawRows('lore').flatMap(({ row }): CardLoreEntry[] => {
    if (typeof row.bookUrl !== 'string' || !urls.has(row.bookUrl) || typeof row.text !== 'string' || !row.text.trim()) return [];
    const triggers = Array.isArray(row.triggers) ? row.triggers.filter((item): item is string => typeof item === 'string' && item.trim() !== '') : [];
    return [{ text: row.text.trim(), triggers }];
  });
}

interface Kept {
  alternateGreetings?: string[];
  tags?: string[];
  creator?: string;
  creatorNotes?: string;
  characterVersion?: string;
  extensions?: Record<string, unknown>;
}

export function characterToCard(character: Character, lore: CardLoreEntry[]) {
  const kept = (character.importedCard ?? {}) as Kept;
  const greetings = character.initialMessages.filter((message) => message.author === 'ai' && message.content.trim() !== '').map((message) => message.content);
  const writing = (character.generalWritingInstructions ?? '').trim();
  const data = {
    name: character.name,
    description: character.roleInstruction ?? '',
    personality: '',
    scenario: '',
    first_mes: greetings[0] ?? '',
    mes_example: '',
    creator_notes: kept.creatorNotes ?? '',
    system_prompt: writing.startsWith('@') ? '' : writing,
    post_history_instructions: character.reminderMessage ?? '',
    alternate_greetings: [...new Set([...greetings.slice(1), ...(kept.alternateGreetings ?? [])])],
    tags: character.tags === undefined ? (kept.tags ?? []) : cleanTags(character.tags),
    creator: kept.creator ?? '',
    character_version: kept.characterVersion ?? '',
    extensions: kept.extensions ?? {},
    ...(lore.length
      ? {
          character_book: {
            name: character.name,
            extensions: {},
            entries: lore.map((entry, index) => ({
              id: index,
              keys: entry.triggers,
              secondary_keys: [],
              comment: '',
              content: entry.text,
              constant: entry.triggers.length === 0,
              selective: false,
              insertion_order: index,
              enabled: true,
              position: 'before_char',
              extensions: {},
            })),
          },
        }
      : {}),
  };
  return { spec: 'chara_card_v2', spec_version: '2.0', data };
}

// avatarPng is the character's picture as PNG bytes, or null for none.
export function exportCard(character: Character, lore: CardLoreEntry[], format: 'png' | 'json', avatarPng: Buffer | null): Buffer {
  const json = JSON.stringify(characterToCard(character, lore), null, format === 'json' ? 2 : 0);
  return format === 'json' ? Buffer.from(`${json}\n`) : embedCardInPng(avatarPng ?? BLANK_PNG, json);
}
