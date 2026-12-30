// What tools ran while a reply was written, one JSON list per version of the reply (parallel to the message's variants).
export const TOOL_CALLS_KEY = '__simpletavernToolCalls';

export interface ToolRecord {
  name: string;
  arguments: string;
  result: string;
  status: 'ok' | 'error' | 'denied';
}

export function parseToolRecords(text: string): ToolRecord[] {
  if (!text) return [];
  try {
    const value = JSON.parse(text) as unknown;
    if (!Array.isArray(value)) return [];
    return value.filter((item): item is ToolRecord => !!item && typeof item.name === 'string' && typeof item.arguments === 'string' && typeof item.result === 'string');
  } catch {
    return [];
  }
}
