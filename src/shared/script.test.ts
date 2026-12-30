import { describe, expect, it } from 'vitest';
import { CORE_COMMANDS, MAX_ITERATIONS, parseCommands } from './commands';
import { expandMacros } from './macros';
import { compileScript, holds, MAX_TEXT, runScript, type ScriptHost } from './script';

const compile = (text: string) => compileScript(parseCommands(text) ?? [], CORE_COMMANDS);

// Runs /echo, /setvar and /gen (which returns its args) the way the chat does, and records each command.
async function run(text: string, options: { variables?: Record<string, string>; stopAfter?: number } = {}) {
  const variables = options.variables ?? {};
  const ran: string[] = [];
  const context = (pipe: string) => ({ char: 'C', user: 'U', variables, pipe });
  const host: ScriptHost = {
    run: async ({ name, args }, pipe) => {
      if (name === 'setvar') {
        const [key, ...rest] = args.split(' ');
        variables[key] = expandMacros(rest.join(' ') || pipe, context(pipe));
        ran.push(`setvar ${key}`);
        return variables[key];
      }
      const result = expandMacros(args || pipe, context(pipe));
      ran.push(`${name} ${result}`);
      return result;
    },
    expand: (value, pipe) => expandMacros(value, context(pipe)),
    stopped: async () => options.stopAfter !== undefined && ran.length >= options.stopAfter,
  };
  const pipe = await runScript(compile(text), host);
  return { ran, pipe, variables };
}

describe('splitting lines with blocks', () => {
  it('keeps the pipes of a block with its command', () => {
    expect(parseCommands('/if a {: /echo 1 | /echo 2 :} else {: /echo 3 :} | /echo 4')).toEqual([
      { name: 'if', args: 'a {: /echo 1 | /echo 2 :} else {: /echo 3 :}' },
      { name: 'echo', args: '4' },
    ]);
    expect(parseCommands('/times 2 {: /times 2 {: /echo a :} | /echo b :}|/echo c')?.map((command) => command.name)).toEqual(['times', 'echo']);
  });

  it('does not read a block end inside a macro', () => {
    expect(parseCommands('/times 1 {: /echo {{setvar::a::}} | /echo b :} | /echo c')?.map((command) => command.name)).toEqual(['times', 'echo']);
  });

  it('treats block marks in other commands as text, as before', () => {
    expect(parseCommands('/echo {: a | /echo b :}')).toEqual([
      { name: 'echo', args: '{: a' },
      { name: 'echo', args: 'b :}' },
    ]);
    expect(parseCommands('/ifx {: | /echo b')?.map((command) => command.name)).toEqual(['ifx', 'echo']);
  });

  it('leaves messages that only look like scripts alone', () => {
    for (const text of ['/if', '/times', '/while', 'say /if x {: :}', '{: /echo a :}']) expect(parseCommands(text)).toBeNull();
  });
});

