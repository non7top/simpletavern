export interface ImageStyle {
  characterName: string;
  userName: string;
  prefix: string;
  suffix: string;
  triggers: string;
}

export interface ImageRequest {
  prompt: string;
  negative: string;
  width: number;
  height: number;
}

const DEFAULT_NEGATIVE = 'low quality, worst quality, blurry';

// The {a|b} choice syntax of the Perchance prompt fields; lists in [] are not supported.
function pickChoices(text: string, random: () => number): string {
  let previous = '';
  let current = text;
  while (current !== previous) {
    previous = current;
    current = current.replace(/\{([^{}]*\|[^{}]*)\}/g, (_all, body: string) => {
      const options = body.split('|');
      return options[Math.min(Math.floor(random() * options.length), options.length - 1)];
    });
  }
  return current;
}

function fillMacros(text: string, style: ImageStyle): string {
  return text.replace(/\{\{char\}\}/g, style.characterName).replace(/\{\{user\}\}/g, style.userName);
}

interface Trigger {
  regex: RegExp;
  text: string;
}

function parseTriggers(source: string): Trigger[] {
  const triggers: Trigger[] = [];
  for (const line of source.split('\n').filter((entry) => entry.trim())) {
    try {
      const regexLine = line.match(/^\/(.+?)\/([gimsuv]*):(.+)/);
      if (regexLine) {
        triggers.push({ regex: new RegExp(regexLine[1], regexLine[2].replace('g', '')), text: regexLine[3] });
        continue;
      }
      const escaped = line.split(':')[0].replace(/[|\\{}()[\]^$+*?.]/g, '\\$&');
      triggers.push({ regex: new RegExp(`\\b${escaped}\\b`), text: line.split(':').slice(1).join(':') });
    } catch {
      // A broken trigger line is skipped, as the other lines still apply.
    }
  }
  return triggers;
}

// Reads "(name:::value)" with nested brackets and returns the value and the text without it.
function takeOption(text: string, name: string): { value: string | null; rest: string } {
  const open = `(${name}:::`;
  const start = text.indexOf(open);
  if (start < 0) return { value: null, rest: text };
  let depth = 1;
  let index = start + open.length;
  while (index < text.length && depth > 0) {
    if (text[index] === '(') depth++;
    else if (text[index] === ')') depth--;
    index++;
  }
  const end = depth === 0 ? index : text.length;
  const value = text.slice(start + open.length, depth === 0 ? end - 1 : end).trim();
  return { value, rest: `${text.slice(0, start)} ${text.slice(end)}`.replace(/\s+/g, ' ').trim() };
}

function sizeFor(prompt: string, requested: string | null): { width: number; height: number } {
  const match = requested?.match(/^(\d+)\s*x\s*(\d+)$/i);
  if (match) return { width: Number(match[1]), height: Number(match[2]) };
  if (/\b(portrait|selfie)\b/i.test(prompt)) return { width: 832, height: 1216 };
  if (/\b(landscape|wide.?angle)\b/i.test(prompt)) return { width: 1216, height: 832 };
  return { width: 1024, height: 1024 };
}

// Follows the Perchance character chat: prefix + prompt + suffix, then keyword triggers, then the embedded negativePrompt and resolution options.
const KEY_SUFFIX = /\s*\(img\d+:\d+\)\s*$/;
const IMAGE_TAG = /<image>([\s\S]*?)<\/image>/g;
const MAX_IMAGES = 6;

// What the message shows while the model writes the prompts.
export const IMAGE_STATUS = 'Writing image prompts...';

// "(img0:0)" only keeps two identical prompts apart in a message, so it is not sent to the image server.
export const stripImageKey = (prompt: string): string => prompt.replace(KEY_SUFFIX, '').trim();

// "/image --num=3 a rainy street": the number of pictures (default 1) and an optional description of what to draw.
export function parseImageCommand(args: string): { count: number; description: string } {
  const flag = /(?:^|\s)--num=(\d+)(?=\s|$)/.exec(args);
  const count = flag ? Math.min(Math.max(Number(flag[1]), 1), MAX_IMAGES) : 1;
  return { count, description: args.replace(/(?:^|\s)--num=\d+(?=\s|$)/, ' ').trim() };
}

// The narrator's paragraph becomes the prompt of every picture; each tag gets its own key, so the pictures are kept apart.
export function imageTagsFrom(reply: string, count: number): string {
  const paragraph = reply
    .replace(/<\/?image>/gi, '\n')
    .split(/\n\s*\n/)
    .map((part) => part.replace(/\s+/g, ' ').replace(/\*\*/g, '').replace(/^["'`]+|["'`]+$/g, '').trim())
    .find(Boolean);
  if (!paragraph) return '';
  return Array.from({ length: count }, (_, index) => `<image>${paragraph} (img${index}:0)</image>`).join('\n\n');
}

// Drops the tags of one prompt from a message and tidies the blank lines they leave.
export function removeImageTag(text: string, prompt: string): string {
  return text
    .replace(IMAGE_TAG, (tag, inner: string) => (inner.trim() === prompt ? '' : tag))
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export const imagePromptsIn = (text: string): string[] => [...text.matchAll(IMAGE_TAG)].map((match) => match[1].trim()).filter(Boolean);

export function buildImageRequest(tagPrompt: string, style: ImageStyle, random: () => number = Math.random): ImageRequest {
  const prefix = pickChoices(fillMacros(style.prefix, style), random);
  const suffix = pickChoices(fillMacros(style.suffix, style), random);
  let prompt = `${prefix} ${stripImageKey(tagPrompt)} ${suffix}`;
  for (const trigger of parseTriggers(style.triggers)) {
    if (!trigger.regex.test(prompt)) continue;
    const prepend = trigger.text.trim().startsWith('@prepend');
    const text = fillMacros(pickChoices(trigger.text.replace('@prepend ', ''), random), style);
    prompt = prepend ? `${text} ${prompt}` : `${prompt} ${text}`;
  }
  const negative = takeOption(prompt, 'negativePrompt');
  const resolution = takeOption(negative.rest, 'resolution');
  const finalPrompt = resolution.rest.replace(/\s+/g, ' ').trim();
  return { prompt: finalPrompt, negative: negative.value || DEFAULT_NEGATIVE, ...sizeFor(finalPrompt, resolution.value) };
}
