// Every number that caps or sizes a generation, with its default. The Settings dialog edits all of them.
export const CORE_LIMIT_DEFAULTS = {
  // Context kept free for the reply when a character has no token limit (a quarter of the context at most).
  unlimitedReplyReserve: 2048,
  // Tokens the model may use to write the prompt for a character picture.
  imagePromptTokens: 4000,
  // An attached image with a longer side is scaled down to this many pixels.
  imageAttachMaxSide: 1536,
  // Counted per attached image sent to the model, when fitting the chat into the context.
  imageAttachTokens: 1000,
  imageCaptionTokens: 1024,
};

export const SUMMARY_LIMIT_DEFAULTS = {
  triggerRatio: 0.6,
  keepRecent: 6,
  chunkTokens: 1200,
  level2After: 6,
  summaryTokens: 4000,
  mergedSummaryTokens: 4000,
};

export const LOREBOOK_LIMIT_DEFAULTS = { scanMessages: 6, maxTokens: 4000, recursionDepth: 0, semanticEntries: 0, semanticMin: 0.5 };

export const MEMORIES_LIMIT_DEFAULTS = { everyMessages: 8, skipRecent: 10, maxNotes: 5, maxTokens: 600, minSimilarity: 0.5, noteTokens: 1500 };

export const RECALL_LIMIT_DEFAULTS = { maxMessages: 4, skipRecent: 20, maxTokens: 500, minSimilarity: 0.5 };

export const DATABANK_LIMIT_DEFAULTS = { maxChunks: 5, maxTokens: 1500, minSimilarity: 0.5 };

export const WEBSEARCH_LIMIT_DEFAULTS = { maxResults: 5, maxTokens: 800 };

export const TRANSLATE_LIMIT_DEFAULTS = { maxTokens: 4000 };

export const OBJECTIVE_LIMIT_DEFAULTS = { maxTasks: 8, checkMessages: 6, planTokens: 2000, checkTokens: 1000 };

export const EXPRESSION_LIMIT_DEFAULTS = { replyChars: 2000, pickTokens: 1000 };

export const LOOKUP_LIMIT_DEFAULTS = { sourceShownChars: 200000, sourceSentChars: 100000, entryTokens: 16000 };

export interface LimitField {
  key: string;
  label: string;
  hint: string;
  min: number;
  max: number;
  step: number;
}

export const CORE_LIMIT_FIELDS: LimitField[] = [
  { key: 'unlimitedReplyReserve', label: 'Reply space for characters with no token limit', hint: 'Context kept free for the reply, at most a quarter of the context size. Only used when "Max tokens per message" is -1.', min: 256, max: 100000, step: 256 },
  { key: 'imagePromptTokens', label: 'Tokens for a character picture prompt', hint: 'Thinking counts too. Raise it if a reasoning model runs out before writing the prompt.', min: 128, max: 100000, step: 128 },
  { key: 'imageAttachMaxSide', label: 'Longest side of an attached image, in pixels', hint: 'A larger picture is scaled down when you attach it.', min: 256, max: 4096, step: 64 },
  { key: 'imageAttachTokens', label: 'Tokens counted for an attached image', hint: 'An estimate, used to fit the chat into the context when images are sent to the model. The real cost depends on the model.', min: 64, max: 20000, step: 64 },
  { key: 'imageCaptionTokens', label: 'Tokens for an image caption', hint: 'Thinking counts too.', min: 64, max: 100000, step: 64 },
];

export const SUMMARY_LIMIT_FIELDS: LimitField[] = [
  { key: 'triggerRatio', label: 'Summarize when the unsummarized chat fills this share of the context', hint: '0.6 means 60 percent.', min: 0.1, max: 1, step: 0.05 },
  { key: 'keepRecent', label: 'Newest messages never summarized', hint: 'These stay in the prompt as they are.', min: 0, max: 200, step: 1 },
  { key: 'chunkTokens', label: 'Tokens of chat summarized at a time', hint: 'The size of one block of old messages sent to the summarizing model.', min: 200, max: 100000, step: 100 },
  { key: 'level2After', label: 'Summaries merged into one after', hint: 'How many short summaries pile up before they are merged.', min: 2, max: 100, step: 1 },
  { key: 'summaryTokens', label: 'Tokens for a summary', hint: 'Thinking counts too.', min: 64, max: 100000, step: 64 },
  { key: 'mergedSummaryTokens', label: 'Tokens for a merged summary', hint: 'Thinking counts too.', min: 64, max: 100000, step: 64 },
];

export const LOREBOOK_LIMIT_FIELDS: LimitField[] = [
  { key: 'scanMessages', label: 'Newest messages scanned for lore triggers', hint: 'Entries whose triggers appear in these messages are added to the prompt.', min: 1, max: 200, step: 1 },
  { key: 'maxTokens', label: 'Tokens of lore added to a prompt', hint: 'When more entries match, the ones with the most trigger hits in the newest messages are kept. Also limited to a quarter of the context size.', min: 100, max: 100000, step: 100 },
  { key: 'recursionDepth', label: 'Rounds in which lore can trigger more lore', hint: 'With 1 or more, the text of an entry that matched is also searched for the triggers of other entries. 0 turns it off.', min: 0, max: 10, step: 1 },
  { key: 'semanticEntries', label: 'Entries added by meaning, besides trigger words', hint: 'With 1 or more and an embedding model named under Embeddings, entries whose text is close to the latest messages are added too. 0 turns it off.', min: 0, max: 50, step: 1 },
  { key: 'semanticMin', label: 'Least similarity for an entry added by meaning', hint: 'From 0 to 1. Higher adds only close matches.', min: 0, max: 1, step: 0.05 },
];

