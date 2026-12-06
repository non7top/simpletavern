import { describe, expect, it } from 'vitest';
import { imageInstructionFor, NATURAL_INSTRUCTION, recommendedImageStyle, TAGS_INSTRUCTION } from './imageStyles';

describe('recommendedImageStyle', () => {
  it('uses tags for SDXL and SD 1.x and sentences for the newer models', () => {
    for (const architecture of ['stable-diffusion-xl-v1-base', 'stable-diffusion-xl-v0_9-base', 'stable-diffusion-xl-v1-refiner', 'stable-diffusion-v1', 'stable-diffusion-v1-inpainting']) {
      expect(recommendedImageStyle(architecture)).toBe('tags');
    }
    for (const architecture of ['Flux.1-dev', 'Flux.1-schnell', 'qwen-image', 'stable-diffusion-v3.5-large', 'stable-diffusion-v3-medium', '']) {
      expect(recommendedImageStyle(architecture)).toBe('natural');
    }
  });
});

describe('imageInstructionFor', () => {
  it('follows the recommendation on auto and the choice otherwise', () => {
    expect(imageInstructionFor('auto', '', 'tags')).toBe(TAGS_INSTRUCTION);
    expect(imageInstructionFor('auto', '', 'natural')).toBe(NATURAL_INSTRUCTION);
    expect(imageInstructionFor('natural', '', 'tags')).toBe(NATURAL_INSTRUCTION);
    expect(imageInstructionFor('tags', '', 'natural')).toBe(TAGS_INSTRUCTION);
  });

  it('uses the custom text, or the natural one when it is empty', () => {
    expect(imageInstructionFor('custom', '  Draw it in one line.  ', 'tags')).toBe('Draw it in one line.');
    expect(imageInstructionFor('custom', '   ', 'tags')).toBe(NATURAL_INSTRUCTION);
  });
});
