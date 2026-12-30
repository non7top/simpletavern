import type { ToolRecord } from './toolCalls';
import type { Appearance, Theme } from './appearance';
import type { QuickReplySet } from './quickReplies';
import type { AuthorsNote } from './authorsNote';
import type { GroupConfig } from './group';
import type { ImagePromptStyle } from './imageStyles';
import type { InstructTemplate } from './instruct';
import type { BackendType } from './backends';
import type { ConnectionProfile } from './profiles';
import type { PromptLayout } from './promptLayout';
import type { LibraryPersona } from './personas';
import type { RegexScript } from './regexScripts';
import type { Sampler } from './sampler';
import type { ReplayProgress, ReplayResult } from './replayReport';
export interface Avatar {
  url?: string;
  size?: number;
  shape?: string;
}

export interface Shortcut {
  name: string;
  message: string;
  insertionType: string;
  autoSend: boolean;
  type: string;
  // After a plain message and the character's reply, this shortcut is sent too.
  autoReply?: boolean;
  [key: string]: unknown;
}

export interface InitialMessage {
  author: string;
  content: string;
}

// Typed views of the Dexie rows; unknown fields ride along untouched so export stays lossless.
export interface Persona {
  avatar?: Avatar;
  name?: string;
  roleInstruction?: string;
  reminderMessage?: string;
}

// What the user typed into the character creator's AI sections, kept so a later edit starts where the last one ended.
export interface AiGenerationNotes {
  descriptionPrompt?: string;
  descriptionInstruction?: string;
  descriptionMaxTokens?: number;
  avatarPrompt?: string;
  avatarInstruction?: string;
}

export interface Character {
  id: number;
  name: string;
  roleInstruction: string;
  reminderMessage: string;
  generalWritingInstructions: string;
  maxParagraphCountPerMessage: number;
  initialMessages: InitialMessage[];
  shortcutButtons: Shortcut[];
  loreBookUrls: string[];
  avatar: Avatar;
  scene: { background?: unknown; music?: unknown };
  userCharacter: Persona;
  systemCharacter: Persona;
  temperature: number;
  maxTokensPerMessage: number;
  aiGeneration?: AiGenerationNotes;
  // Replaces the matching fields of the global sampler for this character's replies.
  sampler?: Sampler;
  modelName: string;
  fitMessagesInContextMethod: string;
  autoGenerateMemories: string;
  messageWrapperStyle: string;
  messageInputPlaceholder: string;
  imagePromptPrefix: string;
  imagePromptSuffix: string;
  imagePromptTriggers: string;
  customCode: string;
  metaTitle: string;
  metaDescription: string;
  metaImage: string;
  streamingResponse: boolean;
  creationTime: number;
  lastMessageTime: number;
  // Labels for the character list; imported from a card's tags.
  tags?: string[];
  favorite?: boolean;
  // The built-in Narrator that owns chats without a character; it is not listed with the others.
  hidden?: boolean;
  $types?: Record<string, string>;
  [key: string]: unknown;
}

// What one chat says about the user and the character, replacing the character's own text for that chat.
export interface ChatPersona {
  userName: string;
  userDescription: string;
  userReminder: string;
  characterReminder: string;
  // The characters talk to each other: the prompt never mentions a user.
  withoutUser: boolean;
  // The chat's characters do not answer on their own; the narrator does.
  withoutCharacter: boolean;
}

export interface NewChatOptions {
  withoutUser?: boolean;
  withoutCharacter?: boolean;
}

export interface Thread {
  id: number;
  name: string;
  characterId: number;
  creationTime: number;
  lastMessageTime: number;
  lastViewTime: number;
  isFav: boolean;
  loreBookId: number;
  shortcutButtons: Shortcut[];
  userCharacter: Persona;
  systemCharacter: Persona;
  character: { avatar?: Avatar; name?: string; reminderMessage?: string };
  $types?: Record<string, string>;
  [key: string]: unknown;
}

export interface SummaryUse {
  messageId: number;
  level: number;
}

export interface Message {
  id: number;
  threadId: number;
  characterId: number;
  message: string;
  name: string | null;
  order: number;
  creationTime: number;
  // One slot is null: the active variant, whose text is in `message`.
  variants: (string | null)[];
  hiddenFrom: string[];
  instruction: string | null;
  summariesEndingHere: Record<string, string> | null;
  summariesUsed: SummaryUse[] | null;
  loreIdsUsed: number[];
  messageIdsUsed: number[];
  memoryQueriesUsed: string[];
  avatar: Avatar;
  $types?: Record<string, string>;
  [key: string]: unknown;
}

