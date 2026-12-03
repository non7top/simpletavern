# simpletavern

Status: draft. Nothing is built yet; see [project.md](project.md) for the brief and
[DESIGN.md](DESIGN.md) for the plan.

A small desktop chat app for local LLMs that opens Perchance AI character chat
backups (the Dexie JSON dumps the Perchance page exports) and keeps going with them
against an OpenAI-compatible local server such as LM Studio.

Goals, in short:

- Open a Perchance dump: characters, threads, messages (with swipes), lorebooks.
- Chat with a local model, streaming, with a sliding context window.
- Summaries, lorebook triggers and memories, like the Perchance page has.
- Export back to the same dump format so the data is never locked in.
- Everything local: one library folder holding a SQLite file.

Planned stack, the same as the author's PromptLoom app: Electron, React,
electron-vite, electron-builder, Node's built-in `node:sqlite`. Development runs in
Docker through a Makefile; on Windows `npm start` runs it directly.

## Development

Everything runs in containers; the only host requirements are Docker and make.

    make install    # npm ci into a volume (make lock after changing package.json)
    make check      # biome lint and tsc
    make start      # run the app; needs an X server (WSLg works)
    make smoke      # start the built app under Xvfb and exercise the URL bar and F12
    make win        # Windows installer into dist/ (Wine)

The first build is an Electron window with a URL bar over the Perchance chat page.
F12 or Ctrl+Shift+I opens the dev console for the page, Ctrl+L focuses the URL bar.
Pull requests build the Windows installer in CI and comment a download link.
