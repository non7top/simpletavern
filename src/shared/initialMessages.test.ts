import { describe, expect, it } from 'vitest';
import { formatInitialMessages, parseInitialMessages } from './initialMessages';

describe('initial messages text', () => {
  it('reads tagged messages, keeping multi-line text', () => {
    const text = '[AI]: Hello there.\nSecond line.\n\n[USER]: Hi.\n\n[SYSTEM]: A door creaks.';
    expect(parseInitialMessages(text)).toEqual([
      { author: 'ai', content: 'Hello there.\nSecond line.' },
      { author: 'user', content: 'Hi.' },
      { author: 'system', content: 'A door creaks.' },
    ]);
  });

  it('treats text before the first tag as the AI message and ignores empty ones', () => {
    expect(parseInitialMessages('Plain start\n[USER]:\n[ai]: Reply')).toEqual([
      { author: 'ai', content: 'Plain start' },
      { author: 'ai', content: 'Reply' },
    ]);
    expect(parseInitialMessages('  \n')).toEqual([]);
  });

  it('round-trips through format', () => {
    const messages = [
      { author: 'ai', content: 'One\ntwo' },
      { author: 'user', content: 'Three' },
    ];
    expect(parseInitialMessages(formatInitialMessages(messages))).toEqual(messages);
  });
});