export interface CharacterSummary {
  id: number;
  name: string;
  avatarUrl: string;
  avatarShape: string;
  lastMessageTime: number;
  creationTime: number;
  tags: string[];
  favorite: boolean;
  hidden: boolean;
  threadCount: number;
}

// What the next reply in a chat would send, counted with the app's estimate of 4 characters per token.
// Live text of a long model call made by an addon, for the addon's own window.
export interface AddonProgress {
  addonId: string;
  key: string;
  reasoning: string;
  text: string;
}

export interface ContextUsage {
  // The model the next reply uses: the one chosen in Settings, else the one the server has loaded. Empty when there is none.
  model: string;
  contextTokens: number;
  promptTokens: number;
  systemTokens: number;
  historyTokens: number;
  // Space kept free for the reply: the token limit, or the reserve when the reply has none.
  replyTokens: number;
  replyLimited: boolean;
  droppedMessages: number;
  // The prompt size the server counted for the newest reply that has one.
  lastPromptTokens: number | null;
}

export interface ThreadSummary {
  id: number;
  characterId: number;
  name: string;
  lastMessageTime: number;
  messageCount: number;
  isFav: boolean;
  // The chat this one was branched from, when that chat still exists.
  parentId?: number;
}

// One message that has the searched text, with the text around it.
export interface MessageMatch {
  threadId: number;
  characterId: number;
  messageId: number;
  threadName: string;
  speaker: string;
  before: string;
  match: string;
  after: string;
}

export interface MessageSearch {
  matches: MessageMatch[];
  // There are matches beyond the ones listed.
  more: boolean;
}

export interface Checkpoint {
  messageId: number;
  name: string;
}

export interface Settings {
  quickReplies: QuickReplySet[];
  // Changes to the default keys, by action id.
  hotkeys: Record<string, string>;
  appearance: Appearance;
  backend: BackendType;
  baseUrl: string;
  apiKey: string;
  model: string;
  backgroundModel: string;
  // 'text' uses the text-completion endpoint and writes the chat with `instruct`.
  mode: 'chat' | 'text';
  instruct: InstructTemplate;
  // Saved sets of the connection fields above (address, key, models, context size, mode, template).
  profiles: Record<string, ConnectionProfile>;
  // 0 means ask the server.
  contextTokens: number;
  userName: string;
  // 'off' asks reasoning models not to think (reasoning_effort none); 'default' leaves it to the model.
  thinking: 'default' | 'off';
  // Sent with every chat request; a field that is not set is left to the server. A character's own sampler overrides single fields.
  sampler: Sampler;
  samplerPresets: Record<string, Sampler>;
  // Which prompt parts are sent and in what order; a chat can pick one of the saved presets instead (thread.promptPreset).
  promptLayout: PromptLayout;
  promptPresets: Record<string, PromptLayout>;
  // User personas to pick from; see shared/personas.ts for how a chat chooses one.
  personas: LibraryPersona[];
  defaultPersonaId: string;
  personaByCharacter: Record<string, string>;
  // Find and replace on what you send, what the model writes, what is shown and what is put in the prompt.
  regexScripts: RegexScript[];
  // SwarmUI address and checkpoint file for <image> prompts; an empty model uses the one SwarmUI has loaded, else the first it lists.
  imageUrl: string;
  imageModel: string;
  // How the narrator is asked to write the prompt of /image: 'auto' follows the image model's type, 'custom' uses imagePromptCustom.
  imagePromptStyle: ImagePromptStyle;
  imagePromptCustom: string;
  // Send no token limit and no paragraph limit, whatever the character card says.
  ignoreCharacterLimits: boolean;
  // Privacy: every picture in the window is hidden. Set from the View menu.
  hideImages: boolean;
  // See shared/limits.ts.
  unlimitedReplyReserve: number;
  imagePromptTokens: number;
  imageAttachMaxSide: number;
  imageAttachTokens: number;
  imageCaptionTokens: number;
  // Attached images go to the chat model as pictures, or as a text written by the background model.
  imageAttachMode: 'send' | 'caption';
  addonsEnabled: Record<string, boolean>;
  addonSettings: Record<string, Record<string, unknown>>;
}

export interface ModelInfo {
  key: string;
  displayName: string;
  type: string;
  loaded: boolean;
  contextLength: number | null;
  sizeBytes: number | null;
  // Parameter count and quantization as the server reports them, for example "24B Q4_K_M".
  details: string;
}

export interface ConnectionTest {
  ok: boolean;
  message: string;
  contextLength: number | null;
}

export interface DumpPreview {
  fileName: string;
  characters: number;
  threads: number;
  messages: number;
  otherRows: Record<string, number>;
  libraryHasData: boolean;
}

