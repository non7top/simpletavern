import { crc32, deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { characterFromCard, characterFromCardFile, stripCardChunks } from './characterCard';

const BLANK_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

function chunk(type: string, data: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'latin1');
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, tail]);
}

// Puts a chunk before IEND, as the card tools do.
function withChunk(png: Buffer, extra: Buffer): Buffer {
  return Buffer.concat([png.subarray(0, png.length - 12), extra, png.subarray(png.length - 12)]);
}

const textChunk = (keyword: string, text: string) => chunk('tEXt', Buffer.concat([Buffer.from(keyword, 'latin1'), Buffer.from([0]), Buffer.from(text, 'latin1')]));
const encode = (card: unknown) => Buffer.from(JSON.stringify(card)).toString('base64');

const V2 = {
  spec: 'chara_card_v2',
  spec_version: '2.0',
  data: {
    name: 'Mira',
    description: 'A ship mechanic.',
    personality: 'Dry humour.',
    scenario: 'The engine room.',
    first_mes: 'Hand me that wrench, <USER>.',
    mes_example: '<START>\n{{user}}: Hi\n{{char}}: Hello',
    system_prompt: 'Write in third person.',
    post_history_instructions: 'Stay in character.',
    alternate_greetings: ['Oh, it is you.', '  '],
    creator: 'someone',
    creator_notes: 'Best with 8k context.',
    character_version: '1.2',
    tags: ['sci-fi'],
    character_book: { entries: [{ keys: ['engine'], content: 'Old engine.' }] },
    extensions: { talkativeness: '0.5' },
  },
};

describe('characterFromCard', () => {
  it('maps a version 2 card onto the character fields', () => {
    const character = characterFromCard(V2);
    expect(character.name).toBe('Mira');
    expect(character.roleInstruction).toBe(
      '# {{char}} Description:\nA ship mechanic.\n\n# {{char}} Personality:\nDry humour.\n\n# Scenario:\nThe engine room.\n\n# Example dialogue:\n{{user}}: Hi\n{{char}}: Hello',
    );
    expect(character.initialMessages).toEqual([{ author: 'ai', content: 'Hand me that wrench, {{user}}.' }]);
    expect(character.generalWritingInstructions).toBe('Write in third person.');
    expect(character.reminderMessage).toBe('Stay in character.');
  });

  it('takes the card tags as the character tags', () => {
    expect(characterFromCard(V2).tags).toEqual(['sci-fi']);
    expect(characterFromCard({ name: 'X', tags: ['a', 'A', ' b '] }).tags).toEqual(['a', 'b']);
    expect(characterFromCard({ name: 'X' }).tags).toBeUndefined();
  });

  it('keeps what has no field of its own, and drops empty alternates', () => {
    expect(characterFromCard(V2).importedCard).toEqual({
      spec: 'chara_card_v2',
      specVersion: '2.0',
      alternateGreetings: ['Oh, it is you.'],
      tags: ['sci-fi'],
      creator: 'someone',
      creatorNotes: 'Best with 8k context.',
      characterVersion: '1.2',
      characterBook: V2.data.character_book,
      extensions: { talkativeness: '0.5' },
    });
  });

  it('uses a lone description as the whole role instruction', () => {
    expect(characterFromCard({ name: 'Old', description: 'Plain.\r\n<BOT> waves.' }).roleInstruction).toBe('Plain.\n{{char}} waves.');
  });

  it('reads a flat version 1 card and a version 3 card the same way', () => {
    expect(characterFromCard({ name: 'Flat', description: 'D', first_mes: 'Hi' })).toEqual({
      name: 'Flat',
      roleInstruction: 'D',
      initialMessages: [{ author: 'ai', content: 'Hi' }],
    });
    expect(characterFromCard({ spec: 'chara_card_v3', spec_version: '3.0', data: { name: 'Three', description: 'D' } }).name).toBe('Three');
  });

  it('rejects things that are not cards', () => {
    expect(() => characterFromCard('Mira')).toThrow(/not a character card/);
    expect(() => characterFromCard([])).toThrow(/not a character card/);
    expect(() => characterFromCard({ spec: 'chara_card_v2', data: { name: '  ' } })).toThrow(/no name/);
  });
});

describe('characterFromCardFile', () => {
  it('reads a card .json file, with or without a byte order mark', () => {
    expect(characterFromCardFile(Buffer.from(JSON.stringify(V2))).name).toBe('Mira');
    expect(characterFromCardFile(Buffer.from(`﻿${JSON.stringify(V2)}`)).name).toBe('Mira');
    expect(() => characterFromCardFile(Buffer.from('not json'))).toThrow(/not a readable/);
  });

  it('reads the card from a PNG text chunk and uses the picture, without the card text, as the avatar', () => {
    const png = withChunk(BLANK_PNG, textChunk('chara', encode(V2.data)));
    const character = characterFromCardFile(png);
    expect(character.name).toBe('Mira');
    const avatar = (character.avatar as { url: string }).url;
    expect(avatar.startsWith('data:image/png;base64,')).toBe(true);
    const stored = Buffer.from(avatar.split(',')[1], 'base64');
    expect(stored.equals(BLANK_PNG)).toBe(true);
  });

  it('prefers the version 3 chunk when both are present', () => {
    const png = withChunk(withChunk(BLANK_PNG, textChunk('chara', encode({ name: 'Old' }))), textChunk('ccv3', encode({ spec: 'chara_card_v3', data: { name: 'New' } })));
    expect(characterFromCardFile(png).name).toBe('New');
  });

  it('reads compressed international text chunks', () => {
    const body = deflateSync(Buffer.from(encode({ name: 'Zed' })));
    const compressed = chunk('iTXt', Buffer.concat([Buffer.from('chara\0'), Buffer.from([1, 0]), Buffer.from('\0\0'), body]));
    expect(characterFromCardFile(withChunk(BLANK_PNG, compressed)).name).toBe('Zed');
    const plain = chunk('iTXt', Buffer.concat([Buffer.from('chara\0'), Buffer.from([0, 0]), Buffer.from('\0\0'), Buffer.from(encode({ name: 'Zed' }))]));
    expect(characterFromCardFile(withChunk(BLANK_PNG, plain)).name).toBe('Zed');
  });

  it('says so when a PNG has no card or is cut off', () => {
    expect(() => characterFromCardFile(BLANK_PNG)).toThrow(/no character card/);
    expect(() => characterFromCardFile(BLANK_PNG.subarray(0, 40))).toThrow(/damaged/);
  });
});

describe('stripCardChunks', () => {
  it('removes only the card chunks', () => {
    const other = chunk('tEXt', Buffer.from('Comment\0keep me', 'latin1'));
    const png = withChunk(withChunk(BLANK_PNG, textChunk('chara', encode({ name: 'A' }))), other);
    expect(stripCardChunks(png).equals(withChunk(BLANK_PNG, other))).toBe(true);
  });
});
