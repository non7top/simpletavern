import { describe, expect, it } from 'vitest';
import { expandMacros, formatVariables, type MacroContext, parseVariables, readVariables } from './macros';

const base = (extra: Partial<MacroContext> = {}): MacroContext => ({ char: 'Ada', user: 'Sam', now: new Date(2026, 0, 5, 9, 7), random: () => 0, ...extra });

describe('expandMacros', () => {
  it('replaces the name, time, date and message macros, in any letter case', () => {
    expect(expandMacros('{{char}} meets {{USER}} at {{time}} on {{date}}.', base())).toBe('Ada meets Sam at 09:07 on 2026-01-05.');
    expect(expandMacros('[{{lastMessage}}] [{{input}}]', base({ lastMessage: 'Hi', input: 'Hello' }))).toBe('[Hi] [Hello]');
    expect(expandMacros('[{{lastMessage}}]', base())).toBe('[]');
  });

  it('keeps unknown macros, and macros with the wrong shape, as written', () => {
    const text = '{{pet}} {{char:x}} {{roll:abc}} {{random:}} {{setvar::a}} {{time:5}} {{ {{ }}';
    expect(expandMacros(text, base())).toBe(text);
  });

  it('picks from a list with the random source', () => {
    expect(expandMacros('{{random:red,green, blue}}', base({ random: () => 0 }))).toBe('red');
    expect(expandMacros('{{random:red,green, blue}}', base({ random: () => 0.99 }))).toBe('blue');
    expect(expandMacros('{{random::a, b::c}}', base({ random: () => 0.5 }))).toBe('c');
  });

  it('rolls dice with a bonus and refuses silly sizes', () => {
    expect(expandMacros('{{roll:1d20}}', base({ random: () => 0.999 }))).toBe('20');
    expect(expandMacros('{{roll:2d6+3}}', base({ random: () => 0 }))).toBe('5');
    expect(expandMacros('{{roll:d6 - 2}}', base({ random: () => 0.5 }))).toBe('2');
    expect(expandMacros('{{roll:20}}', base({ random: () => 0 }))).toBe('1');
    expect(expandMacros('{{roll:1000d6}}', base())).toBe('{{roll:1000d6}}');
    expect(expandMacros('{{roll:1d0}}', base())).toBe('{{roll:1d0}}');
  });

  it('reads and sets chat variables, in order, and expands macros inside the arguments first', () => {
    const variables: Record<string, string> = { mood: 'calm' };
    expect(expandMacros('{{getvar::mood}}/{{setvar::mood::angry}}{{getvar::mood}}/{{getvar::none}}', base({ variables }))).toBe('calm/angry/');
    expect(variables.mood).toBe('angry');
    expect(expandMacros('{{setvar::who::{{user}}}}{{getvar::who}}', base({ variables }))).toBe('Sam');
    expect(expandMacros('{{incvar::n}}{{incvar::n}}{{decvar::n}}', base({ variables }))).toBe('121');
    expect(variables.n).toBe('1');
  });

  it('does not run on text without macros and never expands what a variable or message holds', () => {
    expect(expandMacros('plain text', base())).toBe('plain text');
    const variables = { a: '{{getvar::a}} {{roll:1d6}}' };
    expect(expandMacros('{{getvar::a}}', base({ variables }))).toBe('{{getvar::a}} {{roll:1d6}}');
    expect(expandMacros('{{setvar::b::{{input}}}}{{getvar::b}}', base({ variables, input: 'a {x} {{char}}' }))).toBe('a {x} {{char}}');
  });

  it('leaves braces that never close, and unclosed macros, as written', () => {
    expect(expandMacros('{{char} and {{user}}', base())).toBe('{{char} and Sam');
    expect(expandMacros('{{user}}}} {{', base())).toBe('Sam}} {{');
  });
});

describe('chat variables text', () => {
  it('round-trips name=value lines and ignores bad lines', () => {
    expect(parseVariables('mood=calm\n =x\nnovalue\nbad{name}=1\nscore = 3 =4')).toEqual({ mood: 'calm', score: '3 =4' });
    expect(formatVariables({ a: '1', b: 'two\nlines' })).toBe('a=1\nb=two lines');
  });

  it('reads only string values from a thread', () => {
    expect(readVariables({ variables: { a: 'x', b: 2 } })).toEqual({ a: 'x' });
    expect(readVariables({ variables: ['no'] })).toEqual({});
    expect(readVariables({})).toEqual({});
  });
});
