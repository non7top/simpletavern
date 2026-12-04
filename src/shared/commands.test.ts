import { describe, expect, it } from 'vitest';
import { COMMAND_PATTERN, isCommand } from './commands';

describe('commands', () => {
  it('recognises a command with text after its name, also after leading spaces', () => {
    expect(isCommand('/user waves hello')).toBe(true);
    expect(isCommand('  /nar a storm')).toBe(true);
    expect(COMMAND_PATTERN.exec('/ai @Bob#2 laughs')?.[2]).toBe('@Bob#2 laughs');
  });

  it('treats a bare name, plain text and a path in the middle as ordinary messages', () => {
    expect(isCommand('/nar')).toBe(false);
    expect(isCommand('hello /user there')).toBe(false);
    expect(isCommand('')).toBe(false);
  });
});
