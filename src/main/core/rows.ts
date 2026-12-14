import type { Character, Message, Thread } from '../../shared/types';

type Types = Record<string, string>;

export const ARRAY_TYPE = 'arrayNonindexKeys';

// Dexie's export marks array fields (and fields that were undefined) in $types; keep that in step after edits.
export function fixTypes(row: { $types?: Types; [key: string]: unknown }): void {
  const types: Types = row.$types ?? {};
  for (const [key, value] of Object.entries(row)) {
    if (key !== '$types' && Array.isArray(value) && !types[key]) types[key] = ARRAY_TYPE;
  }
  row.$types = types;
}

export function newCharacterRow(fields: Partial<Character> & { name: string }, id: number, now: number): Character {
  const row: Character = {
    roleInstruction: '',
    maxParagraphCountPerMessage: 0,
    reminderMessage: '',
    generalWritingInstructions: '',
    messageWrapperStyle: '',
    imagePromptPrefix: '',
    imagePromptSuffix: '',
    imagePromptTriggers: '',
    fitMessagesInContextMethod: 'summarizeOld',
    autoGenerateMemories: 'none',
    customCode: '',
    messageInputPlaceholder: '',
    metaTitle: '',
    metaDescription: '',
    metaImage: '',
    modelName: 'perchance-ai',
    temperature: 0.8,
    maxTokensPerMessage: 500,
    textEmbeddingModelName: 'Xenova/bge-base-en-v1.5',
    initialMessages: [],
    shortcutButtons: [],
    loreBookUrls: [],
    avatar: { url: '', size: 1, shape: 'square' },
    scene: { background: '', music: '' },
    userCharacter: { avatar: {} },
    systemCharacter: { avatar: {} },
    streamingResponse: true,
    folderPath: '',
    customData: {},
    uuid: null,
    creationTime: now,
    lastMessageTime: now,
    id,
    ...fields,
  };
  row.id = id;
  fixTypes(row);
  row.$types = { ...(typeof fields.maxParagraphCountPerMessage === 'number' ? {} : { maxParagraphCountPerMessage: 'undef' }), ...row.$types };
  return row;
}

export const DEFAULT_SHORTCUTS = [
  { name: '{{char}}', message: '/ai <optional writing instruction>', insertionType: 'replace', autoSend: false, type: 'message' },
  { name: '{{user}}', message: '/user <optional writing instruction>', insertionType: 'replace', autoSend: false, type: 'message' },
  { name: 'Narrator', message: '/nar <optional writing instruction>', insertionType: 'replace', autoSend: false, type: 'message' },
];

export function newThreadRow(
  fields: Partial<Thread> & { characterId: number; name: string },
  id: number,
  now: number,
): Thread {
  const row: Thread = {
    creationTime: now,
    lastMessageTime: now,
    lastViewTime: now,
    isFav: false,
    userCharacter: { avatar: {} },
    systemCharacter: { avatar: {} },
    character: { avatar: {} },
    modelName: 'perchance-ai',
    customCodeWindow: { visible: false, width: null },
    customData: {},
    folderPath: '',
    loreBookId: 0,
    textEmbeddingModelName: 'Xenova/bge-base-en-v1.5',
    userMessagesSentHistory: [],
    unsentMessageText: '',
    shortcutButtons: DEFAULT_SHORTCUTS.map((shortcut) => ({ ...shortcut })),
    currentSummaryHashChain: [],
    ...fields,
    id,
  } as Thread;
  fixTypes(row);
  return row;
}

export function newMessageRow(
  fields: Partial<Message> & { threadId: number; characterId: number; message: string },
  id: number,
  order: number,
  now: number,
): Message {
  const row: Message = {
    hiddenFrom: [],
    expectsReply: false,
    creationTime: now,
    variants: [null],
    memoryIdBatchesUsed: [],
    loreIdsUsed: [],
    summaryHashUsed: null,
    summariesUsed: null,
    summariesEndingHere: null,
    memoriesEndingHere: null,
    memoryQueriesUsed: [],
    messageIdsUsed: [],
    name: null,
    scene: null,
    avatar: {},
    customData: {},
    wrapperStyle: '',
    instruction: null,
    ...fields,
    order,
    id,
  } as Message;
  fixTypes(row);
  return row;
}
