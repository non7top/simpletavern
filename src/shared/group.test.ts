import { describe, expect, it } from 'vitest';
import { applyGroup, cleanGroup, DEFAULT_GROUP, type GroupConfig, memberIds, type Member, nextSpeaker, readGroup } from './group';
import type { Thread } from './types';

const members: Member[] = [
  { id: 1, name: 'Ann' },
  { id: 2, name: 'Bob Stone' },
  { id: 3, name: 'Cy' },
];
const config = (over: Partial<GroupConfig>): GroupConfig => ({ ...DEFAULT_GROUP, ...over });
const said = (characterId: number, message: string) => ({ characterId, message, hiddenFrom: [] as string[] });
const never = () => 0.99;
const always = () => 0;

describe('cleanGroup', () => {
  it('keeps valid values and drops the rest', () => {
    expect(cleanGroup({ order: 'list', muted: [3, 3, -1, 'x', 2.5, 1], talk: { '2': 80.7, '3': 50, x: 10, '4': 120, '5': 'high' }, turns: 99 })).toEqual({
      order: 'list',
      muted: [1, 3],
      talk: { '2': 80, '4': 100 },
      turns: 20,
    });
    expect(cleanGroup(null)).toEqual(DEFAULT_GROUP);
    expect(cleanGroup({ order: 'random' }).order).toBe('manual');
  });
});

describe('applyGroup', () => {
  const thread = { id: 1, characterId: 1, shortcutButtons: [] } as unknown as Thread;
  it('stores only what differs from the defaults', () => {
    expect('group' in applyGroup(thread, DEFAULT_GROUP)).toBe(false);
    const stored = applyGroup(thread, config({ order: 'natural', muted: [2] }));
    expect(readGroup(stored)).toEqual(config({ order: 'natural', muted: [2] }));
    expect('group' in applyGroup(stored, DEFAULT_GROUP)).toBe(false);
  });
});

describe('memberIds', () => {
  it('lists the chat character first, then the buttons, once each', () => {
    const button = (id: number) => ({ name: 'x', message: `/ai @X#${id} <optional writing instruction>`, insertionType: 'replace', autoSend: false, type: 'message' });
    const thread = { characterId: 5, shortcutButtons: [button(7), { name: 'Other', message: 'hello', insertionType: 'replace', autoSend: false, type: 'message' }, button(5), button(7), button(9)] } as unknown as Thread;
    expect(memberIds(thread)).toEqual([5, 7, 9]);
  });
});

describe('nextSpeaker, manual order', () => {
  it('lets the chat character answer unless it is muted, and has no automatic speaker', () => {
    expect(nextSpeaker({ members, config: DEFAULT_GROUP, messages: [], mustReply: true })).toBe(1);
    expect(nextSpeaker({ members, config: config({ muted: [1] }), messages: [], mustReply: true })).toBeNull();
    expect(nextSpeaker({ members, config: DEFAULT_GROUP, messages: [], mustReply: true, auto: true })).toBeNull();
  });
});

describe('nextSpeaker, list order', () => {
  const list = config({ order: 'list' });
  it('goes round the list after the last character who spoke', () => {
    expect(nextSpeaker({ members, config: list, messages: [], mustReply: true })).toBe(1);
    expect(nextSpeaker({ members, config: list, messages: [said(-1, 'hi'), said(1, 'a')], mustReply: false })).toBe(2);
    expect(nextSpeaker({ members, config: list, messages: [said(2, 'b'), said(3, 'c')], mustReply: false })).toBe(1);
    expect(nextSpeaker({ members, config: list, messages: [said(1, 'a'), said(-1, 'hi')], mustReply: true })).toBe(2);
  });
  it('skips muted members, and speaks again when nobody else is left', () => {
    expect(nextSpeaker({ members, config: config({ order: 'list', muted: [2] }), messages: [said(1, 'a')], mustReply: false })).toBe(3);
    expect(nextSpeaker({ members, config: config({ order: 'list', muted: [2, 3] }), messages: [said(1, 'a')], mustReply: false })).toBe(1);
    expect(nextSpeaker({ members, config: config({ order: 'list', muted: [1, 2, 3] }), messages: [], mustReply: true })).toBeNull();
  });
  it('ignores messages hidden from the model and the narrator', () => {
    const hidden = { characterId: 2, message: 'secret', hiddenFrom: ['ai'] };
    expect(nextSpeaker({ members, config: list, messages: [said(1, 'a'), hidden, said(-2, 'Night falls.')], mustReply: false })).toBe(2);
  });
});

