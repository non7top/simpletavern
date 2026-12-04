# simpletavern: brief

## What it is

A simple character-chat app, resembling the Perchance AI character chat page, that:

1. Imports and exports Perchance backups (Dexie JSON, optionally gzipped).
2. Talks to a local LLM through an OpenAI-compatible endpoint (LM Studio at
   http://localhost:1234/v1 is the reference setup).
3. Provides the long-chat features the Perchance page has: sliding context window,
   multi-level summaries, lorebooks, memories.

## Why

SillyTavern covers the same ground but its interface is dense, and its memory features
come from many overlapping third-party extensions. The Perchance page is simpler, and
the user already has chats and characters in its format.

## Inputs (from inspecting real dumps; message text was not read)

- All inspected dumps share one format: a Dexie export, `formatName: dexie`,
  `formatVersion: 1`, database `chatbot-ui-v1`, version 90.
- Tables: characters, threads, messages, lore, misc, summaries, memories,
  textEmbeddingCache, textCompressionCache.
- Sizes seen: from 0.1 MB (one character, no chats) up to 47.6 MB unzipped (54 characters,
  76 threads, 5,253 messages, 30 lore entries).
- Rows carry Dexie type annotations (`$types`: `arrayNonindexKeys`, `undef`).

## Scope

In:
- Import, browse, search, chat, swipe, edit and delete messages.
- Local-model chat with streaming and a token-budgeted context.
- Summaries (levels 1 to 4 as seen in dumps), lorebook triggers, memories.
- Lossless export in the Perchance format.

Out, at least at first:
- Perchance's hosted model and its text-to-image plugin (replaced by the local model;
  images may later go through a local ComfyUI).
- Running a character's `customCode` (one of 54 characters in the largest sample has any).
- Accounts, sync, mobile, sharing.

## Privacy

Dumps contain private chats. The repository must never hold real dumps. Tests use
synthetic fixtures. `.gitignore` excludes dump files and library folders.

## Open questions

- Final name and license.
- Reuse PromptLoom code (library folder, SQLite setup, build and release pipeline) by
  copying patterns, or by extracting a shared package?
- Embedding model: the dump's lore vectors use Xenova/bge-base-en-v1.5. Reuse that in
  process, or re-embed with a model served by LM Studio?
- Which model handles background summary and memory calls so the main chat model is not
  blocked.
