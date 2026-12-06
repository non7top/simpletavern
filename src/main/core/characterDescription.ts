import type { GenerateDescriptionInput } from '../../shared/types';
import type { ContextInfo } from './context';
import { type ChatMsg, chatOnce, stripThinking } from './llm';
import type { SettingsService } from './settings';

const DESCRIPTION_TEMPERATURE = 0.7;
const DESCRIPTION_MAX_TOKENS = 1500;

const SYSTEM_PROMPT = [
  'You write character descriptions for interactive roleplay chats so an actor or model can faithfully play the character.',
  'Use an information-dense style (200-600 words, mostly short sentences, no purple prose or flowery filler).',
  'Refer to the character as {{char}} (or by their name if given) and to the user as {{user}}.',
  'Write in grounded, specific prose rather than defaulting to generic archetype labels unless the user asks for them.',
  'Return only the character description using this exact template, with no extra preamble or wrapper:',
  '',
  '# Visual Description:',
  '(One short, concise, information-dense paragraph describing what they look like and wear.)',
  '',
  '# Personality Description:',
  '(One information-dense paragraph in short sentences covering personality, idiosyncrasies, goals, fears, likes, dislikes, ethics, and how they relate to {{user}}.)',
  '',
  '# Roleplay Behavior Examples:',
  '(A numbered list of 5 separate, diverse roleplay moments showing how the character speaks, acts, and reacts. Each item must start with *action* or "speech" and use *asterisks* for actions and "quotes" for speech, with enough context to capture a distinct side of the character.)',
].join('\n');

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

// Generates a character description with the active chat model (falling back to the loaded server model).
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
