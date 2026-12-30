import { partsSlots, promptSlots, reasoningSlots, setPartsSlots, setPromptSlots, setReasoningSlots, setToolCallSlots, toolCallSlots } from '../../shared/generation';
import type { Message } from '../../shared/types';

// `variants` holds one null slot, the active variant, whose text is in `message`.
export function activeIndex(message: Message): number {
  const index = message.variants.indexOf(null);
  return index === -1 ? message.variants.length : index;
}

export function variantCount(message: Message): number {
  return Math.max(message.variants.length, 1);
}

// Per-version data that lives in customData, parallel to the variants.
const SLOTS = [
  [reasoningSlots, setReasoningSlots],
  [promptSlots, setPromptSlots],
  [partsSlots, setPartsSlots],
  [toolCallSlots, setToolCallSlots],
] as const;

// Keeps the current text as a variant and opens a fresh active slot for a new reply.
export function startNewVariant(message: Message): void {
  const index = activeIndex(message);
  const count = Math.max(message.variants.length, index + 1);
  for (const [read, write] of SLOTS) {
    const slots = read(message.customData, count, index);
    slots.push('');
    message.customData = write(message.customData, slots);
  }
  if (index < message.variants.length) message.variants[index] = message.message;
  else message.variants.push(message.message);
  message.variants.push(null);
  message.message = '';
}

// Undo of startNewVariant when generation produced nothing.
export function discardActiveVariant(message: Message): void {
  const index = activeIndex(message);
  if (message.variants.length < 2 || index >= message.variants.length) return;
  for (const [read, write] of SLOTS) {
    const slots = read(message.customData, message.variants.length, index);
    slots.splice(index, 1);
    message.customData = write(message.customData, slots);
  }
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