describe('compiling', () => {
  it('rejects bad syntax and unknown commands anywhere in the line', () => {
    const bad: [string, RegExp][] = [
      ['/if a', /needs a \{: block/],
      ['/if a {: /echo x', /not closed/],
      ['/if {: /echo x :}', /needs a value/],
      ['/if a b {: :}', /needs a value/],
      ['/if a "==" b {: :}', /needs a value/],
      ['/if a == {: :}', /needs a value/],
      ['/if a == b c {: :}', /needs a value/],
      ['/if "a {: :}', /quote/],
      ['/if a {: hello :}', /commands only/],
      ['/if a {: /nope x :}', /Unknown command \/nope/],
      ['/echo a | /if 0 {: /if 1 {: /nope :} :}', /Unknown command \/nope/],
      ['/if a {: :} /echo x', /Unexpected text/],
      ['/while a {: :} else {: :}', /Unexpected text/],
      ['/times {: :}', /one number/],
      ['/times 1 2 {: :}', /one number/],
      [`${'/if 1 {: '.repeat(11)}${':} '.repeat(11)}`, /deep/],
    ];
    for (const [text, error] of bad) expect(() => compile(text), text).toThrow(error);
  });
});

describe('conditions', () => {
  const check = (left: string, op?: '==' | '!=' | '<' | '<=' | '>' | '>=' | 'contains', right?: string, not = false) => holds({ not, left, op, right }, (text) => text);

  it('compares numbers as numbers and other values as text', () => {
    expect(check('2', '<', '10')).toBe(true);
    expect(check('2', '>=', '10')).toBe(false);
    expect(check('2', '<=', '2.0')).toBe(true);
    expect(check('3', '>', '2')).toBe(true);
    expect(check('1.0', '==', '1')).toBe(true);
    expect(check('a', '!=', 'A')).toBe(true);
    expect(check('', '==', '0')).toBe(false);
    expect(check('a storm', 'contains', 'storm')).toBe(true);
    expect(() => check('', '<', '3')).toThrow(/two numbers/);
    expect(() => check('a', '>', 'b')).toThrow(/two numbers/);
  });

  it('takes a lone value as true unless it is empty, 0 or false, and negates with not', () => {
    for (const value of ['', ' ', '0', 'false', 'FALSE']) expect(check(value)).toBe(false);
    expect(check('no')).toBe(true);
    expect(check('', undefined, undefined, true)).toBe(true);
  });
});

describe('running', () => {
  it('picks a branch and passes the pipe in and out of it', async () => {
    expect((await run('/gen yes | /if {{pipe}} == yes {: /echo got {{pipe}} :} else {: /echo other :} | /echo then {{pipe}}')).ran).toEqual(['gen yes', 'echo got yes', 'echo then got yes']);
    expect((await run('/gen no | /if {{pipe}} == yes {: /echo a :} | /echo {{pipe}}')).ran).toEqual(['gen no', 'echo no']);
    expect((await run('/gen no | /if not {{pipe}} == yes {: /echo b :}')).pipe).toBe('b');
  });

  it('never reads the text of a macro as syntax', async () => {
    const variables = { v: 'x == x {: /nope :}' };
    expect((await run('/if {{getvar::v}} == "" {: /echo a :} else {: /echo b :}', { variables })).ran).toEqual(['echo b']);
  });

  it('loops with while and times', async () => {
    expect((await run('/setvar n 0 | /while {{getvar::n}} < 3 {: /echo {{incvar::n}} :}')).ran).toEqual(['setvar n', 'echo 1', 'echo 2', 'echo 3']);
    expect((await run('/times 2 {: /echo a | /echo b :}')).ran).toEqual(['echo a', 'echo b', 'echo a', 'echo b']);
    expect((await run('/setvar n 2 | /times {{getvar::n}} {: /echo x :}')).ran).toHaveLength(3);
    expect((await run('/times 0 {: /echo x :}')).ran).toEqual([]);
  });

  it('allows exactly the cap and ends an endless loop with an error', async () => {
    expect((await run(`/times ${MAX_ITERATIONS} {: /echo x :}`)).ran).toHaveLength(MAX_ITERATIONS);
    await expect(run(`/times ${MAX_ITERATIONS + 1} {: /echo x :}`)).rejects.toThrow(/up to 100/);
    await expect(run('/times -1 {: :}')).rejects.toThrow(/whole number/);
    await expect(run('/while 1 {: /echo x :}')).rejects.toThrow(/100 loop rounds/);
    await expect(run('/while 1 {: :}')).rejects.toThrow(/100 loop rounds/);
  });

  it('shares the cap between nested and following loops', async () => {
    await expect(run('/times 20 {: /times 20 {: /echo x :} :}')).rejects.toThrow(/loop rounds/);
    await expect(run('/times 60 {: :} | /times 60 {: :}')).rejects.toThrow(/loop rounds/);
  });

  it('runs nothing more once stopped, inside loops and after them', async () => {
    expect((await run('/while 1 {: /echo a | /echo b :} | /echo after', { stopAfter: 3 })).ran).toEqual(['echo a', 'echo b', 'echo a']);
    expect((await run('/times 5 {: :} | /echo after', { stopAfter: 0 })).ran).toEqual([]);
  });

  it('ends a line whose text grows without bound', async () => {
    await expect(run(`/setvar v ${'x'.repeat(100)} | /while 1 {: /setvar v {{getvar::v}}{{getvar::v}} | /echo {{getvar::v}} :}`)).rejects.toThrow(new RegExp(String(MAX_TEXT)));
  });
});
