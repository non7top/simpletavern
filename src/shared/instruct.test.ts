import { describe, expect, it } from 'vitest';
import { cleanTemplate, formatInstructPrompt, INSTRUCT_PRESETS } from './instruct';

const chat = [
  { role: 'system' as const, content: 'Be brief.' },
  { role: 'user' as const, content: 'Hi' },
  { role: 'assistant' as const, content: 'Hello.' },
  { role: 'user' as const, content: 'Again' },
];

describe('formatInstructPrompt', () => {
  it('wraps each message and opens the reply', () => {
    expect(formatInstructPrompt(chat, INSTRUCT_PRESETS.ChatML)).toBe(
      '<|im_start|>system\nBe brief.<|im_end|>\n<|im_start|>user\nHi<|im_end|>\n<|im_start|>assistant\nHello.<|im_end|>\n<|im_start|>user\nAgain<|im_end|>\n<|im_start|>assistant\n',
    );
  });

  it('starts with the begin-of-text token when the template has one', () => {
    expect(formatInstructPrompt(chat.slice(1, 2), INSTRUCT_PRESETS['Llama 3'])).toBe(
      '<|begin_of_text|><|start_header_id|>user<|end_header_id|>\n\nHi<|eot_id|><|start_header_id|>assistant<|end_header_id|>\n\n',
    );
  });

  it('continues from a final assistant message instead of closing it', () => {
    const prompt = formatInstructPrompt([...chat, { role: 'assistant', content: '[[Mira]]:' }], INSTRUCT_PRESETS.Plain);
    expect(prompt.endsWith('User: Again\nAssistant: [[Mira]]:')).toBe(true);
  });
});

describe('cleanTemplate', () => {
  it('keeps text fields and falls back to the preset for the rest', () => {
    const template = cleanTemplate({ userPrefix: '<U>', userSuffix: 3, stop: ['<E>', '', 5] }, INSTRUCT_PRESETS.Plain);
    expect(template.userPrefix).toBe('<U>');
    expect(template.userSuffix).toBe(INSTRUCT_PRESETS.Plain.userSuffix);
    expect(template.stop).toEqual(['<E>']);
    expect(cleanTemplate(null)).toEqual(INSTRUCT_PRESETS.ChatML);
  });

  it('does not share the stop list with the preset', () => {
    cleanTemplate(undefined).stop.push('x');
    expect(INSTRUCT_PRESETS.ChatML.stop).toEqual(['<|im_end|>']);
  });
});
