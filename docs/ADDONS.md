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
| `lorebook` | Reads the dump's `lore` rows. Adds an entry when one of its triggers appears in the last few messages; an entry without triggers is always added. |
| `embeddings` | Embeds text with a model on the configured server (`POST /v1/embeddings`) and caches the vectors in `a_embeddings_cache`. Offers the `embeddings` service (`available()`, `model()`, `embed(texts)`). Does nothing until a model name is set in Settings. |
| `memories` | Requires `embeddings`. Writes short notes about the chat in the background with the background model (table `a_memories_notes`), and adds the ones closest in meaning to the latest messages to the prompt, within a token budget. Panel: list, write now, remove. |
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
  Lower `priority` comes first.
- `transformHistory(context, history)`: drop or rewrite messages before the fit. Runs in addon order.
- `contextFit(context, history, budgetTokens)`: choose which messages fit. The first enabled addon
  that provides it decides.
- `afterGenerate(event)`: runs after a reply is saved. Record what was used, queue jobs.

## Context

`register(context)` receives:

- `store`: the library (characters, threads, messages, raw rows for tables no addon owns).
- `settings.get(defaults)` and `settings.set(patch)`: per-addon settings, merged over defaults.
- `llm.chat(role, messages)`, `llm.embed(model, input)`, `llm.contextTokens()`: `role` is `main` or
  `background`, the latter using the background model from Settings when one is set.
- `jobs.enqueue({ key, label, run })`: a serial queue shared by all addons. A job whose key is
  already queued or running is not added again.
- `ipc.handle(verb, fn)`: reachable from the UI as `api.addons.call(id, verb, args)`.
- `services.provide(name, impl)` and `services.use(name)`: how one addon serves another.
- `migrate(statements)`: SQL for addon-owned tables named `a_<id>_*`, applied once per list position.
- `notify.threadChanged(threadId)`: tells the open chat to reload.

## Manifest

`id`, `name`, `description`, `version`, `apiVersion: 1`, `defaultEnabled`, optional `requires`
(addon ids, started first; an addon whose requirement is missing or disabled is unavailable) and
`canDisable: false` for addons the app cannot work without.

## UI slots

`ui.slot(name, Component)` inside `registerUi`:

- `settings.section`: controls inside the addon's block in the Settings dialog.
- `thread.panel`: a panel beside the open chat. Props: `threadId`, `refreshKey` (changes after every chat update).

Components render only while their addon is enabled. They share the app's CSS variables (`--accent`,
`--border`, `--muted`) and the `.hint`, `.row`, `.error` classes.

## Writing one

1. Create `src/addons/<id>/index.ts` exporting an `AddonModule`.
2. Add it to `ADDONS` in `src/addons/index.ts`.
3. Keep decision logic in a separate file without Electron imports and cover it with vitest, as
   `summaries/logic.ts` and `lorebook/logic.ts` do.
4. Check that disabling it leaves chat working and its data intact in an export.
