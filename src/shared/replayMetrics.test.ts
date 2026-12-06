import { describe, expect, it } from 'vitest';
import { analyze } from './replayMetrics';

const context = { instruction: 'wave hello', own: 'Sam', other: 'Ann' };

describe('replay metrics', () => {
  it('tells the person of the narration and ignores quoted speech', () => {
    expect(analyze('*I wave and smile.* "Hi, I am Sam."', context).person).toBe('first');
    expect(analyze('*He waves and smiles.* "Hi, I am Sam."', context).person).toBe('third');
    expect(analyze('*Sam waves.* "I think I am here."', context).person).toBe('third');
    expect(analyze('*I wave while he watches.*', context).person).toBe('first');
    expect(analyze('*I wave.* "Hi." *He smiles.*', context).person).toBe('mixed');
    expect(analyze('"Hello."', context).person).toBe('none');
  });

  it('flags a reply that is barely longer than the instruction', () => {
    expect(analyze('wave hello now', context).restates).toBe(true);
    expect(analyze('*I wave hello, a slow arc of my arm, and smile at her.*', context).restates).toBe(false);
  });

  it('flags a leaked speaker label and a line written for the other speaker', () => {
    expect(analyze('[[Sam]]: *I wave.*', context).labelLeak).toBe(true);
    expect(analyze('Sam: *I wave.*', context).labelLeak).toBe(true);
    expect(analyze('*I wave.*', context).labelLeak).toBe(false);
    expect(analyze('*I wave.*\n\n[[Ann]]: *She nods.*', context).writesOther).toBe(true);
    expect(analyze('*I wave.* "Ann: hello"', context).writesOther).toBe(false);
  });
});
