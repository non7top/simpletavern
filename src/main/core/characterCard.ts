import { inflateSync } from 'node:zlib';
import { cleanTags } from '../../shared/characterLibrary';
import type { NewCharacter } from '../../shared/types';

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
export const MAX_CARD_FILE_BYTES = 30 * 1024 * 1024;
const MAX_JSON_BYTES = 10 * 1024 * 1024;
const CARD_KEYWORDS = ['ccv3', 'chara'];

interface PngChunk {
  type: string;
  data: Buffer;
  raw: Buffer;
}

export const isPng = (file: Buffer): boolean => file.length >= PNG_SIGNATURE.length && file.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE);

function* pngChunks(png: Buffer): Generator<PngChunk> {
  let at = PNG_SIGNATURE.length;
  while (at < png.length) {
    if (at + 12 > png.length) throw new Error('That PNG is damaged.');
    const size = png.readUInt32BE(at);
    const end = at + 12 + size;
    if (end > png.length) throw new Error('That PNG is damaged.');
    yield { type: png.toString('latin1', at + 4, at + 8), data: png.subarray(at + 8, at + 8 + size), raw: png.subarray(at, end) };
    at = end;
  }
}

// tEXt, zTXt and iTXt all start with a keyword; the text after it is what the card tools write their JSON into.
function textChunk(chunk: PngChunk): { keyword: string; text: string } | null {
  const { data } = chunk;
  const nul = data.indexOf(0);
  if (nul < 1) return null;
  const keyword = data.toString('latin1', 0, nul);
  try {
    if (chunk.type === 'tEXt') return { keyword, text: data.toString('latin1', nul + 1) };
    if (chunk.type === 'zTXt') return { keyword, text: inflateSync(data.subarray(nul + 2), { maxOutputLength: MAX_JSON_BYTES }).toString('latin1') };
    if (chunk.type === 'iTXt') {
      const compressed = data[nul + 1] === 1;
      const langEnd = data.indexOf(0, nul + 3);
      const translatedEnd = langEnd < 0 ? -1 : data.indexOf(0, langEnd + 1);
      if (translatedEnd < 0) return null;
      const body = data.subarray(translatedEnd + 1);
      return { keyword, text: (compressed ? inflateSync(body, { maxOutputLength: MAX_JSON_BYTES }) : body).toString('utf8') };
    }
  } catch {
    return null;
  }
  return null;
}

// The card JSON of a character PNG, newest format first; null when the image carries none.
export function cardJsonFromPng(png: Buffer): string | null {
  const found = new Map<string, string>();
  for (const chunk of pngChunks(png)) {
    const text = textChunk(chunk);
    if (text && CARD_KEYWORDS.includes(text.keyword.toLowerCase())) found.set(text.keyword.toLowerCase(), text.text);
  }
  for (const keyword of CARD_KEYWORDS) {
    const encoded = found.get(keyword);
    if (encoded) return Buffer.from(encoded.trim(), 'base64').toString('utf8');
  }
  return null;
}

// The image without its card text, so the card is not stored twice (once as the avatar, once as the fields).
export function stripCardChunks(png: Buffer): Buffer {
  const kept: Buffer[] = [PNG_SIGNATURE];
  for (const chunk of pngChunks(png)) {
    const text = textChunk(chunk);
    if (text && CARD_KEYWORDS.includes(text.keyword.toLowerCase())) continue;
    kept.push(chunk.raw);
  }
  return Buffer.concat(kept);
}

const asText = (value: unknown): string => (typeof value === 'string' ? value.replace(/\r\n?/g, '\n').trim() : '');

