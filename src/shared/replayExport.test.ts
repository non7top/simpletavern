import { describe, expect, it } from 'vitest';
import { buildReplay } from './replayExport';
import type { Character, Message, Thread } from './types';

const thread = { id: 1, characterId: 7, name: 'Chat one' } as Thread;
const character = { id: 7, name: 'Ann', roleInstruction: 'Be Ann.', temperature: 0.5 } as Character;
let nextId = 1;
const message = (characterId: number, text: string, extra: Partial<Message> = {}) => ({ id: nextId++, characterId, message: text, instruction: null, hiddenFrom: [], ...extra }) as Message;

describe('replay export', () => {
  it('keeps the character opening as the first message and turns the rest into steps', () => {
    const replay = buildReplay(
      thread,
      character,
      [
        message(7, 'Hi!'),
        message(-1, 'Hello', { instruction: 'wave' }),
        message(7, 'She waves back.'),
        message(-2, 'Rain falls.', { instruction: 'weather' }),
        message(7, 'Hm.', { instruction: 'sigh' }),
      ],
      'Sam',
    );
    expect(replay.name).toBe('Chat one');
    expect(replay.userName).toBe('Sam');
    expect(replay.firstMessage).toBe('Hi!');
    expect(replay.steps).toEqual(['/user wave', '/ai ', '/nar weather', '/ai sigh']);
    expect(replay.character).toMatchObject({ name: 'Ann', roleInstruction: 'Be Ann.', temperature: 0.5, generalWritingInstructions: '', maxParagraphCountPerMessage: 0 });
  });

  it('writes a plain message and its reply as one step', () => {
    const replay = buildReplay(thread, character, [message(7, 'Hi!'), message(-1, 'How are you?'), message(7, 'Fine.'), message(-1, 'Good.'), message(7, 'Written on request.', { instruction: 'be brief' })], 'Sam');
    expect(replay.steps).toEqual(['How are you?', 'Good.', '/ai be brief']);
  });

  it('turns a picture message into an /image step with its number of pictures', () => {
    const replay = buildReplay(thread, character, [message(-2, '<image>a (img0:0)</image>\n\n<image>b (img1:0)</image>', { hiddenFrom: ['ai'], instruction: 'the room' })], 'Sam');
    expect(replay.firstMessage).toBe('');
    expect(replay.steps).toEqual(['/image --num=2 the room']);
  });

  it('leaves out empty messages and messages of other characters', () => {
    const replay = buildReplay(thread, character, [message(7, ''), message(9, 'A guest speaks.'), message(-1, 'Hello', { instruction: 'wave' })], 'Sam');
    expect(replay.steps).toEqual(['/user wave']);
  });
});
