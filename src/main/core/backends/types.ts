import type { BackendType } from '../../../shared/backends';
import type { InstructTemplate } from '../../../shared/instruct';
import type { Sampler } from '../../../shared/sampler';
import type { ModelInfo } from '../../../shared/types';

export interface ToolCall {
  id: string;
  name: string;
  // JSON text as the model wrote it.
  arguments: string;
}

export interface ToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface ChatMsg {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  // The calls an assistant message made, and the call a tool message answers.
  toolCalls?: ToolCall[];
  toolCallId?: string;
  // Data URLs, sent as image parts after the text.
  images?: string[];
}

export interface LlmConfig {
  baseUrl: string;
  apiKey: string;
  // Missing means OpenAI compatible.
  backend?: BackendType;
  // 'text' writes the chat out with `instruct` and uses the text-completion endpoint.
  mode?: 'chat' | 'text';
  instruct?: InstructTemplate;
}

export interface ChatRequest {
  model: string;
  messages: ChatMsg[];
  temperature?: number;
  maxTokens?: number;
  sampler?: Sampler;
  stop?: string[];
  // 'none' asks a reasoning model to skip its thinking so the reply fits the token budget.
  reasoningEffort?: 'none';
  onReasoning?: (text: string) => void;
  // Called with each piece of the reply as it arrives; chatOnce still returns the whole text.
  onText?: (text: string) => void;
  signal?: AbortSignal;
  tools?: ToolDefinition[];
  // 'none' keeps the definitions but asks for a plain answer.
  toolChoice?: 'none';
}

// What the server said about a streamed reply besides its text.
export interface ChatMeta {
  model?: string;
  finishReason?: string | null;
  promptTokens?: number;
  completionTokens?: number;
  // Reasoning text the server streamed apart from the reply.
  reasoning?: string;
  // Calls of the last streamed reply.
  toolCalls?: ToolCall[];
}

export class LlmError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}

export type Fetch = typeof fetch;

export interface Backend {
  listModels(config: LlmConfig, fetchImpl: Fetch): Promise<ModelInfo[]>;
  chatStream(config: LlmConfig, request: ChatRequest, onDelta: (text: string) => void, fetchImpl: Fetch, meta: ChatMeta): Promise<string>;
}
