import { describe, expect, it } from 'vitest';
import type { Character } from '../shared/types';
import { applyForm, toForm } from './characterForm';

const base = {
  name: 'Ann',
  roleInstruction: 'Be Ann.',
  avatar: { url: 'https://x/a.png', size: 1, shape: 'square', extra: 1 },
  userCharacter: { avatar: {} },
  systemCharacter: { avatar: {} },
  scene: { background: { url: '' }, music: { url: '' } },
  initialMessages: [{ author: 'ai', content: 'Hi' }],
  shortcutButtons: [],
  loreBookUrls: [],
  temperature: 0.8,
  maxTokensPerMessage: 500,
  $types: { maxParagraphCountPerMessage: 'undef', loreBookUrls: 'arrayNonindexKeys' },
  unknownField: 'kept',
} as unknown as Partial<Character>;

describe('character form', () => {
  it('round-trips an untouched character without losing fields', () => {
    const out = applyForm(base, toForm(base));
    expect(out.unknownField).toBe('kept');
    expect(out.avatar).toEqual({ url: 'https://x/a.png', size: 1, shape: 'square', extra: 1 });
    expect(out.initialMessages).toEqual([{ author: 'ai', content: 'Hi' }]);
    expect(out.maxParagraphCountPerMessage).toBeUndefined();
    expect(out.$types?.maxParagraphCountPerMessage).toBe('undef');
    expect(out.userCharacter).toEqual({ avatar: {} });
  });

  it('edits the tags as a comma separated line', () => {
    const tagged = { ...base, tags: ['elf', 'mage'] } as Partial<Character>;
    expect(toForm(tagged).tags).toBe('elf, mage');
    expect(applyForm(tagged, { ...toForm(tagged), tags: 'mage, rogue, Mage' }).tags).toEqual(['mage', 'rogue']);
    expect(applyForm(tagged, { ...toForm(tagged), tags: '' }).tags).toEqual([]);
  });

  it('stores the paragraph limit as a number and drops the undefined marker', () => {
    const out = applyForm(base, { ...toForm(base), maxParagraphs: '3' });
    expect(out.maxParagraphCountPerMessage).toBe(3);
    expect(out.$types?.maxParagraphCountPerMessage).toBeUndefined();
  });

  it('writes the user persona, system name, scene and lore lines', () => {
    const form = {
      ...toForm(base),
      userName: 'Sam',
      userRole: 'A tall knight.',
      userAvatarUrl: 'https://x/u.png',
      userAvatarSize: '2',
      userAvatarShape: 'circle',
      systemName: 'Voice',
      background: 'https://x/bg.jpg',
      lore: ' https://x/a.txt \n\nhttps://x/b.txt',
    };
    const out = applyForm(base, form);
    expect(out.userCharacter).toEqual({ name: 'Sam', roleInstruction: 'A tall knight.', avatar: { url: 'https://x/u.png', size: 2, shape: 'circle' } });
    expect(out.systemCharacter?.name).toBe('Voice');
    expect(out.scene?.background).toEqual({ url: 'https://x/bg.jpg' });
    expect(out.loreBookUrls).toEqual(['https://x/a.txt', 'https://x/b.txt']);
  });

  it('stores the user reminder note and removes it when emptied', () => {
    const out = applyForm(base, { ...toForm(base), userReminder: 'Plain speech.' });
    expect(out.userCharacter).toEqual({ reminderMessage: 'Plain speech.', avatar: {} });
    const again = applyForm(out, { ...toForm(out), userReminder: '' });
    expect(again.userCharacter).toEqual({ avatar: {} });
  });

  it('removes an emptied user name instead of storing an empty string', () => {
    const withName = { ...base, userCharacter: { name: 'Sam', avatar: {} } } as Partial<Character>;
    const out = applyForm(withName, { ...toForm(withName), userName: '' });
    expect(out.userCharacter).toEqual({ avatar: {} });
  });

  it('parses shortcut buttons and rejects broken ones', () => {
    const good = '[{"name":"Go","message":"/ai","insertionType":"replace","autoSend":false,"type":"message"}]';
    expect(applyForm(base, { ...toForm(base), shortcuts: good }).shortcutButtons).toHaveLength(1);
    expect(() => applyForm(base, { ...toForm(base), shortcuts: '[{"name":1}]' })).toThrow('name');
    expect(() => applyForm(base, { ...toForm(base), shortcuts: '{' })).toThrow('JSON');
  });

  it('accepts -1 as no limit for max tokens and rejects other small values', () => {
    expect(applyForm(base, { ...toForm(base), maxTokens: '-1' }).maxTokensPerMessage).toBe(-1);
    expect(() => applyForm(base, { ...toForm(base), maxTokens: '0' })).toThrow('-1');
    expect(() => applyForm(base, { ...toForm(base), maxTokens: '5' })).toThrow('Max tokens');
  });

  it('saves the AI generation ideas, token limit and customized instructions in the card', () => {
    const form = { ...toForm(base), descriptionPrompt: 'grumpy clockmaker', descriptionInstruction: 'Write a terse bio.', descriptionMaxTokens: '6000', avatarPrompt: 'red scarf' };
    const out = applyForm(base, form);
    expect(out.aiGeneration).toEqual({ descriptionPrompt: 'grumpy clockmaker', descriptionInstruction: 'Write a terse bio.', descriptionMaxTokens: 6000, avatarPrompt: 'red scarf' });

    const reopened = toForm(out);
    expect(reopened).toMatchObject({ descriptionPrompt: 'grumpy clockmaker', descriptionInstruction: 'Write a terse bio.', descriptionMaxTokens: '6000', avatarPrompt: 'red scarf' });
  });

  it('does not store the default instructions and restores them when opened', () => {
    const out = applyForm(base, toForm(base));
    expect(out.aiGeneration).toEqual({ descriptionPrompt: '', descriptionMaxTokens: 4000, avatarPrompt: '' });
    expect(toForm(out).descriptionInstruction).toBe(toForm(null).descriptionInstruction);
    expect(toForm(null).descriptionInstruction).toContain('# Visual Description:');
  });

  it('rejects an out-of-range description token limit', () => {
    expect(() => applyForm(base, { ...toForm(base), descriptionMaxTokens: '10' })).toThrow('Description max tokens');
    expect(() => applyForm(base, { ...toForm(base), descriptionMaxTokens: '' })).toThrow('Description max tokens');
  });

  it('rejects a missing name and out-of-range numbers', () => {
    expect(() => applyForm(base, { ...toForm(base), name: ' ' })).toThrow('name');
    expect(() => applyForm(base, { ...toForm(base), temperature: '9' })).toThrow('Temperature');
    expect(() => applyForm(base, { ...toForm(base), avatarSize: 'x' })).toThrow('Avatar size');
  });
});