export const MEMORIES_LIMIT_FIELDS: LimitField[] = [
  { key: 'everyMessages', label: 'New messages before notes are written', hint: 'Notes are written in the background once this many messages have none.', min: 1, max: 200, step: 1 },
  { key: 'skipRecent', label: 'Newest messages left out of memory', hint: 'These are still in the prompt as they are, so they are not noted or recalled.', min: 0, max: 200, step: 1 },
  { key: 'maxNotes', label: 'Notes added to a prompt', hint: 'The notes closest in meaning to the latest messages.', min: 1, max: 50, step: 1 },
  { key: 'maxTokens', label: 'Tokens of notes added to a prompt', hint: 'Also limited to an eighth of the context size.', min: 50, max: 20000, step: 50 },
  { key: 'minSimilarity', label: 'Least similarity for a note to be added', hint: 'From 0 to 1. Higher adds only close matches.', min: 0, max: 1, step: 0.05 },
  { key: 'noteTokens', label: 'Tokens for writing notes', hint: 'Thinking counts too.', min: 64, max: 100000, step: 64 },
];

export const RECALL_LIMIT_FIELDS: LimitField[] = [
  { key: 'maxMessages', label: 'Old messages recalled', hint: 'The earlier messages of this chat closest in meaning to the latest ones.', min: 1, max: 30, step: 1 },
  { key: 'skipRecent', label: 'Newest messages never recalled', hint: 'These are normally still in the prompt, so they are not repeated.', min: 0, max: 500, step: 1 },
  { key: 'maxTokens', label: 'Tokens of recalled messages', hint: 'Also limited to an eighth of the context size.', min: 50, max: 20000, step: 50 },
  { key: 'minSimilarity', label: 'Least similarity for a message to be recalled', hint: 'From 0 to 1. Higher recalls only close matches.', min: 0, max: 1, step: 0.05 },
];

export const DATABANK_LIMIT_FIELDS: LimitField[] = [
  { key: 'maxChunks', label: 'Parts of documents added to a prompt', hint: 'The parts closest in meaning to the latest messages.', min: 1, max: 50, step: 1 },
  { key: 'maxTokens', label: 'Tokens of documents added to a prompt', hint: 'Also limited to a quarter of the context size.', min: 100, max: 50000, step: 100 },
  { key: 'minSimilarity', label: 'Least similarity for a part to be added', hint: 'From 0 to 1. Higher adds only close matches.', min: 0, max: 1, step: 0.05 },
];

export const WEBSEARCH_LIMIT_FIELDS: LimitField[] = [
  { key: 'maxResults', label: 'Search results used', hint: 'The first results of the service.', min: 1, max: 20, step: 1 },
  { key: 'maxTokens', label: 'Tokens of search results added to a prompt', hint: 'Also limited to a quarter of the context size.', min: 100, max: 20000, step: 100 },
];

export const TRANSLATE_LIMIT_FIELDS: LimitField[] = [
  { key: 'maxTokens', label: 'Tokens for a translation by the model', hint: 'Thinking counts too.', min: 64, max: 100000, step: 64 },
];

export const OBJECTIVE_LIMIT_FIELDS: LimitField[] = [
  { key: 'maxTasks', label: 'Tasks a goal is split into', hint: 'At most this many.', min: 1, max: 30, step: 1 },
  { key: 'checkMessages', label: 'Newest messages read to check a task', hint: 'What the model sees when it decides whether the task is done.', min: 1, max: 50, step: 1 },
  { key: 'planTokens', label: 'Tokens for splitting a goal', hint: 'Thinking counts too.', min: 64, max: 100000, step: 64 },
  { key: 'checkTokens', label: 'Tokens for checking a task', hint: 'Thinking counts too.', min: 16, max: 100000, step: 16 },
];

export const EXPRESSION_LIMIT_FIELDS: LimitField[] = [
  { key: 'replyChars', label: 'Characters of the reply read to choose a face', hint: 'Counted from the end of the reply.', min: 100, max: 100000, step: 100 },
  { key: 'pickTokens', label: 'Tokens for choosing a face', hint: 'Thinking counts too.', min: 16, max: 100000, step: 16 },
];

export const LOOKUP_LIMIT_FIELDS: LimitField[] = [
  { key: 'sourceShownChars', label: 'Characters of the source text shown', hint: 'A longer article is cut here. A Wikipedia article is often 50000 to 150000 characters.', min: 1000, max: 2000000, step: 1000 },
  { key: 'sourceSentChars', label: 'Characters of the source text the model reads', hint: 'Also limited by the context size, at about 3 characters per token.', min: 1000, max: 2000000, step: 1000 },
  { key: 'entryTokens', label: 'Tokens for writing the entries', hint: 'Thinking counts too. A reply cut off by this limit keeps only its complete entries.', min: 256, max: 200000, step: 256 },
];

// A saved value that is missing, not a number or out of range falls back to the default.
export function limitOr(value: unknown, fallback: number, field?: Pick<LimitField, 'min' | 'max'>): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  if (field && (value < field.min || value > field.max)) return fallback;
  return value;
}
