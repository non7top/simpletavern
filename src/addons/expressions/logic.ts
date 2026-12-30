import type { ChatMsg } from '../../main/core/llm';

export const NEUTRAL = 'neutral';
export const MAX_NAME_CHARS = 30;

// Words that show an emotion; a name without a list here matches only itself.
const KEYWORDS: Record<string, string[]> = {
  happy: ['happy', 'smile', 'smiles', 'smiled', 'smiling', 'grin', 'grins', 'grinned', 'grinning', 'laugh', 'laughs', 'laughed', 'laughing', 'giggle', 'giggles', 'giggled', 'cheerful', 'cheerfully', 'joy', 'delighted', 'beaming'],
  sad: ['sad', 'sadly', 'cry', 'cries', 'cried', 'crying', 'tears', 'sob', 'sobs', 'sobbing', 'frown', 'frowns', 'frowned', 'sorrow', 'upset', 'unhappy', 'miserable'],
  angry: ['angry', 'angrily', 'anger', 'furious', 'rage', 'glare', 'glares', 'glared', 'glaring', 'scowl', 'scowls', 'scowled', 'growl', 'growls', 'snarl', 'snarls', 'annoyed', 'irritated'],
  surprised: ['surprised', 'surprise', 'gasp', 'gasps', 'gasped', 'startled', 'shocked', 'astonished', 'stunned', 'blinks', 'blinked'],
  scared: ['scared', 'afraid', 'fear', 'fearful', 'terrified', 'frightened', 'tremble', 'trembles', 'trembled', 'trembling', 'flinch', 'flinches', 'flinched', 'panic'],
  shy: ['shy', 'shyly', 'blush', 'blushes', 'blushed', 'blushing', 'embarrassed', 'flustered', 'bashful', 'sheepishly'],
};

export const DEFAULT_EMOTIONS = [NEUTRAL, ...Object.keys(KEYWORDS)];

export function cleanName(value: unknown): string {
  const name = String(value ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
  return name.length <= MAX_NAME_CHARS && /^[\p{L}\p{N} _-]+$/u.test(name) ? name : '';
}

const escaped = (word: string) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const wordPattern = (words: string[]) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${words.map(escaped).join('|')})(?![\\p{L}\\p{N}])`, 'giu');

// The emotion with the most words in the text; of equals, the one mentioned last. Neutral when none is mentioned.
export function keywordPick(text: string, available: string[]): string {
  let best = { name: NEUTRAL, count: 0, at: -1 };
  for (const name of available) {
    if (name === NEUTRAL) continue;
    const matches = [...text.matchAll(wordPattern(KEYWORDS[name] ?? [name]))];
    const at = matches.at(-1)?.index ?? -1;
    if (matches.length > best.count || (matches.length === best.count && at > best.at)) best = { name, count: matches.length, at };
  }
  return best.name;
}

export const classifyMessages = (name: string, reply: string, available: string[]): ChatMsg[] => [
  { role: 'system', content: `You choose the facial expression of a roleplay character at the end of their reply. Reply with only one of: ${[...new Set([...available, NEUTRAL])].join(', ')}.` },
  { role: 'user', content: `Character: ${name}\n\nReply:\n${reply}` },
];

// The first of the names that the answer mentions.
export function readAnswer(answer: string, available: string[]): string {
  let best = { name: NEUTRAL, at: Number.POSITIVE_INFINITY };
  for (const name of [...available, NEUTRAL]) {
    const at = answer.search(wordPattern([name]));
    if (at >= 0 && at < best.at) best = { name, at };
  }
  return best.name;
}
