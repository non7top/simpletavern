# simpletavern

A desktop chat app for local LLMs that opens Perchance AI character chat backups (the
Dexie JSON dumps the Perchance page exports) and keeps going with them against an
OpenAI-compatible local server such as LM Studio.

- Connection types per profile: OpenAI compatible, Anthropic, Google Gemini, KoboldCpp and AI Horde (Settings, Model server).
- Import a Perchance export (`.json` or `.json.gz`): characters, chats, messages with swipes.
- Chat with streaming replies. `/ai`, `/user` and `/nar` write one message with an optional instruction.
- Two composer buttons: Send, and Impersonate (the model writes your next message; typed text is the instruction). Right-click a button to make it the default. Enter runs the default, Ctrl+Enter the other one, Shift+Enter adds a line.
- Personas: Settings has a library of who you are (name, description, reminder, avatar). A chat picks one in Chat options, else the one locked to its character, else the default. Any character can also be your persona by reference, so edits to the character carry over. The chat's own text still wins.
- Shortcut badges under the chat: the first click brings the template (for example `/ai @Chloe#1 <optional instruction>`) into the box, using the same badge again sends it. F1 to F10 act as the first ten badges.
- Character library: tags (typed in the character, or read from a card), favorites (the star, always listed first), sort by recent chat, name or newest, a tag filter, and Select for bulk tag, favorite, export to a folder of PNG cards, duplicate (a copy without chats; lore books are shared) or delete. The alternate greetings of an imported card are swipes of the first message in a new chat, and the card's creator, version and notes show in the character editor.
- Start new chat (Chats tab): with a character or with the narrator only, and optionally Disable user (the prompt never mentions you; your text is only an instruction to the narrator) or Disable character (the narrator answers your messages and characters write only for their buttons or /ai). Both are also in Chat options.
- Chat files: the Chats tab search also lists the messages that have the text and jumps to them, the list sorts by date, character or size and filters by character, Export chat in the chat header saves plain text, Markdown or a SillyTavern `.jsonl` file, and Import chat reads a SillyTavern `.jsonl` into a character.
- Appearance (Settings): Light, Dark, Midnight and Sepia themes, editable colors saved as theme files in the library's `themes` folder, bubble, flat or document messages, font, chat width, avatar shape and size, and custom CSS. Custom CSS with a web address is not applied unless you allow it, and View, Turn off custom CSS undoes one that hides the controls.
- Slash commands: besides `/ai`, `/user`, `/nar` and `/image` there are `/sendas`, `/continue`, `/trigger`, `/gen`, `/echo`, `/setvar`, `/getvar` and `/help`, joined with `|` to pass a result on. `/if`, `/while` and `/times` run `{: blocks :}` of commands, see [docs/SCRIPTS.md](docs/SCRIPTS.md). Settings, Commands has quick reply sets (buttons for every chat or for one character) and rebindable hotkeys.
- Web search (addon, off by default): `/search`, the Web button or a trigger phrase searches your SearXNG server or Brave Search with your key, and the top results go into the prompt for that reply. The panel shows what was sent.
- Image attachments: attach or paste pictures to a message. They go to the chat model if it reads images, or the background model captions them and the text goes instead. Each picture can be left out of later prompts or removed.
- Translation (addon, off by default): replies are shown in your language while the chat stays as the model wrote it, and your messages can be translated before the model reads them. Uses the background model or your LibreTranslate server.
- Objective (addon, off by default): give a chat a goal, and the model works through it one task at a time, ticking each off as the story reaches it. Edit, tick and reorder the tasks in the panel.
- Group chats: add characters in Chat options, then pick who answers: manual (as before), natural (the character named in the last message, else by each one's chance to speak) or list order. Members can be muted, and "Auto turns" lets them keep talking for N messages (the Auto button starts it without a message from you, Stop ends it). The settings are stored with the chat, so branches keep them.
- Sampling (Settings, Sampling): top p/k, min p, penalties, seed, Mirostat, CFG scale with a negative prompt, logit bias and banned strings, saved as presets and overridable per character. Only filled fields are sent, and each box's hint says which servers read it.
- Regex scripts (Settings, Regex): find and replace on what you send, what the model writes, what is shown or what goes into the prompt, limited by message depth, role and the chat's character, with a test box and JSON import and export (SillyTavern script files are read too). A pattern that runs longer than 100 ms is stopped.
- Tools (function calling): turn it on per chat in Chat options and the model can roll dice, read and set chat variables and search the lore while it writes a character or narrator reply. The message lists what ran, you are asked before a tool changes anything, and Stop ends it. Needs the chat mode and a model and server that support tool calls.
- Ambient music (off by default): a character's scene music (web addresses or local file paths, one per line) plays in its chats after you press Music, with volume, mute, a playlist and an option to stop when the window loses focus.
- Swipes: retry adds a version to the newest reply; arrows switch between versions.
- Export back to the same format. The export of an imported file is byte-identical until you change something.
- Expressions (addon): add a picture per mood in the character dialog and the one that fits the newest reply shows beside the chat, chosen by the background model or by words in the reply. A video URL as chat background plays muted.
- Addons for everything beyond the core: sliding context window, summaries, lorebook. See [docs/ADDONS.md](docs/ADDONS.md).
- Everything local: one library folder holding a SQLite file. It is checked on start, backed up daily (last 7) and before a replacing import or a schema update (`backups/` in the library folder), and opens read-only when the folder cannot be written. A write that fails (disk full, permissions) is listed in a banner with a retry, and a reply that could not be saved stays on screen marked "not saved".

First run: an Assistant character (editable, removable) has a chat ready, and a panel asks for the server
address (LM Studio is `http://localhost:1234/v1`) and model (empty uses the loaded one) and tests them.

Stack: Electron, React, electron-vite, `node:sqlite`, vitest, biome. See [DESIGN.md](DESIGN.md) for the plan.

## Install

Windows x86-64 and Linux x86-64 (macOS is not built yet). Download from the [releases page](https://github.com/non7top/simpletavern/releases).

On Linux take `simpletavern-<version>.AppImage` (make it executable and run it) or `simpletavern-<version>.deb` (`sudo apt install ./simpletavern-<version>.deb`).

On Windows download `simpletavern-Setup-<version>.exe` and run it, or install without a window:

```sh
simpletavern-Setup-<version>.exe /S
simpletavern-Setup-<version>.exe /S /D=C:\Tools\simpletavern
```

The installer is per-user (no admin rights needed). `/S` is silent, `/D=` sets the folder and must be the last argument, without quotes. To remove it silently run `Uninstall simpletavern.exe /S` from the install folder.

Check a download with GitHub's attestation, using a `gh` that is logged in:

```sh
gh attestation verify simpletavern-Setup-<version>.exe --repo non7top/simpletavern
gh attestation verify simpletavern-<version>.AppImage --repo non7top/simpletavern
```

Each release also lists `SHA256SUMS` (Windows) and `SHA256SUMS-linux`, and has a keyless cosign `.cosign.bundle` next to each installer, package and checksum file.

## Development

Everything runs in containers; the only host requirements are Docker and make.

    make install    # npm ci into a volume (make lock after changing package.json)
    make check      # biome lint, tsc and vitest
    make start      # run the app; needs an X server (WSLg works)
    make e2e        # drive the built app against a model server on the host's localhost:1234
    make replay     # replay replay/chats/*.json against local models (REPLAY_MODELS=a,b|all, REPLAY_RUNS=n) into out/replay/; the chat header's Export replay button writes such a file
    make smoke      # exercise the Perchance reference window and F12
    make ui         # open Settings in the built app under Xvfb and save a screenshot of each page named in PAGES="Sampling Prompt" into out/ui/
    make storage    # start the built app on read-only, damaged and missing library folders
    make win        # Windows installer into dist/ (Wine)
    make linux      # Linux AppImage and deb into dist/

`make e2e` takes `E2E_MODEL=<model key>` and `DUMP_FILE=<path to an export>`; with a dump it also
imports it and checks that the export is byte-identical.

The Perchance chat page stays available as a reference window (View menu, or
`SIMPLETAVERN_OPEN_PERCHANCE=1`). F12 or Ctrl+Shift+I opens the dev console for the focused window.
Pull requests build the Windows installer and the Linux AppImage in CI and comment download links.
