import { describe, expect, it } from 'vitest';
import { newScript, type RegexScript, type ScriptTarget } from '../../shared/regexScripts';
import { applyScripts, rewriteMessages, runScript, withDisplayText } from './regexRun';

const script = (over: Partial<RegexScript>): RegexScript => ({ ...newScript('s'), pattern: 'x', places: ['output'], ...over });
const macros = { char: 'Ann', user: 'Sam' };
const output: ScriptTarget = { place: 'output', role: 'ai', depth: 0, chatCharacterId: 1 };

describe('runScript', () => {
  it('replaces with groups, the whole match and macros', () => {
    expect(runScript(script({ pattern: '(\\w+)@(\\w+)', replacement: '$2:$1' }), 'bob@home', macros)).toEqual({ ok: true, text: 'home:bob' });
    expect(runScript(script({ pattern: 'cat', replacement: '[$&]' }), 'a cat', macros)).toEqual({ ok: true, text: 'a [cat]' });
    expect(runScript(script({ pattern: 'you', flags: 'gi', replacement: '{{user}} (via {{char}})' }), 'You and you', macros)).toEqual({ ok: true, text: 'Sam (via Ann) and Sam (via Ann)' });
  });
  it('only replaces the first match without the g flag, and honours the i flag', () => {
    expect(runScript(script({ pattern: 'a', flags: '', replacement: '_' }), 'aaa', macros)).toEqual({ ok: true, text: '_aa' });
    expect(runScript(script({ pattern: 'a', flags: 'gi', replacement: '_' }), 'AaA', macros)).toEqual({ ok: true, text: '___' });
  });
  it('does not read a dollar sign in a name as a group', () => {
    expect(runScript(script({ pattern: 'who', replacement: '{{char}}' }), 'who', { char: 'A$1B', user: 'Sam' })).toEqual({ ok: true, text: 'A$1B' });
  });
  it('reports a bad pattern', () => {
    const result = runScript(script({ pattern: '(' }), 'text', macros);
    expect(result.ok).toBe(false);
  });
  it('stops a pattern that backtracks without end', () => {
    const started = Date.now();
    const result = runScript(script({ pattern: '(a+)+$', flags: '' }), `${'a'.repeat(60)}b`, macros, 50);
    expect(result).toEqual({ ok: false, error: 'took longer than 50 ms and was stopped' });
    expect(Date.now() - started).toBeLessThan(2000);
    expect(runScript(script({ pattern: 'a' }), 'a', macros).ok).toBe(true);
  });
});

describe('applyScripts', () => {
  it('runs the scripts that apply, in order, and skips the others', () => {
    const scripts = [script({ pattern: 'a', replacement: 'b' }), script({ id: 't', pattern: 'b', replacement: 'c' }), script({ id: 'off', enabled: false, pattern: 'c', replacement: 'z' }), script({ id: 'other', places: ['display'], pattern: 'c', replacement: 'y' })];
    expect(applyScripts(scripts, 'a', output, macros).text).toBe('c');
  });
  it('skips a script that fails and reports it, and carries on with the next', () => {
    const scripts = [script({ name: 'Broken', pattern: '(' }), script({ pattern: 'a', replacement: 'b' })];
    const applied = applyScripts(scripts, 'a', output, macros);
    expect(applied.text).toBe('b');
    expect(applied.stopped.map((entry) => entry.name)).toEqual(['Broken']);
  });
  it('limits by role and by the chat character', () => {
    const scripts = [script({ roles: ['user'], pattern: 'a', replacement: 'U' }), script({ id: 'c2', characterIds: [2], pattern: 'a', replacement: 'C' })];
    expect(applyScripts(scripts, 'a', output, macros).text).toBe('a');
    expect(applyScripts(scripts, 'a', { ...output, role: 'user' }, macros).text).toBe('U');
    expect(applyScripts(scripts, 'a', { ...output, chatCharacterId: 2 }, macros).text).toBe('C');
  });
});

describe('rewriteMessages', () => {
  const messages = [
    { id: 1, characterId: 1, message: 'old a' },
    { id: 2, characterId: -1, message: 'mid a' },
    { id: 3, characterId: 1, message: 'new a' },
  ];
  it('counts depth from the newest message and returns only the changed ones', () => {
    const scripts = [script({ places: ['display'], pattern: 'a', replacement: 'X', minDepth: 1, maxDepth: 1 })];
    expect([...rewriteMessages(scripts, 'display', messages, 1, macros)]).toEqual([[2, 'mid X']]);
  });
  it('lists the messages with a shown text only where the display scripts change it', () => {
    const scripts = [script({ places: ['display'], pattern: 'a', replacement: 'X' })];
    const listed = withDisplayText(scripts, messages, 1, macros);
    expect(listed.map((message) => message.shown)).toEqual(['old X', 'mid X', 'new X']);
    expect(listed.map((message) => message.message)).toEqual(['old a', 'mid a', 'new a']);
    expect(withDisplayText([], messages, 1, macros)).toBe(messages);
  });
  it('does nothing without scripts for the place', () => {
    expect(rewriteMessages([script({ places: ['prompt'], pattern: 'a' })], 'display', messages, 1, macros).size).toBe(0);
    expect(rewriteMessages(undefined, 'prompt', messages, 1, macros).size).toBe(0);
  });
  it('filters by role', () => {
    const scripts = [script({ places: ['prompt'], roles: ['user'], pattern: 'a', replacement: 'X' })];
    expect([...rewriteMessages(scripts, 'prompt', messages, 1, macros).keys()]).toEqual([2]);
  });
});
