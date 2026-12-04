import { describe, expect, it } from 'vitest';
import { clampToViewport, placeholderRange } from './template';

describe('placeholderRange', () => {
  it('selects the placeholder in a template', () => {
    const template = '/ai @Chloe#1 <optional instruction>';
    const { start, end } = placeholderRange(template);
    expect(template.slice(start, end)).toBe('<optional instruction>');
  });

  it('also matches the writing variant, in any case', () => {
    const template = '/nar <Optional Writing Instruction>';
    const { start, end } = placeholderRange(template);
    expect(template.slice(start, end)).toBe('<Optional Writing Instruction>');
  });

  it('puts the caret at the end when there is no placeholder', () => {
    expect(placeholderRange('/image --num=3')).toEqual({ start: 14, end: 14 });
  });
});

describe('clampToViewport', () => {
  it('keeps a position that fits', () => {
    expect(clampToViewport(100, 50, 1000)).toBe(100);
  });

  it('pulls a menu back from the far edge', () => {
    expect(clampToViewport(990, 80, 1000)).toBe(916);
  });

  it('never goes before the near edge', () => {
    expect(clampToViewport(-5, 80, 1000)).toBe(4);
    expect(clampToViewport(10, 2000, 1000)).toBe(4);
  });
});
