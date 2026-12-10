import {
  DEFAULT_DESCRIPTION_INSTRUCTION,
  DEFAULT_DESCRIPTION_MAX_TOKENS,
  MAX_DESCRIPTION_MAX_TOKENS,
  MIN_DESCRIPTION_MAX_TOKENS,
} from '../../shared/characterDescriptionPrompt';
import type { GenerateDescriptionInput } from '../../shared/types';
import type { ContextInfo } from './context';
import { type ChatMeta, type ChatMsg, chatOnce, stripThinking } from './llm';
import type { SettingsService } from './settings';

const DESCRIPTION_TEMPERATURE = 0.7;

function descriptionTokenLimit(requested: number | undefined): number {
  if (requested === undefined || !Number.isFinite(requested)) return DEFAULT_DESCRIPTION_MAX_TOKENS;
  return Math.min(MAX_DESCRIPTION_MAX_TOKENS, Math.max(MIN_DESCRIPTION_MAX_TOKENS, Math.round(requested)));
}

const TEMPLATE_HEADING = /^#[ \t]*(?:\{\{char\}\}[ \t]+)?(Visual Description|Personality(?: Description)?|Roleplay Behavior Examples)[ \t]*:/gim;

// The model writes plain headings; the card stores them with the character placeholder, and "Personality" short, as Perchance cards do.
export const addCharToHeadings = (text: string): string =>
  text.replace(TEMPLATE_HEADING, (_match, title: string) => `# {{char}} ${/^personality/i.test(title) ? 'Personality' : title}:`);

const cleanReply = (text: string): string => {
  if (/^\s*<think>/i.test(text) && !/<\/think>/i.test(text)) return '';
  return stripThinking(text);
};

// Builds the system and user messages for creating or refining a character description.
export function buildDescriptionMessages(input: GenerateDescriptionInput): ChatMsg[] {
  const prompt = input.prompt.trim();
  const rawInstruction = input.instruction?.trim() ?? '';
  const system = rawInstruction || DEFAULT_DESCRIPTION_INSTRUCTION;
  const customInstruction = rawInstruction !== '' && rawInstruction !== DEFAULT_DESCRIPTION_INSTRUCTION;
  const name = input.name?.trim() ?? '';
  const currentRole = input.currentRole?.trim() ?? '';
  if (!prompt && !name && !currentRole && !customInstruction) {
    throw new Error('Enter a description idea, character name, or draft first.');
  }

  const parts: string[] = [];
  if (name) parts.push(`Character name: ${name}`);
  if (currentRole) parts.push(`Current description:\n${currentRole}`);
  if (prompt) {
    parts.push(currentRole ? `Update or rewrite the description based on this request:\n${prompt}` : `Character idea:\n${prompt}`);
  } else if (currentRole) {
    parts.push('Expand and polish this into a complete roleplay character description.');
  } else {
    parts.push('Write a roleplay character description for this character.');
  }

  return [
    { role: 'system', content: system },
    { role: 'user', content: parts.join('\n\n') },
  ];
}

// Runs a single-turn chat completion, stripping <think> blocks and retrying once without thinking if empty or cut off.
export async function runCleanPrompt(
  deps: { settings: Pick<SettingsService, 'get'>; context: Pick<ContextInfo, 'config'>; fetchImpl?: typeof fetch },
  options: { model: string; messages: ChatMsg[]; temperature: number; maxTokens: number; emptyError: string },
): Promise<string> {
  const current = deps.settings.get();
  const config = deps.context.config();
  const ask = async (reasoningEffort?: 'none') => {
    const meta: ChatMeta = {};
    const text = await chatOnce(
      config,
      { model: options.model, messages: options.messages, temperature: options.temperature, maxTokens: options.maxTokens, reasoningEffort },
      deps.fetchImpl,
      meta,
    );
    return { reply: cleanReply(text), cutOff: meta.finishReason === 'length' };
  };

  let result = await ask(current.thinking === 'off' ? 'none' : undefined);
  if ((!result.reply || result.cutOff) && current.thinking !== 'off') result = await ask('none');
  if (result.cutOff) throw new Error('The model hit its token limit before finishing the reply. Turn thinking off or use a model with a larger output limit.');
  if (!result.reply) throw new Error(options.emptyError);
  return result.reply;
}

// Generates a character description with the active chat model (falling back to the loaded server model).
export async function generateCharacterDescription(
  deps: { settings: Pick<SettingsService, 'get'>; context: Pick<ContextInfo, 'config' | 'loadedModel'>; fetchImpl?: typeof fetch },
  input: GenerateDescriptionInput,
): Promise<string> {
  const messages = buildDescriptionMessages(input);
  const current = deps.settings.get();
  const model = current.model || (await deps.context.loadedModel());
  if (!model) throw new Error('No model selected. Open Settings and choose one, or load a model in the server.');
  const reply = await runCleanPrompt(deps, {
    model,
    messages,
    temperature: DESCRIPTION_TEMPERATURE,
    maxTokens: descriptionTokenLimit(input.maxTokens),
    emptyError: 'The model returned an empty description.',
  });
  return addCharToHeadings(reply);
}
