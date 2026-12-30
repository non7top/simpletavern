import { parseToolRecords, TOOL_CALLS_KEY, type ToolRecord } from './toolCalls';

// What a reply was written with. Stored in the message's customData, which Perchance keeps through an export and import.
export const GENERATION_KEY = '__simpletavernGeneration';

// The thinking of a reasoning model, one entry per version of the reply (parallel to the message's variants).
// An older build stored a single string, which belongs to the version that was active.
export const REASONING_KEY = '__simpletavernReasoning';

type Data = Record<string, unknown>;
const asData = (customData: unknown): Data => (customData && typeof customData === 'object' ? (customData as Data) : {});

// The prompt the model got when it wrote the user's or the narrator's message, without the chat itself (the messages
// used are listed separately). One entry per version of the reply, like the thinking.
export const PROMPT_KEY = '__simpletavernPrompt';

function slotsAt(customData: unknown, key: string, count: number, active: number): string[] {
  const value = asData(customData)[key];
  const slots = Array.from({ length: Math.max(count, 1) }, () => '');
  if (Array.isArray(value)) value.slice(0, slots.length).forEach((entry, index) => { slots[index] = typeof entry === 'string' ? entry : ''; });
  else if (typeof value === 'string') slots[Math.min(Math.max(active, 0), slots.length - 1)] = value;
  return slots;
}

function setSlotsAt(customData: unknown, key: string, slots: string[]): Data {
  const { [key]: _old, ...rest } = asData(customData);
  return slots.some(Boolean) ? { ...rest, [key]: slots } : rest;
}

function withSlot(customData: unknown, key: string, count: number, active: number, text: string): Data {
  const slots = slotsAt(customData, key, Math.max(count, active + 1), active);
  slots[active] = text;
  return setSlotsAt(customData, key, slots);
}

export const reasoningSlots = (customData: unknown, count: number, active: number): string[] => slotsAt(customData, REASONING_KEY, count, active);
export const setReasoningSlots = (customData: unknown, slots: string[]): Data => setSlotsAt(customData, REASONING_KEY, slots);
export const readReasoning = (customData: unknown, count: number, active: number): string => reasoningSlots(customData, count, active)[active] ?? '';
export const withReasoning = (customData: unknown, count: number, active: number, text: string): Data => withSlot(customData, REASONING_KEY, count, active, text);

export const promptSlots = (customData: unknown, count: number, active: number): string[] => slotsAt(customData, PROMPT_KEY, count, active);
export const setPromptSlots = (customData: unknown, slots: string[]): Data => setSlotsAt(customData, PROMPT_KEY, slots);
export const readPrompt = (customData: unknown, count: number, active: number): string => promptSlots(customData, count, active)[active] ?? '';
export const withPrompt = (customData: unknown, count: number, active: number, text: string): Data => withSlot(customData, PROMPT_KEY, count, active, text);

// The parts of the prompt a reply was written from, in the order they were sent. One entry per version of the reply.
export const PARTS_KEY = '__simpletavernParts';

export interface PromptPart {
  label: string;
  tokens: number;
}

export const partsSlots = (customData: unknown, count: number, active: number): string[] => slotsAt(customData, PARTS_KEY, count, active);
export const setPartsSlots = (customData: unknown, slots: string[]): Data => setSlotsAt(customData, PARTS_KEY, slots);
export const withParts = (customData: unknown, count: number, active: number, parts: PromptPart[]): Data => withSlot(customData, PARTS_KEY, count, active, parts.length ? JSON.stringify(parts) : '');

export function readParts(customData: unknown, count: number, active: number): PromptPart[] {
  try {
    const value: unknown = JSON.parse(partsSlots(customData, count, active)[active] || '[]');
    return Array.isArray(value) ? value.filter((part): part is PromptPart => typeof part?.label === 'string' && typeof part?.tokens === 'number') : [];
  } catch {
    return [];
  }
}

export const toolCallSlots = (customData: unknown, count: number, active: number): string[] => slotsAt(customData, TOOL_CALLS_KEY, count, active);
export const setToolCallSlots = (customData: unknown, slots: string[]): Data => setSlotsAt(customData, TOOL_CALLS_KEY, slots);
export const readToolCalls = (customData: unknown, count: number, active: number): ToolRecord[] => parseToolRecords(toolCallSlots(customData, count, active)[active] ?? '');
export const withToolCalls = (customData: unknown, count: number, active: number, records: ToolRecord[]): Data => withSlot(customData, TOOL_CALLS_KEY, count, active, records.length ? JSON.stringify(records) : '');

export interface GenerationInfo {
  model: string;
  responseModel: string | null;
  temperature: number | null;
  maxTokens: number | null;
  // Request body fields beyond temperature and max tokens (top_p, seed, ...); missing in replies written before samplers existed.
  sampler?: Record<string, number>;
  promptTokens: number | null;
  completionTokens: number;
  // True when the server sent no token count and the number is a character-based guess.
  tokensEstimated: boolean;
  firstTokenMs: number | null;
  totalMs: number;
  tokensPerSecond: number | null;
  finishReason: string | null;
  at: number;
}

export function readGeneration(customData: unknown): GenerationInfo | null {
  if (!customData || typeof customData !== 'object') return null;
  const info = (customData as Record<string, unknown>)[GENERATION_KEY];
  return info && typeof info === 'object' && typeof (info as GenerationInfo).completionTokens === 'number' ? (info as GenerationInfo) : null;
}

// Tokens per second of writing, leaving out the wait for the first token (prompt processing).
export function tokensPerSecond(completionTokens: number, firstTokenMs: number | null, totalMs: number): number | null {
  const writingMs = firstTokenMs === null ? totalMs : totalMs - firstTokenMs;
  if (completionTokens < 2 || writingMs < 50) return null;
  return ((firstTokenMs === null ? completionTokens : completionTokens - 1) * 1000) / writingMs;
}

export const formatRate = (rate: number | null) => (rate === null ? '' : `${rate.toFixed(rate < 10 ? 1 : 0)} tok/s`);

export function describeGeneration(info: GenerationInfo): string[] {
  const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
  return [
    `Model: ${info.model}${info.responseModel && info.responseModel !== info.model ? ` (server answered as ${info.responseModel})` : ''}`,
    `Speed: ${info.tokensPerSecond === null ? 'too short to measure' : formatRate(info.tokensPerSecond)}`,
    `Tokens written: ${info.completionTokens}${info.tokensEstimated ? ' (estimated)' : ''}`,
    `Tokens in the prompt: ${info.promptTokens ?? 'not reported'}`,
    `Time to first token: ${info.firstTokenMs === null ? 'n/a' : seconds(info.firstTokenMs)}, total ${seconds(info.totalMs)}`,
    `Temperature: ${info.temperature ?? 'server default'}, max tokens: ${info.maxTokens === null ? 'server default' : info.maxTokens === -1 ? 'no limit' : info.maxTokens}`,
    ...(info.sampler && Object.keys(info.sampler).length ? [`Sampler: ${Object.entries(info.sampler).map(([name, value]) => `${name} ${value}`).join(', ')}`] : []),
    `Finished: ${info.finishReason ?? 'unknown'}`,
  ];
}