describe('nextSpeaker, natural order', () => {
  const natural = config({ order: 'natural' });
  it('picks who was named in the last message, the first one named, by name or first name', () => {
    expect(nextSpeaker({ members, config: natural, messages: [said(-1, 'What do you think, bob?')], mustReply: true }, never)).toBe(2);
    expect(nextSpeaker({ members, config: natural, messages: [said(-1, 'Cy and Ann, come here')], mustReply: true }, never)).toBe(3);
    expect(nextSpeaker({ members, config: natural, messages: [said(-1, 'Bob Stone, hello')], mustReply: true }, never)).toBe(2);
  });
  it('does not take a first word shared by several members as naming one of them', () => {
    const twins: Member[] = [
      { id: 1, name: 'Mira Vale' },
      { id: 2, name: 'Mira Frost' },
      { id: 3, name: 'Cy' },
    ];
    expect(nextSpeaker({ members: twins, config: natural, messages: [said(-1, 'Mira Frost, what now?')], mustReply: true }, never)).toBe(2);
    expect(nextSpeaker({ members: twins, config: config({ order: 'natural', talk: { '1': 0, '2': 0, '3': 0 } }), messages: [said(-1, 'Mira, what now?')], mustReply: false }, never)).toBeNull();
  });
  it('does not match a name inside a longer word, and ignores a muted member', () => {
    expect(nextSpeaker({ members, config: config({ order: 'natural', talk: { '1': 0, '2': 0, '3': 0 } }), messages: [said(-1, 'Cyan is a colour')], mustReply: false }, never)).toBeNull();
    expect(nextSpeaker({ members, config: config({ order: 'natural', muted: [2], talk: { '1': 100 } }), messages: [said(-1, 'Bob?')], mustReply: false }, always)).not.toBe(2);
  });
  it('does not pick the member who wrote the last message, even when named in it', () => {
    expect(nextSpeaker({ members, config: natural, messages: [said(1, 'Ann waves.')], mustReply: false }, always)).not.toBe(1);
  });
  it('lets the chance to speak decide when nobody is named', () => {
    const quiet = config({ order: 'natural', talk: { '1': 0, '2': 0, '3': 0 } });
    expect(nextSpeaker({ members, config: quiet, messages: [said(-1, 'hello')], mustReply: false }, always)).toBeNull();
    expect(nextSpeaker({ members, config: natural, messages: [said(-1, 'hello')], mustReply: false }, never)).toBeNull();
    expect(nextSpeaker({ members, config: natural, messages: [said(-1, 'hello')], mustReply: false }, always)).not.toBeNull();
  });
  it('still answers a message from you when every roll fails, with the most talkative', () => {
    const chatty = config({ order: 'natural', talk: { '1': 10, '2': 40, '3': 20 } });
    expect(nextSpeaker({ members, config: chatty, messages: [said(-1, 'hello')], mustReply: true }, never)).toBe(2);
  });
  it('a character with a chance of 100 always speaks, one with 0 only when named or when it must', () => {
    const only = config({ order: 'natural', talk: { '1': 0, '2': 100, '3': 0 } });
    for (let round = 0; round < 20; round += 1) expect(nextSpeaker({ members, config: only, messages: [said(-1, 'hello')], mustReply: false })).toBe(2);
  });
  it('falls back to the only member left', () => {
    expect(nextSpeaker({ members: members.slice(0, 1), config: natural, messages: [said(1, 'hi')], mustReply: true }, never)).toBe(1);
  });
});
