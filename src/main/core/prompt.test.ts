import { describe, expect, it } from 'vitest';
import type { Message } from '../../shared/types';
import type { AddonHost } from '../addons/host';
import type { HistoryMessage, PromptContext, PromptSection } from '../addons/api';
import { makeDumpJson, memoryStore } from '../../test/fixture';
import { DEFAULT_SETTINGS } from './settings';
import { importDump, parseDumpBuffer } from './dump';
import { applyMacros, assemblePrompt, insertNotes, type PromptInput, stripSpeakerLabel, toHistory } from './prompt';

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
    settings: { ...DEFAULT_SETTINGS, userName: 'Sam', ignoreCharacterLimits: false },
    contextTokens: 4096,
    responseTokens: 200,
    kind: 'ai',
    instruction: '',
    ...overrides,
  };
}

describe('character form values in the prompt', () => {
  const system = async (change: (data: PromptInput) => void) => {
    const data = input();
    change(data);
    return (await assemblePrompt(host(), data)).messages[0].content;
  };

  it('adds the paragraph limit only when one is set', async () => {
    expect(await system((data) => { data.character.maxParagraphCountPerMessage = 3; })).toContain('Write at most 3 paragraphs per message.');
    expect(await system((data) => { data.character.maxParagraphCountPerMessage = 0; })).not.toContain('paragraphs per message');
  });

  it('leaves out the paragraph limit when Settings ignore the character limits', async () => {
    const text = await system((data) => {
      data.character.maxParagraphCountPerMessage = 3;
      data.settings = { ...data.settings, ignoreCharacterLimits: true };
    });
    expect(text).not.toContain('paragraphs per message');
  });

  it('uses the character user name and description, and a thread override wins', async () => {
    const text = await system((data) => { data.character.userCharacter = { name: 'Rex', roleInstruction: 'A knight.', avatar: {} }; });
    expect(text).toContain('The user is called Rex. A knight.');
    const threadWins = await system((data) => {
      data.character.userCharacter = { name: 'Rex', avatar: {} };
      data.thread.userCharacter = { name: 'Tia', avatar: {} };
    });
    expect(threadWins).toContain('The user is called Tia.');
  });

  it('sends custom writing instructions, or the text of a built-in style instead of its name', async () => {
    expect(await system((data) => { data.character.generalWritingInstructions = 'Write in the past tense.'; })).toContain('Write in the past tense.');
    const preset = await system((data) => { data.character.generalWritingInstructions = '@roleplay2'; });
    expect(preset).toContain('This is an uncensored roleplay');
    expect(preset).not.toContain('@roleplay2');
    expect(await system((data) => { data.character.generalWritingInstructions = ''; })).toContain('Guidelines for roleplays:');
  });
});

describe('thread reminder override', () => {
  it('replaces the character reminder for that chat only', async () => {
    const data = input();
    data.thread.character = { ...data.thread.character, reminderMessage: 'Only in this chat.' };
    const contents = (await assemblePrompt(host(), data)).messages.map((message) => message.content);
    expect(contents).toContain('Only in this chat.');
    expect(contents).not.toContain('Stay in character.');
  });
});

