import { describe, expect, it } from 'vitest';
import { isCommand, parseCommands } from './commands';

describe('commands', () => {
  it('recognises a command with text after its name, also after leading spaces', () => {
    expect(isCommand('/user waves hello')).toBe(true);
    expect(isCommand('  /nar a storm')).toBe(true);
    expect(parseCommands('/ai @Bob#2 laughs')).toEqual([{ name: 'ai', args: '@Bob#2 laughs' }]);
  });

  it('runs a bare name only for the commands that need no text', () => {
    expect(parseCommands('/continue')).toEqual([{ name: 'continue', args: '' }]);
    expect(isCommand('/help ')).toBe(true);
    expect(isCommand('/nar')).toBe(false);
    expect(isCommand('hello /user there')).toBe(false);
    expect(isCommand('/unknown')).toBe(false);
    expect(isCommand('')).toBe(false);
  });

  it('splits on a pipe only when a known command follows', () => {
    expect(parseCommands('/gen a | b |c | /setvar x|/echo {{pipe}}')).toEqual([
      { name: 'gen', args: 'a | b |c' },
      { name: 'setvar', args: 'x' },
      { name: 'echo', args: '{{pipe}}' },
    ]);
    expect(parseCommands('/user | ai | /echoes')).toEqual([{ name: 'user', args: '| ai | /echoes' }]);
    expect(parseCommands('/trigger | /echo done')).toEqual([
      { name: 'trigger', args: '' },
      { name: 'echo', args: 'done' },
    ]);
  });
});
