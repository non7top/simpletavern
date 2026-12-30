# Addons

Every feature beyond the core (library, dump engine, LLM client, prompt pipeline) is an addon.
Addons live in the same bundle as the app: one folder per addon under `src/addons/`, listed in
`src/addons/index.ts`. There is no runtime loading of third-party folders yet; payloads stay
JSON-friendly so that could be added later.

## Shipped addons

| id | what it does |
|---|---|
| `context-window` | Keeps the newest messages that fit the context budget. Required, cannot be disabled. |
| `summaries` | Uses the summaries stored in a chat (`summariesEndingHere`, levels 1 and up) instead of old messages. Writes new ones in the background with the background model when the history outgrows the context. Panel: list, summarize now, remove. |
| `lorebook` | Reads the dump's `lore` rows. Adds an entry when one of its triggers appears in the last few messages; an entry without triggers is always added. Offers the `search_lore` tool. |
| `tools` | The `roll_dice`, `get_variable` and `set_variable` tools. |
| `embeddings` | Makes vectors with a backend (the server's `/embeddings` by default) and keeps an index of messages, summaries, characters and whatever other addons offer (the lorebook offers its entries, memories its notes). Tracks per item whether it is up to date, stale or missing, indexes in the background, and answers searches by meaning, also mixed with keywords. Does nothing until a model name is set. Page: Tools, Search index. |
| `recall` | Off by default. Requires `embeddings`. Adds earlier messages of the chat that are close in meaning to the latest ones, from the index. |
| `memories` | Requires `embeddings`. Writes short notes about the chat in the background with the background model (table `a_memories_notes`, text only), and adds the ones closest in meaning to the latest messages to the prompt, within a token budget. The notes are the `memory` source of the shared index, which holds their vectors; until the index has them (right after an upgrade) the notes are embedded when the prompt is built. Panel: list, write now, remove. |
| `databank` | Requires `embeddings`. Text files (txt, md) and PDF files attached to a chat, a character or all chats (table `a_databank_documents`). Only the text of a PDF is kept (pdfjs, up to 20 MB and 1000 pages); scans without a text layer are refused. The documents are the `document` source of the shared index; the parts closest in meaning to the latest messages are added to the prompt, under their file names, within a token budget. Deleting a chat or character removes its documents. Panel beside the chat, the character dialog, and the addon's page in Settings. |
| `speech` | Off by default. Reads replies aloud (button on each message, or every new reply) with the system voices or a text-to-speech server, with a voice per character and a narrator voice, skipping actions, thoughts, image prompts and HTML. A microphone button in the message box records speech and turns it into text with a speech-to-text server. Servers are used only when a model name is set. |
| `websearch` | Off by default. Searches a SearXNG server or Brave Search when asked (`/search`, the Web button, or a trigger phrase in your message) and adds the top results to the prompt for that reply (table `a_websearch_searches`). Nothing is sent until a service is set. Panel: the searches of the chat and what was sent. |
| `translate` | Off by default. Translates finished replies into the chosen language for display (`displayText`), keeping the stored text; older messages have a Translate button, and each translated one a Show original button. Optionally translates your message into the model's language before the reply, storing that and showing what you typed. Uses the background model or a LibreTranslate-compatible server (tables `a_translate_texts`, `a_translate_originals`). |
| `objective` | Off by default. A goal per chat: the background model splits it into tasks, the current task goes into the prompt, and after each reply a job asks the model whether it is done (table `a_objective_chats`). A task ticked by a reply opens again when that reply is retried, swiped away or deleted. Panel: the goal and the tasks to edit, tick, reorder and remove. |
| `expressions` | A picture per emotion for each character (table `a_expressions_images`, added in the character dialog), shown beside the chat for the newest reply. The background model names the emotion (table `a_expressions_picks`), or words in the reply do, without a call. Nothing happens for a character without pictures. |
| `lookup` | Requires `lorebook`. A panel that searches Wikipedia and AniList for a title and writes lore entries from the chosen result into the chat's lorebook, using the model. Nothing is sent to those sites until you press Search. |

The lorebook also uses the `embeddings` service, when it is available and "Entries added by
meaning" is above 0, to add entries close to the latest messages after the keyword matches.

Not built yet: `image-gen`. Dump tables that no addon owns (`memories` of the dump, `misc`, both
caches, `summaries`) are stored as raw rows, so a missing
or disabled addon never loses data and export stays lossless.

## Anatomy

    src/addons/<id>/index.ts   AddonModule: manifest and register(context) returning hooks
    src/addons/<id>/ui.tsx     optional: exports registerUi(ui) to fill UI slots

Types are in `src/main/addons/api.ts` (main side) and `src/shared/addonUi.ts` (UI slots).

## Hooks

Each hook call is wrapped. An addon that throws is reported in Settings and skipped for that
call; chat keeps working.

- `promptSections(context)`: extra text for the prompt. `position` is `system` (joined into the
  system message), `beforeLast` (a system note before the newest message) or `atDepth` (a system
  note `depth` messages from the end of the chat: 1 is before the newest message, 0 after it).
  Lower `priority` comes first. The user can turn a section off or move it in Settings, under Prompt,
  by its `id`: add a line for yours to `KNOWN_PARTS` in `src/shared/promptLayout.ts` so it is listed there
  and named in the context view.
- `transformHistory(context, history)`: drop or rewrite messages before the fit. Runs in addon order.
- `contextFit(context, history, budgetTokens)`: choose which messages fit. The first enabled addon
  that provides it decides.
- `beforeGenerate({ threadId, messageId })`: runs before a reply is written, and not when the context is only counted. For slow or
  outside work whose result `promptSections` then adds. Throw `StopReply` to drop the reply and show the message.
- `displayText(message)`: text to show in place of a stored message, or null. Called for every listed message, so it only reads
  what is already there.
- `afterGenerate(event)`: runs after a reply is saved. Record what was used, queue jobs.

## Context

`register(context)` receives:

- `store`: the library (characters, threads, messages, raw rows for tables no addon owns).
- `settings.get(defaults)` and `settings.set(patch)`: per-addon settings, merged over defaults.
- `llm.chat(role, messages)`, `llm.embed(model, input)`, `llm.contextTokens()`: `role` is `main` or
  `background`, the latter using the background model from Settings when one is set.
- `jobs.enqueue({ key, label, run })`: a serial queue shared by all addons. A job whose key is
  already queued or running is not added again.
- `commands.register({ name, usage, help, bare, run })`: a slash command for the message box. `run(args, { threadId, pipe })` returns the
  text piped to the next command. `bare` lets it run with nothing after its name. A name the app already has is ignored.
- `tools.register({ name, description, parameters, sideEffect, run })`: a tool the model can call in chats with tools on
  (see below). `parameters` is a JSON schema, `run(args, { threadId, characterId, signal })` returns the result as text.
- `ipc.handle(verb, fn)`: reachable from the UI as `api.addons.call(id, verb, args)`.
- `services.provide(name, impl)` and `services.use(name)`: how one addon serves another with objects and methods.
  Look a service up when it is used, not at register time, because the providing addon may start later.
- `addons.available(id)` and `addons.call(id, verb, args)`: run another enabled addon's `ipc.handle` handler.
- `events.emit(name, payload)` and `events.on(fullName, listener)`: events between addons. `emit` prefixes the
  sender, so `memories` emitting `written` is heard as `memories:written`. The core emits `core:reply` (a
  `GenerationEvent`) after every saved reply. Every event also reaches the UI. A throwing listener is logged
  and does not stop the others.
- The `embeddings` service (`services.use('embeddings')`): `available()`, `model()`, `embed(texts)`, `search(query, { sources, chatId, itemIds, limit, min, keywords })`,
  `indexed(source)`, `indexedItems(source)` and `requestSync(scope?)`. It is pluggable in two ways:
  `registerBackend({ id, label, model, available, embed })` offers another way to make vectors (selected in Settings), and
  `registerSource({ id, label, perChat?, items(scope?), read(ids) })` offers text to index in the source's own format. The index keeps
  the hash of each chunk and the backend and model that made its vector, so a changed text or model shows as stale.
  The core emits `core:imported` after an import or a branch, which starts a sync.
- `llm.transcribe(model, audio, mime)` and `llm.synthesize(model, voice, text)`: `/audio/transcriptions` and `/audio/speech` of the configured server.
- `migrate(statements)`: SQL for addon-owned tables named `a_<id>_*`, applied once per list position.
- `notify.threadChanged(threadId)`: tells the open chat to reload.

## Tools

A chat with tools on sends the registered tools with its character and narrator replies (not `/gen`, not messages
written for the user, not Continue) in the OpenAI `tools` format. The calls the model makes are run, the results are sent
back and the reply goes on, for at most 5 rounds (8 calls each). Results are cut at 4000 characters and kept with that
version of the message.

The arguments come from the model, so `run` must check them. Set `sideEffect: true` for anything that changes data or
reaches outside: the user is then asked before every call, and the call is refused when nobody can be asked. A thrown
error goes back to the model as the result. The text-completion mode cannot use tools.

## Manifest

`id`, `name`, `description`, `version`, `apiVersion: 1`, `defaultEnabled`, optional `requires`
(addon ids, started first; an addon whose requirement is missing or disabled is unavailable) and
`canDisable: false` for addons the app cannot work without.

## UI slots

`ui.slot(name, Component)` inside `registerUi`:

- `settings.section`: controls on the addon's own page in the Settings dialog (a page appears while the addon is on). Numbers go in `src/renderer/settings/addonLimits.ts` instead, one line per addon, and appear under "Limits" on the same page.
- `thread.panel`: a panel beside the open chat. Props: `threadId`, `refreshKey` (changes after every chat update).

- `message.actions`: buttons on each message. Props: `message`, `text` (as shown).
- `character.fields`: fields in the character dialog. Prop: `characterId` (null until saved). Keep the value in the addon's own settings, keyed by id.
- `chat.side`: a column beside the messages that needs no button to open. Props: `threadId`, `refreshKey`. Render nothing when there is nothing to show.
- `composer.actions`: buttons by the send buttons. Props: `threadId`, `insertText(text)`.

`registerUi(ui)` also gives the UI side the same two ways to reach others:

- `ui.call(addonId, verb, args)`: the main-side handlers of any addon.
- `ui.events.on(name, listener)` returns an unsubscribe function; `ui.events.emit(name, payload)` sends `<addon id>:<name>`.
  Events from the main side arrive with their full name, including `core:reply`. The app emits `ui:thread-opened` with `{ threadId }`.
- `ui.services.provide(name, impl)` and `ui.services.use(name)`: objects one UI part offers to another
  (for example `speech` offers `say(text, characterId)` and `stop()`). The registry is in `src/renderer/bus.ts`.

Components render only while their addon is enabled. They share the app's CSS variables (`--accent`,
`--border`, `--muted`) and the `.hint`, `.row`, `.error` classes.

## Writing one

1. Create `src/addons/<id>/index.ts` exporting an `AddonModule`.
2. Add it to `ADDONS` in `src/addons/index.ts`.
3. Keep decision logic in a separate file without Electron imports and cover it with vitest, as
   `summaries/logic.ts` and `lorebook/logic.ts` do.
4. Check that disabling it leaves chat working and its data intact in an export.