// Version 1 cards wrote <USER> and <BOT>.
function normalize(text: string): string {
  return text
    .replace(/<USER>/gi, '{{user}}')
    .replace(/<BOT>/gi, '{{char}}')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const withoutStartMarkers = (text: string): string => text.replace(/^[ \t]*<START>[ \t]*$/gim, '').trim();

function describeCharacter(source: Record<string, unknown>): string {
  const parts: [string, string][] = [
    ['# {{char}} Description:', asText(source.description)],
    ['# {{char}} Personality:', asText(source.personality)],
    ['# Scenario:', asText(source.scenario)],
    ['# Example dialogue:', withoutStartMarkers(asText(source.mes_example))],
  ];
  const filled = parts.filter(([, body]) => body !== '');
  if (filled.length === 1 && filled[0][0] === parts[0][0]) return normalize(filled[0][1]);
  return normalize(filled.map(([heading, body]) => `${heading}\n${body}`).join('\n\n'));
}

// Fields with no place in the Perchance character model; kept so they are not lost and can be written back out.
function leftovers(card: Record<string, unknown>, source: Record<string, unknown>): Record<string, unknown> | undefined {
  const keep: Record<string, unknown> = {};
  const alternates = Array.isArray(source.alternate_greetings) ? source.alternate_greetings.filter((item): item is string => typeof item === 'string' && item.trim() !== '') : [];
  const tags = Array.isArray(source.tags) ? source.tags.filter((item): item is string => typeof item === 'string') : [];
  if (typeof card.spec === 'string') keep.spec = card.spec;
  if (typeof card.spec_version === 'string') keep.specVersion = card.spec_version;
  if (alternates.length) keep.alternateGreetings = alternates;
  if (tags.length) keep.tags = tags;
  for (const [from, to] of [['creator', 'creator'], ['creator_notes', 'creatorNotes'], ['character_version', 'characterVersion']] as const) {
    const value = asText(source[from]);
    if (value) keep[to] = value;
  }
  if (source.character_book && typeof source.character_book === 'object') keep.characterBook = source.character_book;
  if (source.extensions && typeof source.extensions === 'object' && Object.keys(source.extensions).length) keep.extensions = source.extensions;
  return Object.keys(keep).length ? keep : undefined;
}

// Reads a version 1 (flat), version 2 or version 3 card object.
export function characterFromCard(card: unknown): NewCharacter {
  if (typeof card !== 'object' || card === null || Array.isArray(card)) throw new Error('That file is not a character card.');
  const top = card as Record<string, unknown>;
  const nested = top.data;
  const source = typeof top.spec === 'string' && typeof nested === 'object' && nested !== null && !Array.isArray(nested) ? (nested as Record<string, unknown>) : top;
  const name = asText(source.name);
  if (!name) throw new Error('The card has no name.');

  const character: NewCharacter = { name, roleInstruction: describeCharacter(source) };
  const greeting = normalize(asText(source.first_mes));
  if (greeting) character.initialMessages = [{ author: 'ai', content: greeting }];
  const reminder = normalize(asText(source.post_history_instructions));
  if (reminder) character.reminderMessage = reminder;
  const writing = normalize(asText(source.system_prompt));
  if (writing) character.generalWritingInstructions = writing;
  const extra = leftovers(top, source);
  const tags = cleanTags(source.tags);
  if (tags.length) character.tags = tags;
  if (extra) character.importedCard = extra;
  return character;
}

// A character PNG (card JSON in a text chunk, the image becomes the avatar) or a card .json file.
export function characterFromCardFile(file: Buffer): NewCharacter {
  if (file.length > MAX_CARD_FILE_BYTES) throw new Error('That file is too large to import.');
  if (isPng(file)) {
    const json = cardJsonFromPng(file);
    if (!json) throw new Error('That image has no character card in it.');
    const character = characterFromCard(parseJson(json));
    character.avatar = { url: `data:image/png;base64,${stripCardChunks(file).toString('base64')}`, size: 1, shape: 'square' };
    return character;
  }
  return characterFromCard(parseJson(file.toString('utf8').replace(/^﻿/, '')));
}

function parseJson(text: string): unknown {
  if (text.length > MAX_JSON_BYTES) throw new Error('That file is too large to import.');
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('That file is not a readable character card.');
  }
}
