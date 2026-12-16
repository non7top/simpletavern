import { describe, expect, it } from 'vitest';
import { cleanSampler, describeSampler, formatBias, mergeSamplers, parseBias, samplerBody, samplerInfo } from './sampler';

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

describe('more sampler fields', () => {
  it('keeps typical P and the Mirostat fields in range', () => {
    expect(cleanSampler({ typicalP: 0.9, mirostat: 2.2, mirostatTau: 5, mirostatEta: 0.1 })).toEqual({ typicalP: 0.9, mirostat: 2, mirostatTau: 5, mirostatEta: 0.1 });
    expect(cleanSampler({ mirostat: 3, mirostatTau: 21, typicalP: 1.5 })).toEqual({});
    expect(samplerBody({ typicalP: 0.9, mirostat: 1, mirostatTau: 5, mirostatEta: 0.1 })).toEqual({ typical_p: 0.9, mirostat: 1, mirostat_tau: 5, mirostat_eta: 0.1 });
  });

  it('keeps token biases with numeric ids and a bias in range, and sends them as logit_bias', () => {
    const cleaned = cleanSampler({ logitBias: { '15043': -100, '7': 5.5, word: 3, '9': 101, '10': 'x' } });
    expect(cleaned.logitBias).toEqual({ '15043': -100, '7': 5.5 });
    expect(samplerBody(cleaned)).toEqual({ logit_bias: { '15043': -100, '7': 5.5 } });
    expect(cleanSampler({ logitBias: {} })).toEqual({});
    expect(cleanSampler({ logitBias: [1, 2] })).toEqual({});
  });

  it('turns lines into biases and back, skipping lines that do not fit', () => {
    const parsed = parseBias('15043=-100\n  7 = 2.5 \nhello=3\n9=\n10=500\nnonsense');
    expect(parsed).toEqual({ '15043': -100, '7': 2.5 });
    expect(formatBias(parsed)).toBe('7=2.5\n15043=-100');
  });

  it('lets a character override the bias as a whole field and counts it in what is kept with a reply', () => {
    expect(mergeSamplers({ logitBias: { '1': 1 } }, { logitBias: { '2': 2 } }).logitBias).toEqual({ '2': 2 });
    expect(samplerInfo({ topP: 0.5, logitBias: { '1': 1, '2': 2 } })).toEqual({ top_p: 0.5, logit_bias_tokens: 2 });
    expect(describeSampler({ logitBias: { '1': 1 } })).toBe('logit_bias_tokens 1');
  });
});

describe('describeSampler', () => {
  it('lists what is sent, or says the server decides', () => {
    expect(describeSampler({ topP: 0.9, seed: 3 })).toBe('top_p 0.9, seed 3');
    expect(describeSampler({})).toBe('none (server defaults)');
  });
});
