import { withoutThoughts } from './thoughts';

export interface SpeechSettings {
  // Read every new reply aloud.
  auto: boolean;
  // Voice names as the system lists them. Empty is the system default.
  voice: string;
  narratorVoice: string;
  // Voice per character id.
  voices: Record<string, string>;
  rate: number;
  pitch: number;
  // Read the text between asterisks too.
  readActions: boolean;
}

export const DEFAULT_SPEECH: SpeechSettings = { auto: false, voice: '', narratorVoice: '', voices: {}, rate: 1, pitch: 1, readActions: false };

const number = (value: unknown, fallback: number, min: number, max: number): number =>
  typeof value === 'number' && Number.isFinite(value) ? Math.min(Math.max(value, min), max) : fallback;

export function cleanSpeech(value: unknown): SpeechSettings {
  const source = value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  const text = (item: unknown) => (typeof item === 'string' ? item.slice(0, 300) : '');
  return {
    auto: source.auto === true,
    voice: text(source.voice),
    narratorVoice: text(source.narratorVoice),
    voices: Object.fromEntries(
      Object.entries(source.voices && typeof source.voices === 'object' ? (source.voices as Record<string, unknown>) : {})
        .map(([id, voice]) => [id, text(voice)])
        .filter(([, voice]) => voice !== ''),
    ),
    rate: number(source.rate, 1, 0.5, 2),
    pitch: number(source.pitch, 1, 0.5, 2),
    readActions: source.readActions === true,
  };
}

// What is read aloud from a message: no thoughts, image prompts, HTML tags, markdown marks, or (unless asked) text between asterisks.
export function speakableText(text: string, readActions = false): string {
  let result = withoutThoughts(text)
    .replace(/<image>[\s\S]*?<\/image>/gi, ' ')
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/```[\s\S]*?```/g, ' ');
  result = readActions ? result.replace(/(?<!\*)\*(?!\*)([^*]+)\*(?!\*)/g, '$1') : result.replace(/(?<!\*)\*(?!\*)[^*]+\*(?!\*)/g, ' ');
  return result
    .replace(/\*\*|__|`|~~/g, '')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .trim();
}

// The voice for a message: the narrator's for characterId -2, otherwise the character's own, then the general one. Empty is the system default.
export function voiceFor(settings: SpeechSettings, characterId: number): string {
  if (characterId === -2) return settings.narratorVoice || settings.voice;
  return settings.voices[String(characterId)] || settings.voice;
}