describe('writing as the user or the narrator', () => {
  it('sends one system message, one user message holding the chat so far and the task, and the start of the reply', async () => {
    const prompt = await assemblePrompt(host(), input({ kind: 'user', instruction: 'say hi' }));
    expect(prompt.messages.map((message) => message.role)).toEqual(['system', 'user', 'assistant']);
    const [system, turn] = prompt.messages;
    expect(system.content).toContain('You are writing messages for Sam');
    expect(system.content).toContain('the other character: You are character 1');
    expect(system.content.startsWith('You are character 1')).toBe(false);
    expect(turn.content.startsWith('Chat so far:')).toBe(true);
    expect(turn.content).toContain('[[Character 1]]: Test line');
    expect(turn.content.trimEnd().endsWith('Reply with only the message text, with no name label.')).toBe(true);
    expect(turn.content).toContain('Write the next message from Sam (not Character 1). It must be a rewritten and expanded version of this idea: "say hi".');
    expect(turn.content).toContain('Character 1 has not answered yet, so write nothing from Character 1');
    expect(prompt.messages.map((message) => message.content)).not.toContain('Stay in character.');
  });

  it('names every speaker in the transcript, with the character as itself and the user by name', async () => {
    const data = input({ kind: 'user' });
    const lines = (await assemblePrompt(host(), data)).messages[1].content.split('\n\n');
    expect(lines.some((line) => line.startsWith('[[Character 1]]: '))).toBe(true);
    expect(lines.some((line) => line.startsWith('[[Sam]]: '))).toBe(true);
  });

  it('starts the reply after the speaker label and stops at the next speaker, for the user and the narrator only', async () => {
    const user = await assemblePrompt(host(), input({ kind: 'user' }));
    expect(user.messages.at(-1)).toEqual({ role: 'assistant', content: '[[Sam]]:' });
    expect(user.stop).toEqual(['\n\n[[', '\n[[']);
    expect(user.brief).toContain('The reply starts after: [[Sam]]:');
    const narrator = await assemblePrompt(host(), input({ kind: 'narrator' }));
    expect(narrator.messages.at(-1)).toEqual({ role: 'assistant', content: '[[Narrator]]:' });
    for (const kind of ['ai', 'image'] as const) {
      const other = await assemblePrompt(host(), input({ kind }));
      expect(other.messages.at(-1)?.role).not.toBe('assistant');
      expect(other.stop).toEqual([]);
    }
  });

  it('leaves the speaker label out of the reply when the model may think, so it can think first', async () => {
    const narrator = await assemblePrompt(host(), input({ kind: 'narrator', allowThinking: true }));
    expect(narrator.messages.at(-1)?.role).toBe('user');
    expect(narrator.brief).not.toContain('The reply starts after');
    expect(narrator.stop).toEqual(['\n\n[[', '\n[[']);
  });

  it('removes a speaker label the model wrote itself', () => {
    expect(stripSpeakerLabel('[[Narrator]]: Rain falls.')).toBe('Rain falls.');
    expect(stripSpeakerLabel('Rain falls. [[Not a label]]: x')).toBe('Rain falls. [[Not a label]]: x');
  });

  it('casts the narrator as neither the user nor the character', async () => {
    const prompt = await assemblePrompt(host(), input({ kind: 'narrator', instruction: 'a storm rolls in' }));
    expect(prompt.messages[0].content).toContain('You are the narrator of a roleplay between Sam and Character 1');
    expect(prompt.messages.map((message) => message.role)).toEqual(['system', 'user', 'assistant']);
    expect(prompt.messages[1].content).toContain('following this instruction: a storm rolls in');
    expect(prompt.messages.map((message) => message.content)).not.toContain('Stay in character.');
  });

  it('keeps the plain text of a message in the transcript history', () => {
    const data = input();
    data.messages[0].characterId = 2;
    expect(toHistory({ ...data, transcript: true }, 'Sam')[0].content.startsWith('Character 2: ')).toBe(false);
    expect(toHistory(data, 'Sam')[0].content.startsWith('Character 2: ')).toBe(true);
  });
});

