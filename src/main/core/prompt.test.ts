import { describe, expect, it } from 'vitest';
import type { AddonHost } from '../addons/host';
import type { HistoryMessage, PromptContext, PromptSection } from '../addons/api';
import { makeDumpJson, memoryStore } from '../../test/fixture';
import { DEFAULT_SETTINGS } from './settings';
import { importDump, parseDumpBuffer } from './dump';
import { applyMacros, assemblePrompt, type PromptInput, toHistory } from './prompt';

function host(extra: PromptSection[] = []): AddonHost {
  return {
    sections: async (_context: PromptContext) => extra,
    transformHistory: async (_context: PromptContext, history: HistoryMessage[]) => history,
    fit: async (_context: PromptContext, history: HistoryMessage[], budget: number) => {
      const kept: HistoryMessage[] = [];
      let used = 0;
      for (const message of [...history].reverse()) {
        if (used + message.tokens > budget) break;
        kept.unshift(message);
        used += message.tokens;
      }
      return kept;
    },
  } as unknown as AddonHost;
}

function input(overrides: Partial<PromptInput> = {}): PromptInput {
  const store = memoryStore();
  importDump(store, parseDumpBuffer(Buffer.from(makeDumpJson())), 'replace');
  const character = store.getCharacter(1);
  const thread = store.getThread(1);
  if (!character || !thread) throw new Error('fixture missing');
  return {
    character,
    thread,
    characters: new Map(store.allCharacters().map((candidate) => [candidate.id, candidate])),
    messages: store.listMessages(1),
    settings: { ...DEFAULT_SETTINGS, userName: 'Sam' },
    contextTokens: 4096,
    responseTokens: 200,
    kind: 'ai',
    instruction: '',
    ...overrides,
  };
}

describe('prompt assembly', () => {
  it('puts role, user name and addon sections in one system message and the reminder before the last message', async () => {
    const prompt = await assemblePrompt(host([{ id: 'x', text: 'Extra facts.', position: 'system', priority: 100 }]), input());
    const [system, ...rest] = prompt.messages;
    expect(system.role).toBe('system');
    expect(system.content).toContain('You are character 1');
    expect(system.content).toContain('The user is called Sam.');
    expect(system.content.endsWith('Extra facts.')).toBe(true);
    const reminderAt = rest.findIndex((message) => message.content === 'Stay in character.');
    expect(reminderAt).toBe(rest.length - 2);
  });

  it('maps speakers to roles and skips messages hidden from the AI', async () => {
    const data = input();
    data.messages[1].hiddenFrom = ['ai'];
    const history = toHistory(data, 'Sam');
    expect(history.map((message) => message.role)).toEqual(['assistant', 'assistant', 'user', 'assistant', 'user']);
    expect(history.find((message) => message.id === data.messages[1].id)).toBeUndefined();
    expect(history[0].role).toBe('assistant');
  });

  it('prefixes lines from other characters with their name', () => {
    const data = input();
    data.messages[0].characterId = 2;
    const history = toHistory(data, 'Sam');
    expect(history[0].content.startsWith('Character 2: ')).toBe(true);
  });

  it('ends with an instruction or kind note, and drops old messages when the budget is small', async () => {
    const withNote = await assemblePrompt(host(), input({ kind: 'narrator', instruction: 'a storm rolls in' }));
    const last = withNote.messages.at(-1);
    expect(last?.role).toBe('system');
    expect(last?.content).toContain('narrator');
    expect(last?.content).toContain('a storm rolls in');

    const tight = await assemblePrompt(host(), input({ contextTokens: 220, responseTokens: 200 }));
    expect(tight.droppedMessages).toBeGreaterThan(0);
  });

  it('replaces macros everywhere', async () => {
    const data = input();
    data.character.roleInstruction = '{{char}} talks to {{user}}.';
    const prompt = await assemblePrompt(host(), data);
    expect(prompt.messages[0].content).toContain('Character 1 talks to Sam.');
    expect(applyMacros('{{CHAR}}/{{user}}', 'A', 'B')).toBe('A/B');
  });
});
