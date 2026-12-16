# simpletavern: design draft

Facts below marked (observed) come from reading the structure of real dumps. Items
marked (inferred) are guesses from field names and counts and need checking.

## Architecture

Electron app, three layers:

- main process: SQLite (`node:sqlite`), the LLM client, import and export, background
  jobs. Makes all HTTP calls to the model server with Node `fetch`, so browser CORS
  never applies and LM Studio's CORS setting does not matter.
- preload: a small typed bridge exposing only the app's own IPC calls.
- renderer: React UI (character list, thread list, chat view, lorebook and summary
  panels, settings).

Library folder (movable, like PromptLoom's):

    <library>/simpletavern.sqlite
    <library>/avatars/        (extracted from data URLs, optional)

## LLM client

- OpenAI-compatible `POST /v1/chat/completions`, streaming via server-sent events.
- Settings: base URL, model name, temperature and max tokens (per character, as in the
  dump), optional API key (ignored by LM Studio).
- Known pitfall: some chat templates reject the system role (a ministral 3B template did).
  The client needs a fallback that folds the system text into the first user message.
- Background calls (summaries, memories) use a separately configured model name so they
  can run on a smaller model.

## Data model

Lossless first: each imported row is stored with its original JSON in a `raw` column,
plus a few real columns for queries. Export rebuilds the dump from `raw`, so fields the
app does not understand survive a round trip.

characters (observed fields): id, name, roleInstruction, reminderMessage,
generalWritingInstructions, initialMessages[] (author: system, ai or user), shortcutButtons[],
loreBookUrls[], avatar{url,size,shape}, scene{background,music}, userCharacter,
systemCharacter, temperature, maxTokensPerMessage, maxParagraphCountPerMessage,
modelName, textEmbeddingModelName, fitMessagesInContextMethod, autoGenerateMemories,
customCode, customData, folderPath, creationTime, lastMessageTime.

threads: id, name, characterId, creationTime, lastMessageTime, lastViewTime, isFav,
per-thread userCharacter, systemCharacter and character overrides, modelName, customData,
folderPath, loreBookId, userMessagesSentHistory, unsentMessageText,
currentSummaryHashChain.

messages: id, threadId, characterId, message, name, order, creationTime, variants (swipes),
hiddenFrom (e.g. [ai]), expectsReply, instruction, avatar, wrapperStyle, summariesUsed,
summariesEndingHere{1..4}, memoriesEndingHere{1}, memoryIdBatchesUsed, memoryQueriesUsed,
messageIdsUsed, loreIdsUsed, summaryHashUsed.

lore: id, bookId, bookUrl, text, triggers[], embeddings{<model>: vector}.

misc: key/value (user name, user avatar, user role instruction, UI preferences).

Speakers: `characterId` -1 is probably the user and -2 the system or narrator (inferred:
-1 rows never have a name, -2 rows mostly have a name and often an instruction). Any
other id is a character, and a thread can contain several characters, so the speaker is
looked up per message, not taken from the thread.

## Import and export

- Read `.json` or `.json.gz` (Node zlib), validate `formatName` and `formatVersion`, check
  `databaseName` and `databaseVersion`, refuse unknown versions with a clear message.
- Import modes: merge (new ids for clashes) and replace. Dumps with only characters import
  as a character library.
- Export reproduces the Dexie structure: `formatName`, `formatVersion`, `data.databaseName`,
  `databaseVersion`, `tables[]` with schema strings and row counts, `data[]` with
  `tableName`, `inbound`, `rows`, and the `$types` annotations.
- Acceptance test: the user imports an exported file into a private browser window on the
  Perchance page. Not yet verified that hand-written files import there.

## Prompt assembly

Per request, in order:

1. System text: character roleInstruction and generalWritingInstructions, user persona,
   active lorebook entries.
2. Summaries of older history (see below).
3. Recent messages that fit the token budget, honoring `hiddenFrom`.
4. Reminder message near the end, if the character has one.

Token budget: context size of the loaded model minus max response tokens. Counting starts
as characters divided by four and is replaced by the server's tokenizer if one is exposed.

## Long-chat features

- Sliding window: drop oldest messages until the prompt fits.
- Summaries: dumps show up to four levels (`summariesEndingHere` keys 1 to 4), stored on
  the message where the summarized span ends. Imported summaries are used as stored. New
  ones are generated with the background model when the window overflows, and level N+1
  summarizes level N once enough accumulate. The exact Perchance prompts are not known;
  these will be our own.
- Lorebooks: keyword triggers first, plus optional retrieval by meaning (off by default).
- Memories: generated notes, retrieved by similarity to the latest messages.
- One shared index (the `embeddings` addon) holds vectors for messages, summaries, characters and lore, and other addons can add sources. It records what is indexed, stale or missing, and a sync job fills it in the background once a model is named. Backends are pluggable (server `/embeddings` first, a built-in model later).
- Embeddings are made by a model on the configured server (`POST /v1/embeddings`), not in
  process. The vectors in a dump (`Xenova/bge-base-en-v1.5`) come from a different model, so
  they are not comparable with ours and are kept as raw rows, unused.

## Reading Perchance's own behavior

Perchance's chat page sits behind a Cloudflare check that blocks plain HTTP clients.
PromptLoom embeds the real page in a persistent-session view, and its DevTools helper
shows the page's scripts. A throwaway dev tool built the same way can show how the page
builds prompts and summaries, so ours can match where that helps.

## Milestones

0. Scaffold: electron-vite, React, Docker dev, Makefile, lint, repo standard files.
1. Import and browse: dump to SQLite, character, thread and message views.
2. Chat: LM Studio streaming, sliding window, swipes, edit, delete.
3. Export: lossless round trip and the private-window import test.
4. Lorebook triggers.
5. Summaries, multi-level.
6. Embeddings: lore retrieval and memories.
7. Optional: local image generation through ComfyUI, character cards for other tools.

## Testing

- Unit: dump parser, exporter round trip on synthetic fixtures, prompt budgeting,
  summary level logic.
- Fixtures are generated, never copied from real chats.
- Manual: chat against LM Studio with a small and a large model.

## Risks

- Perchance's format can change between versions; keep the importer strict about versions.
- Round-trip fidelity: the `$types` annotations must be reproduced exactly.
- Background summary calls compete with chat for the same GPU memory; the model that is
  loaded decides how fast both run.
- `node:sqlite` stability depends on the Node version Electron bundles.