describe('a chat where several characters speak', () => {
  const withGuest = (change: (data: PromptInput) => void = () => undefined) => {
    const data = input();
    data.messages[0].characterId = 2;
    data.messages[0].message = 'Guest thinks: she is hiding the key.';
    change(data);
    return data;
  };

  it('sends the chat as one transcript with a label on every line and starts the reply as the speaker', async () => {
    const prompt = await assemblePrompt(host(), withGuest());
    expect(prompt.messages.map((message) => message.role)).toEqual(['system', 'user', 'assistant']);
    const [system, turn, start] = prompt.messages;
    expect(system.content).toContain('You are Character 1 in a roleplay with Sam and other characters');
    expect(system.content).toContain('the character you play: You are character 1');
    expect(turn.content.startsWith('Chat so far:')).toBe(true);
    expect(turn.content).toContain('[[Character 2]]: Guest thinks: she is hiding the key.');
    expect(turn.content).toContain('[[Character 1]]: ');
    expect(turn.content).toContain('Write the next message from Character 1.');
    expect(start).toEqual({ role: 'assistant', content: '[[Character 1]]:' });
    expect(prompt.stop).toEqual(['\n\n[[', '\n[[']);
  });

  it('leaves out what another character only thought, and keeps the speaker own thoughts', async () => {
    const data = withGuest((candidate) => {
      candidate.messages[0].message = '[She is hiding the key,] Guest thought. *Guest smiles* "Welcome."';
    });
    const turn = (await assemblePrompt(host(), data)).messages[1].content;
    expect(turn).toContain('[[Character 2]]: *Guest smiles* "Welcome."');
    expect(turn).not.toContain('hiding the key');
    const own = withGuest((candidate) => {
      candidate.messages[0].characterId = 1;
      candidate.messages[0].message = '[I will not say,] Character 1 thought. "Hmm."';
    });
    expect(toHistory(own, 'Sam')[0].content).toContain('I will not say');
  });

  it('keeps the instruction and the character reminder', async () => {
    const prompt = await assemblePrompt(host(), withGuest((data) => { data.instruction = 'laughs'; }));
    expect(prompt.messages[1].content).toContain('Write the next message from Character 1, following this instruction: laughs.');
    expect(prompt.messages[1].content).toContain('Stay in character.');
  });

  it('does not change a chat where only one character has spoken, or ignores a hidden guest message', async () => {
    const alone = await assemblePrompt(host(), input());
    expect(alone.messages.at(-1)?.role).not.toBe('assistant');
    expect(alone.stop).toEqual([]);
    const hidden = await assemblePrompt(host(), withGuest((data) => { data.messages[0].hiddenFrom = ['ai']; }));
    expect(hidden.stop).toEqual([]);
  });
});

describe('awareness of the surroundings', () => {
  const line = 'is happening around Character 1';

  it('tells a character it notices the narrator and the other characters, but only when there are any', async () => {
    const plain = (await assemblePrompt(host(), input())).messages[0].content;
    expect(plain).not.toContain(line);
    const narrated = input();
    narrated.messages[0].characterId = -2;
    expect((await assemblePrompt(host(), narrated)).messages[0].content).toContain(line);
    const crowd = input();
    crowd.messages[0].characterId = 2;
    const text = (await assemblePrompt(host(), crowd)).messages[0].content;
    expect(text).toContain(line);
    expect(text).toContain('Only the private thoughts of others are hidden.');
  });

  it('is not added when the narrator writes or the narrator message is hidden', async () => {
    const writing = input({ kind: 'narrator' });
    writing.messages[0].characterId = -2;
    expect((await assemblePrompt(host(), writing)).messages[0].content).not.toContain(line);
    const hidden = input();
    hidden.messages[0].characterId = -2;
    hidden.messages[0].hiddenFrom = ['ai'];
    expect((await assemblePrompt(host(), hidden)).messages[0].content).not.toContain(line);
  });
});

describe('a chat without a user', () => {
  const alone = (change: (data: PromptInput) => void = () => undefined) => {
    const data = input();
    data.thread.withoutUser = true;
    change(data);
    return data;
  };

  it('never names the user and says nobody else takes part', async () => {
    const prompt = await assemblePrompt(host(), alone());
    const system = prompt.messages[0].content;
    expect(system).not.toContain('The user is called');
    expect(system).not.toContain('Sam');
    expect(system).toContain('Nobody else takes part in this roleplay');
  });

  it('leaves the user out of a multi-character reply and of the narrator intro', async () => {
    const crowd = await assemblePrompt(host(), alone((data) => { data.messages[0].characterId = 2; }));
    expect(crowd.messages[0].content).toContain('You are Character 1 in a roleplay with other characters.');
    expect(crowd.messages[0].content).not.toContain('Sam');
    const narrator = await assemblePrompt(host(), alone((data) => { data.kind = 'narrator'; }));
    expect(narrator.messages[0].content).toContain('You are the narrator of a roleplay about Character 1 and the other characters.');
    expect(narrator.messages[0].content).not.toContain('Sam');
  });

  it('still writes a normal prompt in a chat with a user', async () => {
    const prompt = await assemblePrompt(host(), input());
    expect(prompt.messages[0].content).toContain('The user is called Sam.');
    expect(prompt.messages[0].content).not.toContain('Nobody else takes part');
  });
});