export type ImportMode = 'merge' | 'replace';

export interface ImportResult {
  characters: number;
  threads: number;
  messages: number;
  skippedRows: number;
  warnings: string[];
}

export interface AddonInfo {
  id: string;
  name: string;
  description: string;
  version: string;
  canDisable: boolean;
  enabled: boolean;
  available: boolean;
  requires: string[];
}

export interface AddonError {
  addonId: string;
  hook: string;
  message: string;
  at: number;
}

export interface JobInfo {
  key: string;
  label: string;
  state: 'queued' | 'running';
}

export interface LibraryStatus {
  path: string;
  readOnly: boolean;
  reason: string | null;
  warnings: string[];
}

export interface WriteFailure {
  id: number;
  label: string;
  reason: string;
  at: number;
  messageId: number | null;
}

// A message as listed to the window; `unsaved` is never stored.
export interface ListedMessage extends Message {
  unsaved?: boolean;
  // The text as the display scripts rewrite it; absent when they change nothing. The stored text is not changed.
  shown?: string;
}

export interface StreamEvent {
  threadId: number;
  messageId: number;
  text: string;
  // The text as the display scripts rewrite it; absent when they change nothing.
  shown?: string;
  // The thinking text so far, when the model sends it apart from the reply.
  reasoning: string;
  // Tokens per second so far; null until enough has arrived to measure.
  tokensPerSecond: number | null;
  // Tools run so far for this reply.
  toolCalls?: ToolRecord[];
}

export type NewCharacter = Partial<Omit<Character, 'id'>> & { name: string };

export interface GenerateDescriptionInput {
  prompt: string;
  instruction?: string;
  maxTokens?: number;
  name?: string;
  currentRole?: string;
}

export interface GenerateCharacterImageInput {
  prompt: string;
  instruction?: string;
  name?: string;
  currentRole?: string;
  shape?: string;
  prefix?: string;
  suffix?: string;
  triggers?: string;
}

export interface GeneratedCharacterImage {
  dataUrl: string;
  prompt: string;
  model: string;
}

export interface WelcomeState {
  // The first-run panel is still to be shown.
  panel: boolean;
  // The default character of the first run, while it exists.
  assistant: { characterId: number; threadId: number | null } | null;
}

