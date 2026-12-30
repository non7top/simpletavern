import { partsSlots, promptSlots, reasoningSlots, setPartsSlots, setPromptSlots, setReasoningSlots } from '../../shared/generation';
import type { Message } from '../../shared/types';

// `variants` holds one null slot, the active variant, whose text is in `message`.
export function activeIndex(message: Message): number {
  const index = message.variants.indexOf(null);
  return index === -1 ? message.variants.length : index;
}

export function variantCount(message: Message): number {
  return Math.max(message.variants.length, 1);
}

// Keeps the current text as a variant and opens a fresh active slot for a new reply.
export function startNewVariant(message: Message): void {
  const index = activeIndex(message);
  const count = Math.max(message.variants.length, index + 1);
  const slots = reasoningSlots(message.customData, count, index);
  slots.push('');
  message.customData = setReasoningSlots(message.customData, slots);
  const prompts = promptSlots(message.customData, count, index);
  prompts.push('');
  message.customData = setPromptSlots(message.customData, prompts);
  const parts = partsSlots(message.customData, count, index);
  parts.push('');
  message.customData = setPartsSlots(message.customData, parts);
  if (index < message.variants.length) message.variants[index] = message.message;
  else message.variants.push(message.message);
  message.variants.push(null);
  message.message = '';
}

// Undo of startNewVariant when generation produced nothing.
export function discardActiveVariant(message: Message): void {
  const index = activeIndex(message);
  if (message.variants.length < 2 || index >= message.variants.length) return;
  const slots = reasoningSlots(message.customData, message.variants.length, index);
  slots.splice(index, 1);
  message.customData = setReasoningSlots(message.customData, slots);
  const prompts = promptSlots(message.customData, message.variants.length, index);
  prompts.splice(index, 1);
  message.customData = setPromptSlots(message.customData, prompts);
  const parts = partsSlots(message.customData, message.variants.length, index);
  parts.splice(index, 1);
  message.customData = setPartsSlots(message.customData, parts);
  message.variants.splice(index, 1);
  const previous = message.variants.length - 1;
  message.message = message.variants[previous] ?? '';
  message.variants[previous] = null;
}

export function switchVariant(message: Message, direction: -1 | 1): boolean {
  const index = activeIndex(message);
  const target = index + direction;
  if (message.variants.length < 2 || target < 0 || target >= message.variants.length) return false;
  const text = message.variants[target];
  if (typeof text !== 'string') return false;
  if (index < message.variants.length) message.variants[index] = message.message;
  message.message = text;
  message.variants[target] = null;
  return true;
}
