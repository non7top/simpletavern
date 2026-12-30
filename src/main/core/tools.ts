import type { ToolRecord } from '../../shared/toolCalls';
import type { ToolSpec } from '../addons/api';
import type { AddonHost } from '../addons/host';
import type { ToolCall } from './llm';

export const MAX_TOOL_ROUNDS = 5;
export const MAX_CALLS_PER_ROUND = 8;
export const MAX_RESULT_CHARS = 4000;
const MAX_ARGUMENT_CHARS = 10000;

export interface ToolConfirmRequest {
  chatName: string;
  tool: string;
  description: string;
  arguments: string;
}

export type ToolConfirmer = (request: ToolConfirmRequest, signal: AbortSignal) => Promise<boolean>;

interface RunInfo {
  threadId: number;
  characterId: number;
  chatName: string;
  signal: AbortSignal;
  confirm: ToolConfirmer | null;
}

const cap = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}\n[cut off at ${max} characters]` : text);

// Stop must not wait for a slow tool or an open dialog.
function untilAborted<T>(work: T | Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const stop = () => reject(new Error('Stopped'));
    if (signal.aborted) return stop();
    signal.addEventListener('abort', stop, { once: true });
    Promise.resolve(work)
      .then(resolve, reject)
      .finally(() => signal.removeEventListener('abort', stop));
  });
}

function parseArguments(text: string): Record<string, unknown> {
  if (text.length > MAX_ARGUMENT_CHARS) throw new Error('The arguments are too long');
  const value = JSON.parse(text.trim() || '{}') as unknown;
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('The arguments must be a JSON object');
  return value as Record<string, unknown>;
}

// Never throws: a problem is told to the model as the result of the call.
export async function runToolCall(host: AddonHost, tools: ToolSpec[], call: ToolCall, info: RunInfo): Promise<ToolRecord> {
  const record = (status: ToolRecord['status'], result: string): ToolRecord => ({ name: call.name.slice(0, 64), arguments: cap(call.arguments, MAX_RESULT_CHARS), result: cap(result, MAX_RESULT_CHARS), status });
  const tool = tools.find((entry) => entry.name === call.name);
  if (!tool) return record('error', `There is no tool called ${call.name.slice(0, 64)}`);
  try {
    let args: Record<string, unknown>;
    try {
      args = parseArguments(call.arguments);
    } catch (error) {
      return record('error', `Bad arguments: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (tool.sideEffect) {
      const request = { chatName: info.chatName, tool: tool.name, description: tool.description, arguments: cap(JSON.stringify(args, null, 2), 2000) };
      const allowed = info.confirm ? await untilAborted(info.confirm(request, info.signal), info.signal) : false;
      if (!allowed) return record('denied', info.confirm ? 'The user did not allow this.' : 'Not run: there is no way to ask the user for permission.');
    }
    if (info.signal.aborted) throw new Error('Stopped');
    const result = await untilAborted(host.runTool(tool.name, args, { threadId: info.threadId, characterId: info.characterId, signal: info.signal }), info.signal);
    return record('ok', result);
  } catch (error) {
    return record('error', error instanceof Error ? error.message : String(error));
  }
}
