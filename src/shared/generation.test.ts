import { describe, expect, it } from 'vitest';
import { describeGeneration, formatRate, GENERATION_KEY, readGeneration, tokensPerSecond } from './generation';

describe('tokensPerSecond', () => {
  it('leaves out the wait for the first token', () => {
    expect(tokensPerSecond(101, 2000, 12000)).toBeCloseTo(10);
  });

  it('uses the whole time when the first token time is unknown', () => {
    expect(tokensPerSecond(50, null, 5000)).toBeCloseTo(10);
  });

  it('gives nothing for a reply too short to measure', () => {
    expect(tokensPerSecond(1, 100, 200)).toBeNull();
    expect(tokensPerSecond(20, 1000, 1010)).toBeNull();
  });
});

describe('formatRate', () => {
  it('shows one decimal below ten', () => {
    expect(formatRate(7.26)).toBe('7.3 tok/s');
    expect(formatRate(42.4)).toBe('42 tok/s');
    expect(formatRate(null)).toBe('');
  });
});

describe('readGeneration', () => {
  const info = {
    model: 'm',
    responseModel: null,
    temperature: 0.8,
    maxTokens: 500,
    promptTokens: 100,
    completionTokens: 20,
    tokensEstimated: false,
    firstTokenMs: 500,
    totalMs: 2500,
    tokensPerSecond: 9.5,
    finishReason: 'stop',
    at: 1,
  };

  it('reads what was stored and ignores other data', () => {
    expect(readGeneration({ [GENERATION_KEY]: info, __savedImages: {} })).toEqual(info);
    expect(readGeneration({ __savedImages: {} })).toBeNull();
    expect(readGeneration(null)).toBeNull();
    expect(readGeneration('text')).toBeNull();
  });

  it('describes the reply in plain lines', () => {
    const lines = describeGeneration(info);
    expect(lines[0]).toBe('Model: m');
    expect(lines.join('\n')).toContain('Tokens in the prompt: 100');
    expect(lines.join('\n')).not.toContain('Sampler');
  });

  it('lists the sampler fields that were sent', () => {
    expect(describeGeneration({ ...info, sampler: { top_p: 0.9, seed: 3 } })).toContain('Sampler: top_p 0.9, seed 3');
    expect(describeGeneration({ ...info, sampler: {} }).join('\n')).not.toContain('Sampler');
  });
});