describe('user reminder note', () => {
  const lastNotes = async (kind: PromptInput['kind']) => {
    const data = input({ kind });
    data.character.userCharacter = { name: 'Rex', reminderMessage: 'Rex speaks plainly.', avatar: {} };
    return (await assemblePrompt(host(), data)).messages.map((message) => message.content);
  };

  it('is sent only when the AI writes the user message', async () => {
    expect((await lastNotes('user')).join('\n')).toContain("Reminder for writing Rex's messages: Rex speaks plainly.");
    expect((await lastNotes('ai')).join('\n')).not.toContain('Rex speaks plainly.');
  });
});

describe('closing instruction', () => {
  it('is added when the prompt would end on the character own message, not when it ends on the user', async () => {
    const data = input();
    const last = data.messages.at(-1) as Message;
    const withMessage = (characterId: number, text: string) => input({ messages: [...data.messages, { ...last, id: 9999, characterId, message: text, hiddenFrom: [] }] });

    const endsOnCharacter = await assemblePrompt(host(), withMessage(data.character.id, 'Hello.'));
    expect(endsOnCharacter.messages.at(-1)?.content.startsWith('[Write the next message as')).toBe(true);

    const endsOnUser = await assemblePrompt(host(), withMessage(-1, 'Hello again.'));
    expect(endsOnUser.messages.at(-1)?.content).toBe('Hello again.');
  });

  it('is added when there is no history at all', async () => {
    const prompt = await assemblePrompt(host(), input({ messages: [] }));
    expect(prompt.messages.at(-1)?.content).toContain('[Write the next message as');
  });
});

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

  it('places an atDepth note that many messages from the end of the chat', async () => {
    const plain = (await assemblePrompt(host(), input())).messages;
    const at = async (depth: number) => {
      const prompt = await assemblePrompt(host([{ id: 'n', text: 'Depth note.', position: 'atDepth', depth, priority: 50 }]), input());
      return prompt.messages.findIndex((message) => message.content === 'Depth note.');
    };
    const reminder = plain.findIndex((message) => message.content === 'Stay in character.');
    expect(reminder).toBeGreaterThan(1);
    // depth 1 sits with the reminder (after it, by priority), depth 3 is two messages earlier, a huge depth goes right after the system message
    expect(await at(1)).toBe(reminder + 1);
    expect(await at(3)).toBe(reminder - 2);
    expect(await at(1000)).toBe(1);
  });

  it('keeps notes for the same depth in priority order, and puts depth 0 after the newest message', () => {
    const body = [
      { role: 'user' as const, content: 'one' },
      { role: 'assistant' as const, content: 'two' },
    ];
    const notes = [
      { text: 'a', depth: 1 },
      { text: 'b', depth: 1 },
      { text: 'z', depth: 0 },
    ];
    expect(insertNotes(body, notes).map((message) => message.content)).toEqual(['one', 'a', 'b', 'two', 'z']);
    expect(insertNotes([], notes).map((message) => message.content)).toEqual(['a', 'b', 'z']);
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
    const withNote = await assemblePrompt(host(), input({ instruction: 'laughs loudly' }));
    const last = withNote.messages.at(-1);
    expect(last?.role).toBe('system');
    expect(last?.content).toContain('laughs loudly');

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

  it('expands the other macros and chat variables in prompt text but not in the chat messages', async () => {
    const data = input();
    const lastUser = data.messages.findLast((message) => message.characterId === -1);
    if (!lastUser) throw new Error('fixture has no user message');
    lastUser.message = 'I roll {{roll:1d6}} and say {{char}}';
    data.character.roleInstruction = 'Mood: {{getvar::mood}}. Last: {{input}}. Pet: {{pet}}. {{setvar::seen::yes}}Seen: {{getvar::seen}}.';
    data.thread.variables = { mood: 'calm' };
    const prompt = await assemblePrompt(host(), data);
    const system = prompt.messages[0].content;
    expect(system).toContain('Mood: calm.');
    expect(system).toContain('Last: I roll {{roll:1d6}} and say {{char}}.');
    expect(system).toContain('Pet: {{pet}}.');
    expect(system).toContain('Seen: yes.');
    const chat = prompt.messages.slice(1).map((message) => message.content).find((text) => text.includes('I roll'));
    expect(chat).toBe('I roll {{roll:1d6}} and say Character 1');
    expect(data.thread.variables).toEqual({ mood: 'calm' });
  });

  describe('prompt layout', () => {
    const withLayout = async (layout: Record<string, unknown>, change?: (data: PromptInput) => void) => {
      const data = input();
      data.settings = { ...data.settings, promptLayout: layout as never };
      change?.(data);
      return assemblePrompt(host(), data);
    };

    it('gives today\'s prompt when the layout is empty', async () => {
      const plain = await assemblePrompt(host(), input());
      expect((await withLayout({})).messages).toEqual(plain.messages);
    });

    it('sends the same bytes by default, with the new parts listed but empty', async () => {
      for (const kind of ['ai', 'user', 'narrator', 'image'] as const) {
        const plain = await assemblePrompt(host(), input({ kind }));
        const set = await withLayout({ text: { 'core:main': '  ' }, order: [], off: [] }, (data) => { data.kind = kind; });
        expect(JSON.stringify(set.messages)).toBe(JSON.stringify(plain.messages));
      }
    });

    it('puts the main instruction first, the scenario after the persona and the post-history text after the chat', async () => {
      const text = { 'core:main': 'Main for {{char}}.', 'core:scenario': 'At sea.', 'core:post-history': 'Be brief.' };
      const prompt = await withLayout({ text });
      const system = prompt.messages[0].content;
      expect(system.startsWith('Main for Character 1.')).toBe(true);
      expect(system.indexOf('At sea.')).toBeGreaterThan(system.indexOf('The user is called Sam.'));
      const after = prompt.messages.findIndex((message) => message.content === 'Be brief.');
      expect(after).toBeGreaterThan(prompt.messages.findIndex((message) => message.content === 'Stay in character.') + 1);
      const saved = await withLayout({ text, order: ['core:user'] });
      expect(saved.messages[0].content.startsWith('Main for Character 1.')).toBe(true);
    });

    it('rewrites a built-in part around its own text', async () => {
      const wrapped = (await withLayout({ text: { 'core:user': '<me>{{original}}</me>' } })).messages[0].content;
      expect(wrapped).toContain('<me>The user is called Sam.</me>');
    });

    it('sends a custom part near the end with its role', async () => {
      const prompt = await withLayout({ custom: [{ id: 'a', text: 'Noted.', place: 'beforeLast', role: 'assistant' }] });
      expect(prompt.messages.find((message) => message.content === 'Noted.')?.role).toBe('assistant');
    });

    it('leaves the chat out when the history is turned off', async () => {
      const prompt = await withLayout({ off: ['chat:history'] });
      expect(prompt.historyIds).toEqual([]);
      expect(prompt.droppedMessages).toBe(0);
      expect(prompt.messages.map((message) => message.role)).not.toContain('user');
      const user = await withLayout({ off: ['chat:history'] }, (data) => { data.kind = 'user'; });
      expect(user.messages[1].content).not.toContain('Chat so far');
    });

    it('lists what was sent in order, with the chat between the system message and the notes', async () => {
      const prompt = await withLayout({ text: { 'core:main': 'Main.' }, order: ['core:user'] });
      const labels = prompt.parts.map((entry) => entry.label);
      expect(labels.slice(0, 2)).toEqual(['Main instruction', 'Your persona']);
      const history = labels.findIndex((label) => label.startsWith('Chat history'));
      expect(labels.indexOf('Character description')).toBeLessThan(history);
      expect(labels.indexOf('Character reminder (1 from the end)')).toBeGreaterThan(history);
    });

    it('leaves a part out when it is turned off and sends a custom part where it was put', async () => {
      const plain = (await assemblePrompt(host(), input())).messages[0].content;
      expect(plain).toContain('The user is called Sam.');
      const off = (await withLayout({ off: ['core:user'] })).messages[0].content;
      expect(off).not.toContain('The user is called');
      const added = await withLayout({ custom: [{ id: 'tone', text: 'Tone for {{char}}: dry.', place: 'system', depth: 4 }] });
      expect(added.messages[0].content.endsWith('Tone for Character 1: dry.')).toBe(true);
    });

    it('reorders the parts of the system message', async () => {
      const first = (await withLayout({ order: ['core:user'] })).messages[0].content;
      expect(first.startsWith('The user is called Sam.')).toBe(true);
    });

    it('uses the preset a chat picked instead of the layout in Settings, and ignores a preset that is gone', async () => {
      const preset = { off: ['core:user'] };
      const data = input();
      data.settings = { ...data.settings, promptLayout: {} as never, promptPresets: { Plain: preset as never } };
      data.thread.promptPreset = 'Plain';
      expect((await assemblePrompt(host(), data)).messages[0].content).not.toContain('The user is called');
      data.thread.promptPreset = 'Deleted';
      expect((await assemblePrompt(host(), data)).messages[0].content).toContain('The user is called Sam.');
    });
  });

  describe("author's note", () => {
    const withNote = async (note: Record<string, unknown>, change?: (data: PromptInput) => void) => {
      const data = input();
      data.thread.authorsNote = note;
      change?.(data);
      return assemblePrompt(host(), data);
    };
    const userMessages = (data: PromptInput) => data.messages.filter((message) => message.characterId === -1).length;

    it('goes among the messages at the chosen depth with macros expanded', async () => {
      const prompt = await withNote({ text: 'Keep {{char}} calm.', place: 'depth', depth: 2, every: 1 });
      const at = prompt.messages.findIndex((message) => message.content === 'Keep Character 1 calm.');
      expect(at).toBeGreaterThan(0);
      expect(prompt.messages[at].role).toBe('system');
      expect(prompt.messages.length - at).toBeGreaterThanOrEqual(2);
    });

    it('can join the system message instead', async () => {
      const prompt = await withNote({ text: 'Stay on topic.', place: 'system', depth: 4, every: 1 });
      expect(prompt.messages[0].content).toContain('Stay on topic.');
      expect(prompt.messages.slice(1).some((message) => message.content === 'Stay on topic.')).toBe(false);
    });

    it('is sent only with every Nth message of the user', async () => {
      const count = userMessages(input());
      const due = await withNote({ text: 'Due note.', place: 'system', every: count });
      expect(due.messages[0].content).toContain('Due note.');
      const notDue = await withNote({ text: 'Due note.', place: 'system', every: count + 1 });
      expect(notDue.messages[0].content).not.toContain('Due note.');
    });

    it('is left out when empty and when an image prompt is built', async () => {
      const plain = await assemblePrompt(host(), input());
      expect((await withNote({ text: '  ', place: 'system', every: 1 })).messages).toEqual(plain.messages);
      const image = await withNote({ text: 'Only text.', place: 'system', every: 1 }, (data) => { data.kind = 'image'; });
      expect(image.messages.map((message) => message.content).join('\n')).not.toContain('Only text.');
    });
  });
});
