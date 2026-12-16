import { describe, expect, it } from 'vitest';
import { cleanScript, cleanScripts, exportScripts, newScript, parseScripts, scriptApplies } from './regexScripts';

describe('cleanScript', () => {
  it('fills defaults, keeps valid flags and drops the rest', () => {
    const script = cleanScript({ name: '  Fix  ', pattern: 'a', flags: 'gxiig', places: ['input', 'nope', 'prompt'], roles: ['ai'], minDepth: 2.7, maxDepth: 1, characterIds: [3, 3, -1, 'x'] }, 'id');
    expect(script).toEqual({ id: 'id', name: 'Fix', pattern: 'a', flags: 'gi', replacement: '', enabled: true, places: ['input', 'prompt'], roles: ['ai'], minDepth: 2, maxDepth: 2, characterIds: [3] });
  });
  it('rejects what is not an object, and defaults a script with no places to display', () => {
    expect(cleanScript('x', 'id')).toBeNull();
    expect(cleanScript({}, 'id')?.places).toEqual(['display']);
    expect(cleanScript({ pattern: 'a', flags: 5 }, 'id')?.flags).toBe('g');
    expect(cleanScript({ pattern: 'a', flags: 'x' }, 'id')?.flags).toBe('');
  });
});

describe('cleanScripts', () => {
  it('makes ids unique and drops junk', () => {
    const list = cleanScripts([{ id: 'a', pattern: 'x' }, { id: 'a', pattern: 'y' }, 5, null]);
    expect(list.map((script) => script.id)).toEqual(['a', 'a-2']);
    expect(cleanScripts('no')).toEqual([]);
  });
});

describe('scriptApplies', () => {
  const base = { ...newScript('s'), pattern: 'a', places: ['display' as const, 'input' as const], minDepth: 1, maxDepth: 2 };
  it('looks at depth only for display and prompt', () => {
    expect(scriptApplies(base, { place: 'display', role: 'ai', depth: 0, chatCharacterId: 1 })).toBe(false);
    expect(scriptApplies(base, { place: 'display', role: 'ai', depth: 2, chatCharacterId: 1 })).toBe(true);
    expect(scriptApplies(base, { place: 'display', role: 'ai', depth: 3, chatCharacterId: 1 })).toBe(false);
    expect(scriptApplies(base, { place: 'input', role: 'user', depth: 0, chatCharacterId: 1 })).toBe(true);
  });
  it('needs a pattern and to be on', () => {
    expect(scriptApplies({ ...base, pattern: '' }, { place: 'input', role: 'user', depth: 0, chatCharacterId: 1 })).toBe(false);
    expect(scriptApplies({ ...base, enabled: false }, { place: 'input', role: 'user', depth: 0, chatCharacterId: 1 })).toBe(false);
  });
});

describe('parseScripts', () => {
  it('round trips our own export', () => {
    const scripts = cleanScripts([{ id: 'a', name: 'One', pattern: '\\d+', flags: 'g', replacement: '#', places: ['output'], roles: ['ai'] }]);
    expect(parseScripts(exportScripts(scripts), 'imp').map((script) => ({ ...script, id: '' }))).toEqual(scripts.map((script) => ({ ...script, id: '' })));
  });
  it('reads a SillyTavern script', () => {
    const [script] = parseScripts(JSON.stringify({ scriptName: 'Quotes', findRegex: '/"(.+?)"/gi', replaceString: '<q>{{match}}</q>', placement: [2], disabled: false, markdownOnly: true, minDepth: null, maxDepth: 4 }), 'st');
    expect(script).toMatchObject({ name: 'Quotes', pattern: '"(.+?)"', flags: 'gi', replacement: '<q>$&</q>', places: ['display'], roles: ['ai', 'narrator'], minDepth: 0, maxDepth: 4, enabled: true });
  });
  it('maps SillyTavern placements to stored input and output', () => {
    const [both] = parseScripts(JSON.stringify([{ scriptName: 'S', findRegex: '/a/g', replaceString: '', placement: [1, 2], disabled: true }]), 'st');
    expect(both).toMatchObject({ places: ['input', 'output'], roles: ['user', 'ai', 'narrator'], enabled: false });
    const [prompt] = parseScripts(JSON.stringify({ scriptName: 'P', findRegex: 'b', placement: [1], promptOnly: true }), 'st');
    expect(prompt).toMatchObject({ places: ['prompt'], roles: ['user'], pattern: 'b' });
  });
  it('explains what is wrong', () => {
    expect(() => parseScripts('nope', 'x')).toThrow(/not JSON/);
    expect(() => parseScripts('[]', 'x')).toThrow(/No scripts/);
    expect(() => parseScripts('5', 'x')).toThrow(/No scripts/);
  });
});