export interface SimpletavernApi {
  welcome: {
    get: () => Promise<WelcomeState>;
    dismiss: () => Promise<void>;
    quickChat: () => Promise<Thread>;
  };
  settings: {
    get: () => Promise<Settings>;
    save: (patch: Partial<Settings>) => Promise<Settings>;
    listModels: () => Promise<ModelInfo[]>;
    testConnection: () => Promise<ConnectionTest>;
  };
  library: {
    path: () => Promise<string>;
    status: () => Promise<LibraryStatus>;
    choose: () => Promise<void>;
  };
  dump: {
    pick: () => Promise<DumpPreview | null>;
    apply: (mode: ImportMode) => Promise<ImportResult>;
    export: () => Promise<string | null>;
  };
  images: {
    generate: (messageId: number, prompt: string) => Promise<void>;
    recommend: (url: string, model: string) => Promise<{ model: string; architecture: string; style: 'natural' | 'tags' }>;
    keep: (messageId: number, prompt: string, kept: boolean) => Promise<void>;
    remove: (messageId: number, prompt: string) => Promise<void>;
    save: (messageId: number, prompt: string) => Promise<string | null>;
    models: () => Promise<string[]>;
    test: () => Promise<ConnectionTest>;
  };
  themes: {
    // Theme files in the library folder.
    list: () => Promise<Theme[]>;
    save: (theme: Theme) => Promise<Theme>;
    openFolder: () => Promise<void>;
  };
  replay: {
    run: (request: { threadId: number; models: string[]; runs: number }) => Promise<ReplayResult>;
    stop: () => Promise<void>;
    saveReport: (result: ReplayResult) => Promise<string | null>;
  };
  characters: {
    list: () => Promise<CharacterSummary[]>;
    get: (id: number) => Promise<Character | null>;
    create: (input: NewCharacter) => Promise<Character>;
    importLink: (link: string) => Promise<Character>;
    importCard: () => Promise<Character | null>;
    exportCard: (id: number) => Promise<string | null>;
    // Bulk actions on the list. Tags are added and removed without touching the other tags of each character.
    update: (ids: number[], change: { addTags?: string[]; removeTags?: string[]; favorite?: boolean }) => Promise<void>;
    deleteMany: (ids: number[]) => Promise<number>;
    // A copy with the same text and settings and no chats; its name ends in "(copy)".
    duplicate: (id: number) => Promise<Character>;
    // Asks for a folder and writes one PNG card per character; returns the folder, or null when cancelled.
    exportMany: (ids: number[]) => Promise<{ folder: string; count: number } | null>;
    save: (character: Character) => Promise<void>;
    delete: (id: number) => Promise<void>;
    generateDescription: (input: GenerateDescriptionInput) => Promise<string>;
    generateImage: (input: GenerateCharacterImageInput) => Promise<GeneratedCharacterImage>;
  };
  threads: {
    list: (characterId: number) => Promise<ThreadSummary[]>;
    listAll: () => Promise<ThreadSummary[]>;
    get: (id: number) => Promise<Thread | null>;
    // Character 0 starts a chat with the built-in Narrator only.
    create: (characterId: number, name?: string, options?: NewChatOptions) => Promise<Thread>;
    rename: (id: number, name: string) => Promise<void>;
    // A copy of the chat up to and including the message.
    branch: (id: number, messageId: number, name?: string) => Promise<Thread>;
    // An empty name removes the checkpoint of that message.
    setCheckpoint: (id: number, messageId: number, name: string) => Promise<void>;
    setShortcuts: (id: number, shortcuts: Shortcut[]) => Promise<void>;
    setPersona: (id: number, fields: ChatPersona) => Promise<void>;
    setVariables: (id: number, variables: Record<string, string>) => Promise<void>;
    setAuthorsNote: (id: number, note: AuthorsNote) => Promise<void>;
    // Empty follows the character's lock and the default; "none" uses no library persona.
    setPersonaId: (id: number, personaId: string) => Promise<void>;
    // An empty name goes back to the layout in Settings.
    setPromptPreset: (id: number, name: string) => Promise<void>;
    setTools: (id: number, on: boolean) => Promise<void>;
    setGroup: (id: number, group: GroupConfig) => Promise<void>;
    exportReplay: (id: number) => Promise<string | null>;
    search: (query: string) => Promise<MessageSearch>;
    // Asks where to save; the file type picked (txt, md or jsonl) is the format.
    exportChat: (id: number) => Promise<string | null>;
    // Asks for a SillyTavern .jsonl chat. Character 0 gives it to the built-in Narrator.
    importChat: (characterId: number) => Promise<Thread | null>;
    delete: (id: number) => Promise<void>;
  };
  regex: {
    // Runs one script on sample text, with the same time limit as in a chat.
    test: (script: RegexScript, sample: string) => Promise<{ ok: true; text: string } | { ok: false; error: string }>;
  };
  messages: {
    list: (threadId: number) => Promise<ListedMessage[]>;
    edit: (id: number, text: string) => Promise<void>;
    delete: (id: number) => Promise<void>;
    swipe: (id: number, direction: -1 | 1) => Promise<void>;
    attachment: (id: number, index: number, action: 'hide' | 'show' | 'remove') => Promise<void>;
  };
  chat: {
    send: (threadId: number, text: string, images?: string[]) => Promise<string[]>;
    regenerate: (threadId: number, mode?: 'retry' | 'reply') => Promise<void>;
    continueMessage: (threadId: number) => Promise<void>;
    autoRun: (threadId: number) => Promise<void>;
    stop: (threadId: number) => Promise<void>;
    isGenerating: (threadId: number) => Promise<boolean>;
    contextUsage: (threadId: number) => Promise<ContextUsage>;
  };
  addons: {
    list: () => Promise<AddonInfo[]>;
    setEnabled: (id: string, enabled: boolean) => Promise<void>;
    call: (id: string, verb: string, args?: unknown) => Promise<unknown>;
    errors: () => Promise<AddonError[]>;
  };
  jobs: {
    list: () => Promise<JobInfo[]>;
  };
  failures: {
    list: () => Promise<WriteFailure[]>;
    retry: (id: number) => Promise<void>;
    dismiss: (id: number) => Promise<void>;
  };
  on: {
    stream: (callback: (event: StreamEvent) => void) => () => void;
    addonProgress: (callback: (event: AddonProgress) => void) => () => void;
    // Events addons emit (and 'core:reply' after a reply), named `<addon id>:<name>`.
    addonEvent: (callback: (event: { name: string; payload: unknown }) => void) => () => void;
    threadChanged: (callback: (threadId: number) => void) => () => void;
    libraryChanged: (callback: () => void) => () => void;
    replayTurn: (callback: (event: ReplayProgress) => void) => () => void;
    menu: (callback: (command: 'import' | 'export' | 'settings' | 'lore-lookup' | 'index' | 'reload-settings') => void) => () => void;
    jobs: (callback: (jobs: JobInfo[]) => void) => () => void;
    failures: (callback: (list: WriteFailure[]) => void) => () => void;
  };
}
