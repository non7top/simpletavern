import { describe, expect, it } from 'vitest';
import { cleanSampler, describeSampler, formatBias, mergeSamplers, parseBanned, parseBias, samplerBody, samplerInfo } from './sampler';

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
    expect(samplerBody({ typicalP: 0.9, mirostat: 1, mirostatTau: 5, mirostatEta: 0.1 })).toEqual({ typical_p: 0.9, mirostat: 1, mirostat_mode: 1, mirostat_tau: 5, mirostat_eta: 0.1 });
    expect(samplerInfo({ mirostat: 2 })).toEqual({ mirostat: 2 });
  });

  it('keeps token and word biases with a bias in range, and sends them as logit_bias', () => {
    const cleaned = cleanSampler({ logitBias: { '15043': -100, '7': 5.5, ' word': 3, ' ': 1, '9': 101, '10': 'x' } });
    expect(cleaned.logitBias).toEqual({ '15043': -100, '7': 5.5, ' word': 3 });
    expect(samplerBody(cleaned)).toEqual({ logit_bias: { '15043': -100, '7': 5.5, ' word': 3 } });
    expect(cleanSampler({ logitBias: {} })).toEqual({});
    expect(cleanSampler({ logitBias: [1, 2] })).toEqual({});
  });

  it('turns lines into biases and back, skipping lines that do not fit', () => {
    const parsed = parseBias('15043=-100\r\n  7 = 2.5 \n hello = 3\na=b=1\n9=\n10=500\n=2\nnonsense');
    expect(parsed).toEqual({ '15043': -100, '7': 2.5, ' hello': 3, 'a=b': 1 });
    expect(formatBias(parsed)).toBe('7=2.5\n15043=-100\n hello=3\na=b=1');
    expect(parseBias(formatBias(parsed))).toEqual(parsed);
  });

  it('lets a character override the bias as a whole field and counts it in what is kept with a reply', () => {
    expect(mergeSamplers({ logitBias: { '1': 1 } }, { logitBias: { '2': 2 } }).logitBias).toEqual({ '2': 2 });
    expect(samplerInfo({ topP: 0.5, logitBias: { '1': 1, '2': 2 } })).toEqual({ top_p: 0.5, logit_bias_entries: 2 });
    expect(describeSampler({ logitBias: { '1': 1 } })).toBe('logit_bias_entries 1');
  });
});

describe('CFG, negative prompt and banned strings', () => {
  it('keeps them only when set and sends them under the names servers read', () => {
    const sampler = { cfgScale: 1.5, negativePrompt: 'dull\ntext', bannedStrings: [' suddenly', 'a shiver'] };
    expect(cleanSampler(sampler)).toEqual(sampler);
    expect(samplerBody(sampler)).toEqual({ guidance_scale: 1.5, negative_prompt: 'dull\ntext', banned_strings: [' suddenly', 'a shiver'] });
    expect(cleanSampler({ cfgScale: 11, negativePrompt: '  \n', bannedStrings: ['', ' ', 3] })).toEqual({});
    expect(cleanSampler({ negativePrompt: 4, bannedStrings: 'word' })).toEqual({});
  });

  it('reads one banned string per line and keeps its spaces', () => {
    expect(parseBanned(' suddenly\r\n\n  \nthe end \n')).toEqual([' suddenly', 'the end ']);
  });

  it('lets a character override them and keeps only their size with a reply', () => {
    expect(mergeSamplers({ negativePrompt: 'a', bannedStrings: ['x'] }, { bannedStrings: ['y', 'z'] })).toEqual({ negativePrompt: 'a', bannedStrings: ['y', 'z'] });
    expect(samplerInfo({ cfgScale: 2, negativePrompt: 'abc', bannedStrings: ['x', 'y'] })).toEqual({ guidance_scale: 2, negative_prompt_chars: 3, banned_strings_count: 2 });
  });
});

describe('describeSampler', () => {
  it('lists what is sent, or says the server decides', () => {
    expect(describeSampler({ topP: 0.9, seed: 3 })).toBe('top_p 0.9, seed 3');
    expect(describeSampler({})).toBe('none (server defaults)');
  });
});
