import { describe, expect, it } from 'vitest';
import { cleanSampler, describeSampler, mergeSamplers, samplerBody } from './sampler';

describe('cleanSampler', () => {
  it('keeps numbers in range and drops everything else', () => {
    expect(cleanSampler({ topP: 0.9, topK: 40.4, minP: 2, seed: -1, repetitionPenalty: 'high', extra: 1, presencePenalty: Number.NaN, frequencyPenalty: -0.5 })).toEqual({
      topP: 0.9,
      topK: 40,
      frequencyPenalty: -0.5,
    });
  });

  it('accepts the edges and survives junk input', () => {
    expect(cleanSampler({ topP: 0, topK: 0, minP: 1, seed: 2147483647 })).toEqual({ topP: 0, topK: 0, minP: 1, seed: 2147483647 });
    expect(cleanSampler(null)).toEqual({});
    expect(cleanSampler('x')).toEqual({});
  });
});

describe('mergeSamplers', () => {
  it('lets the override win field by field', () => {
    expect(mergeSamplers({ topP: 0.9, topK: 40 }, { topK: 20, minP: 0.05 })).toEqual({ topP: 0.9, topK: 20, minP: 0.05 });
    expect(mergeSamplers({ topP: 0.9 }, undefined)).toEqual({ topP: 0.9 });
    expect(mergeSamplers(undefined, undefined)).toEqual({});
  });
});

describe('samplerBody', () => {
  it('names each field as the request body does and sends only what is set', () => {
    expect(samplerBody({ topP: 0.9, topK: 40, minP: 0.05, repetitionPenalty: 1.1, frequencyPenalty: 0.2, presencePenalty: 0.1, seed: 7 })).toEqual({
      top_p: 0.9,
      top_k: 40,
      min_p: 0.05,
      repeat_penalty: 1.1,
      frequency_penalty: 0.2,
      presence_penalty: 0.1,
      seed: 7,
    });
    expect(samplerBody({})).toEqual({});
    expect(samplerBody(undefined)).toEqual({});
  });
});

describe('describeSampler', () => {
  it('lists what is sent, or says the server decides', () => {
    expect(describeSampler({ topP: 0.9, seed: 3 })).toBe('top_p 0.9, seed 3');
    expect(describeSampler({})).toBe('none (server defaults)');
  });
});
