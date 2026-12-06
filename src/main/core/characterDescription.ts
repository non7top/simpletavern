import type { GenerateDescriptionInput } from '../../shared/types';
import type { ContextInfo } from './context';
import { type ChatMsg, chatOnce, stripThinking } from './llm';
import type { SettingsService } from './settings';

const DESCRIPTION_TEMPERATURE = 0.7;
const DESCRIPTION_MAX_TOKENS = 1200;

const SYSTEM_PROMPT = [
  'You write character role instructions for an interactive roleplay chat.',
  'Write a clear, vivid description covering personality, demeanor, appearance, background, and how the character interacts or starts a scene with {{user}}.',
  'Refer to the character as {{char}} (or by their name if given) and to the user as {{user}}.',
  'Return only the role instruction text itself, with no title, quotes, or commentary.',
].join(' ');

const cleanReply = (text: string): string => {
  if (/^\s*<think>/i.test(text) && !/<\/think>/i.test(text)) return '';
  return stripThinking(text);
};

// Builds the system and user messages for creating or refining a character's roleInstruction.
export function buildDescriptionMessages(input: GenerateDescriptionInput): ChatMsg[] {
  const prompt = input.prompt.trim();
  const name = input.name?.trim() ?? '';
  const currentRole = input.currentRole?.trim() ?? '';
  if (!prompt && !name && !currentRole) {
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
    { role: 'system', content: SYSTEM_PROMPT },
    { role: 'user', content: parts.join('\n\n') },
  ];
}

// Generates a character's role instruction with the active chat model (falling back to the loaded server model).
export async function generateCharacterDescription(
  deps: { settings: Pick<SettingsService, 'get'>; context: Pick<ContextInfo, 'config' | 'loadedModel'>; fetchImpl?: typeof fetch },
  input: GenerateDescriptionInput,
): Promise<string> {
  const messages = buildDescriptionMessages(input);
  const current = deps.settings.get();
  const model = current.model || (await deps.context.loadedModel());
  if (!model) throw new Error('No model selected. Open Settings and choose one, or load a model in the server.');
  const config = deps.context.config();
  const ask = (reasoningEffort?: 'none') =>
    chatOnce(config, { model, messages, temperature: DESCRIPTION_TEMPERATURE, maxTokens: DESCRIPTION_MAX_TOKENS, reasoningEffort }, deps.fetchImpl);

  let reply = cleanReply(await ask(current.thinking === 'off' ? 'none' : undefined));
  if (!reply && current.thinking !== 'off') reply = cleanReply(await ask('none'));
  if (!reply) throw new Error('The model returned an empty description.');
  return reply;
}
