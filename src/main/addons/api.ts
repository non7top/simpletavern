import type { CommandInfo } from '../../shared/commands';
import type { AddonInfo, Character, Message, ModelInfo, Settings, Thread } from '../../shared/types';
import type { ChatMsg, LlmConfig } from '../core/llm';
import type { Store } from '../core/store';

export interface AddonManifest {
  id: string;
  name: string;
  description: string;
  version: string;
  apiVersion: 1;
  requires?: string[];
  defaultEnabled: boolean;
  // false for addons the app cannot work without.
  canDisable?: boolean;
}

export interface HistoryMessage {
  id: number;
  order: number;
  role: 'user' | 'assistant' | 'system';
  // Attached pictures to send with this message, as data URLs.
  images?: string[];
  content: string;
  characterId: number;
  name: string;
  tokens: number;
}

export interface PromptSection {
  id: string;
  text: string;
  // 'system' joins the system message; 'beforeLast' is a system note placed before the newest message;
  // 'atDepth' is a system note placed `depth` messages from the end of the history (0 after the newest message, 1 as 'beforeLast').
  position: 'system' | 'beforeLast' | 'atDepth';
  depth?: number;
  // Lower comes first.
  priority: number;
}

export interface PromptContext {
  character: Character;
  thread: Thread;
  userName: string;
  // Messages before the one being generated, oldest first, hidden ones included.
  messages: Message[];
  settings: Settings;
  contextTokens: number;
  responseTokens: number;
}

export interface GenerationEvent {
  threadId: number;
  messageId: number;
  contextTokens: number;
  responseTokens: number;
}

// Thrown by `beforeGenerate` when writing the reply would be wrong; the reply is dropped and the message shows. Other errors are only logged.
export class StopReply extends Error {}

export interface AddonHooks {
  promptSections?(context: PromptContext): PromptSection[] | Promise<PromptSection[]>;
  // Runs before the context fit, in addon order; drop or rewrite messages here.
  transformHistory?(context: PromptContext, history: HistoryMessage[]): HistoryMessage[] | Promise<HistoryMessage[]>;
  // The first enabled addon that provides this decides which messages fit the budget.
  contextFit?(context: PromptContext, history: HistoryMessage[], budgetTokens: number): HistoryMessage[] | Promise<HistoryMessage[]>;
  // Runs once before a reply is written, not when the context is only counted. The place for slow or outside work.
  beforeGenerate?(event: Pick<GenerationEvent, 'threadId' | 'messageId'>): void | Promise<void>;
  afterGenerate?(event: GenerationEvent): void | Promise<void>;
  // Text to show in place of a stored message, or null to show it as it is. Called for every listed message, so it must be quick.
  displayText?(message: Message): string | null;
}

export interface JobSpec {
  // A job with a key that is already queued or running is not added again.
  key: string;
  label: string;
  run: () => Promise<void>;
}

export interface ChatOptions {
  temperature?: number;
  maxTokens?: number;
  // The reply and the model's thinking so far, called as they stream in.
  onProgress?: (progress: { reasoning: string; text: string }) => void;
}

export interface AddonCommand extends CommandInfo {
  // `args` is the text after the name, or the piped result when there is none. What it returns is piped on.
  run: (args: string, info: { threadId: number; pipe: string }) => string | void | Promise<string | void>;
}

export interface ToolSpec {
  // Letters, digits, _ and -, at most 64. A name that is already taken is ignored.
  name: string;
  description: string;
  // JSON schema of the arguments object.
  parameters: Record<string, unknown>;
  // Changes something, so the user is asked before each call.
  sideEffect?: boolean;
  // The arguments come from the model: check them. What is returned or thrown goes back to the model.
  run: (args: Record<string, unknown>, info: { threadId: number; characterId: number; signal: AbortSignal }) => string | Promise<string>;
}

export interface AddonContext {
  id: string;
  store: Store;
  log: (message: string) => void;
  fetch: typeof fetch;
  settings: {
    all: () => Settings;
    get: <T extends Record<string, unknown>>(defaults: T) => T;
    set: (patch: Record<string, unknown>) => void;
  };
  llm: {
    config: () => LlmConfig;
    model: (role: 'main' | 'background') => string;
    chat: (role: 'main' | 'background', messages: ChatMsg[], options?: ChatOptions) => Promise<string>;
    embed: (model: string, input: string[]) => Promise<number[][]>;
    // What the configured server offers; rejects when it cannot be reached.
    models: () => Promise<ModelInfo[]>;
    transcribe: (model: string, audio: Uint8Array, mime: string) => Promise<string>;
    synthesize: (model: string, voice: string, input: string) => Promise<{ audio: Uint8Array; mime: string }>;
    contextTokens: () => Promise<number>;
  };
  services: {
    provide: (name: string, implementation: unknown) => void;
    use: <T>(name: string) => T | undefined;
  };
  jobs: { enqueue: (job: JobSpec) => boolean };
  // Other enabled addons: call one of their ipc handlers, listen to their events. Both fail or stay quiet when the addon is off.
  addons: {
    available: (id: string) => boolean;
    call: (id: string, verb: string, args?: unknown) => Promise<unknown>;
  };
  events: {
    // Reaches every addon's `on` and the renderer (ui.events.on) as `<addon id>:<name>`.
    emit: (name: string, payload?: unknown) => void;
    // `name` is the full name, for example 'core:reply' or 'memories:written'.
    on: (name: string, listener: (payload: unknown) => void) => void;
  };
  // Slash commands for the message box. A name the app already has is ignored.
  commands: { register: (command: AddonCommand) => void };
  // Offered to the model in chats that have tools turned on.
  tools: { register: (tool: ToolSpec) => void };
  ipc: { handle: (verb: string, handler: (args: unknown) => unknown | Promise<unknown>) => void };
  notify: {
    threadChanged: (threadId: number) => void;
    // Sends live text to the addon's own windows, which listen with api.on.addonProgress and match the key.
    progress: (key: string, progress: { reasoning: string; text: string }) => void;
  };
  // Applies SQL once per statement list position, for tables named a_<addon id>_*.
  migrate: (statements: string[]) => void;
}

export interface AddonModule {
  manifest: AddonManifest;
  register: (context: AddonContext) => AddonHooks | undefined;
}

export type { AddonInfo };
