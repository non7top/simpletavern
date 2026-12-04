// What a reply was written with. Stored in the message's customData, which Perchance keeps through an export and import.
export const GENERATION_KEY = '__simpletavernGeneration';

export interface GenerationInfo {
  model: string;
  responseModel: string | null;
  temperature: number | null;
  maxTokens: number | null;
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
    `Temperature: ${info.temperature ?? 'server default'}, max tokens: ${info.maxTokens ?? 'server default'}`,
    `Finished: ${info.finishReason ?? 'unknown'}`,
  ];
}
