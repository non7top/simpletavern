// How a chat is written out as one block of text, for servers and models used through the plain text-completion endpoint.
export interface InstructTemplate {
  // Written once at the very start (a begin-of-text token, for example).
  start: string;
  systemPrefix: string;
  systemSuffix: string;
  userPrefix: string;
  userSuffix: string;
  assistantPrefix: string;
  assistantSuffix: string;
  // The reply ends when one of these is written.
  stop: string[];
}

export interface InstructMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export const INSTRUCT_PRESETS: Record<string, InstructTemplate> = {
  ChatML: {
    start: '',
    systemPrefix: '<|im_start|>system\n',
    systemSuffix: '<|im_end|>\n',
    userPrefix: '<|im_start|>user\n',
    userSuffix: '<|im_end|>\n',
    assistantPrefix: '<|im_start|>assistant\n',
    assistantSuffix: '<|im_end|>\n',
    stop: ['<|im_end|>'],
  },
  'Llama 3': {
    start: '<|begin_of_text|>',
    systemPrefix: '<|start_header_id|>system<|end_header_id|>\n\n',
    systemSuffix: '<|eot_id|>',
    userPrefix: '<|start_header_id|>user<|end_header_id|>\n\n',
    userSuffix: '<|eot_id|>',
    assistantPrefix: '<|start_header_id|>assistant<|end_header_id|>\n\n',
    assistantSuffix: '<|eot_id|>',
    stop: ['<|eot_id|>'],
  },
  Alpaca: {
    start: '',
    systemPrefix: '',
    systemSuffix: '\n\n',
    userPrefix: '### Instruction:\n',
    userSuffix: '\n\n',
    assistantPrefix: '### Response:\n',
    assistantSuffix: '\n\n',
    stop: ['### Instruction:'],
  },
  Plain: {
    start: '',
    systemPrefix: '',
    systemSuffix: '\n\n',
    userPrefix: 'User: ',
    userSuffix: '\n',
    assistantPrefix: 'Assistant: ',
    assistantSuffix: '\n',
    stop: ['\nUser:'],
  },
};

export const DEFAULT_INSTRUCT_PRESET = 'ChatML';

const TEMPLATE_KEYS = ['start', 'systemPrefix', 'systemSuffix', 'userPrefix', 'userSuffix', 'assistantPrefix', 'assistantSuffix'] as const;

// Anything that is not text falls back to the preset, field by field.
export function cleanTemplate(value: unknown, fallback: InstructTemplate = INSTRUCT_PRESETS[DEFAULT_INSTRUCT_PRESET]): InstructTemplate {
  const source = value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  const template = { ...fallback, stop: [...fallback.stop] };
  for (const key of TEMPLATE_KEYS) if (typeof source[key] === 'string') template[key] = source[key];
  if (Array.isArray(source.stop)) template.stop = source.stop.filter((item): item is string => typeof item === 'string' && item !== '');
  return template;
}

// A final assistant message is an unfinished reply (a speaker label to continue from): it is left open, with no suffix.
export function formatInstructPrompt(messages: InstructMessage[], template: InstructTemplate): string {
  const parts = [template.start];
  messages.forEach((message, index) => {
    const open = message.role === 'assistant' && index === messages.length - 1;
    if (message.role === 'system') parts.push(template.systemPrefix, message.content, template.systemSuffix);
    else if (message.role === 'user') parts.push(template.userPrefix, message.content, template.userSuffix);
    else parts.push(template.assistantPrefix, message.content, open ? '' : template.assistantSuffix);
  });
  if (messages.at(-1)?.role !== 'assistant') parts.push(template.assistantPrefix);
  return parts.join('');
}
