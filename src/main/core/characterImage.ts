import { DEFAULT_AVATAR_INSTRUCTION } from '../../shared/characterDescriptionPrompt';
import { buildImageRequest } from '../../shared/imagePrompt';
import { CORE_LIMIT_DEFAULTS, CORE_LIMIT_FIELDS, limitOr } from '../../shared/limits';
import type { GenerateCharacterImageInput } from '../../shared/types';
import { runCleanPrompt } from './characterDescription';
import type { ContextInfo } from './context';
import type { ChatMsg } from './llm';
import type { SettingsService } from './settings';
import { generateSwarmImage, recommendSwarmStyle, type SwarmImage } from './swarm';

const IMAGE_PROMPT_TEMPERATURE = 0.6;

function formatStyleHint(style: 'natural' | 'tags' | 'custom', customInstruction: string): string {
  if (style === 'custom' && customInstruction.trim()) return customInstruction.trim();
  if (style === 'tags') return 'Format the prompt as comma-separated Danbooru-style tags (no full sentences).';
  return 'Format the prompt as one concise natural-language paragraph.';
}

// Builds messages for turning character details and an optional user idea into a SwarmUI prompt.
export function buildAvatarPromptMessages(input: GenerateCharacterImageInput, styleHint: string): ChatMsg[] {
  const prompt = input.prompt.trim();
  const rawInstruction = input.instruction?.trim() ?? '';
  const customInstruction = rawInstruction !== '' && rawInstruction !== DEFAULT_AVATAR_INSTRUCTION;
  const system = rawInstruction || DEFAULT_AVATAR_INSTRUCTION;
  const name = input.name?.trim() ?? '';
  const currentRole = input.currentRole?.trim() ?? '';

  const parts: string[] = [];
  if (name) parts.push(`Character name: ${name}`);
  if (currentRole) parts.push(`Character description:\n${currentRole}`);
  if (input.shape) parts.push(`Avatar framing: ${input.shape === 'portrait' ? 'vertical 2:3 portrait' : `${input.shape} avatar`}`);
  if (prompt) parts.push(`Visual idea or requested details:\n${prompt}`);
  else parts.push('Write an avatar portrait prompt for this character.');
  if (!customInstruction && styleHint) parts.push(styleHint);

  return [
    { role: 'system', content: system },
    { role: 'user', content: parts.join('\n\n') },
  ];
}

// Generates a character avatar with SwarmUI, using the chat model to compose the visual prompt when available.
export async function generateCharacterImage(
  deps: { settings: Pick<SettingsService, 'get'>; context: Pick<ContextInfo, 'config' | 'loadedModel'>; fetchImpl?: typeof fetch },
  input: GenerateCharacterImageInput,
): Promise<SwarmImage & { prompt: string }> {
  const prompt = input.prompt.trim();
  const name = input.name?.trim() ?? '';
  const currentRole = input.currentRole?.trim() ?? '';
  const rawInstruction = input.instruction?.trim() ?? '';
  const customInstruction = rawInstruction !== '' && rawInstruction !== DEFAULT_AVATAR_INSTRUCTION;

  if (!prompt && !name && !currentRole && !customInstruction) {
    throw new Error('Enter an image prompt, character name, or description first.');
  }

  const current = deps.settings.get();
  const swarmConfig = { url: current.imageUrl, model: current.imageModel };
  let resolvedStyle: 'natural' | 'tags' | 'custom' = current.imagePromptStyle === 'custom' ? 'custom' : current.imagePromptStyle === 'tags' ? 'tags' : 'natural';
  if (current.imagePromptStyle === 'auto') {
    try {
      resolvedStyle = (await recommendSwarmStyle(swarmConfig, deps.fetchImpl)).style;
    } catch {
      // SwarmUI unreachable or no model recommendation: fall back to natural style; generateSwarmImage reports connection errors.
    }
  }

  const model = current.model || (await deps.context.loadedModel());
  let visualPrompt: string;
  if (model) {
    const styleHint = formatStyleHint(resolvedStyle, current.imagePromptCustom);
    visualPrompt = await runCleanPrompt(deps, {
      model,
      messages: buildAvatarPromptMessages(input, styleHint),
      temperature: IMAGE_PROMPT_TEMPERATURE,
      maxTokens: limitOr(current.imagePromptTokens, CORE_LIMIT_DEFAULTS.imagePromptTokens, CORE_LIMIT_FIELDS[1]),
      emptyError: 'The model returned an empty image prompt.',
    });
  } else if (prompt) {
    visualPrompt = prompt;
  } else {
    throw new Error('No chat model selected to write the image prompt. Enter a visual prompt directly, or choose a chat model in Settings.');
  }

  const request = buildImageRequest(visualPrompt, {
    characterName: name || 'Character',
    userName: current.userName,
    prefix: input.prefix ?? '',
    suffix: input.suffix ?? '',
    triggers: input.triggers ?? '',
  });
  if (!/\(resolution:::/i.test(visualPrompt)) {
    request.width = input.shape === 'portrait' ? 832 : 1024;
    request.height = input.shape === 'portrait' ? 1216 : 1024;
  }

  const image = await generateSwarmImage(swarmConfig, request, deps.fetchImpl);
  return { ...image, prompt: request.prompt };
}
