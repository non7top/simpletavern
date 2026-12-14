# Changelog

## 0.1.0 (2026-12-14)


### Features

* add chat app with addons, streaming chat and lossless import and export ([1b69255](https://github.com/non7top/simpletavern/commit/1b69255eb235562be19ea3c283eb491ddd90ff5c))
* add Electron app with a URL bar over the Perchance chat page ([68603d0](https://github.com/non7top/simpletavern/commit/68603d0ea389023c3553ab5000d9b57f71a0f80e))
* **addons:** add addon host with context window, summaries and lorebook addons ([b011469](https://github.com/non7top/simpletavern/commit/b01146977a59decb39cb4a0597a4520844e58afb))
* **characters:** add a max tokens field for description generation and save the AI ideas and prompts in the character card ([07e9451](https://github.com/non7top/simpletavern/commit/07e9451467649525a9d96d5dd1d2b59310fc6003))
* **characters:** adopt structured description template with 5 examples ([9cde25c](https://github.com/non7top/simpletavern/commit/9cde25c04bf4e0c2123c7ca48804e0a362166e24))
* **characters:** edit the full character form and keep the user persona per chat ([7b4b879](https://github.com/non7top/simpletavern/commit/7b4b8792f2f6a1858c6172ce2ca57ca7d8e50903))
* **characters:** generate avatar image with AI in character creator ([abcc19b](https://github.com/non7top/simpletavern/commit/abcc19b9a3a3abea9f0a28a1181e7baeffb7d462))
* **characters:** generate role description with AI in character creator ([622e23d](https://github.com/non7top/simpletavern/commit/622e23ddc4dfabf48a3bb27a3c40501ec58bca0d))
* **characters:** generate role description with AI in character creator ([52a66f8](https://github.com/non7top/simpletavern/commit/52a66f8bc306cd818be9eae2329d23f5db009ee9))
* **characters:** import a character from a Perchance share link ([b1704d4](https://github.com/non7top/simpletavern/commit/b1704d4cc4715b7835ea6619fe5fea7843d57910))
* **characters:** paste an image with Ctrl+V into the avatar fields ([1ccfd35](https://github.com/non7top/simpletavern/commit/1ccfd354443c76f7472a52ddcd351663841cee78))
* **characters:** show editable prefilled prompt for AI description ([647e17c](https://github.com/non7top/simpletavern/commit/647e17c2ba41d17a0e0cb8de94996a0170466594))
* **characters:** store generated description headings with the char placeholder ([f2e6d19](https://github.com/non7top/simpletavern/commit/f2e6d1924be21d20c6f2732f63c8c8473bcddcb5))
* **chat:** add chat options for the user's name and story, reminders and more characters ([0f71ceb](https://github.com/non7top/simpletavern/commit/0f71cebba3e18abf2c5509f50d2f6372083788fa))
* **chat:** record the messages each reply was written from ([68a69fe](https://github.com/non7top/simpletavern/commit/68a69fe4d80d6a19c7a6a42e75555cb42ced4054))
* **chat:** show model thinking and write user and narrator messages from a transcript ([8222eeb](https://github.com/non7top/simpletavern/commit/8222eeb1985464c1b236f3e4e1c0fb72e8cdd5f0))
* **chat:** show the b, i, u, br and span tags that Perchance cards use in messages ([ac779c6](https://github.com/non7top/simpletavern/commit/ac779c6ebe2b67576042809f22949fafc3d2f948))
* **chat:** show token speed and model size, record how each reply was written ([6bca7cf](https://github.com/non7top/simpletavern/commit/6bca7cf9355bc740ce06561076e6c92206fa7b46))
* **chat:** show token speed and model size, record how each reply was written ([4520d76](https://github.com/non7top/simpletavern/commit/4520d768de276a7bb0863cb298dc4fe0022b4b28))
* **chat:** write as another character with /ai @Name#id and accept the short placeholder ([de251ba](https://github.com/non7top/simpletavern/commit/de251ba0b5c3af3d34ccef02b8dc6de28429d807))
* **core:** add library, dump engine, LLM client and prompt pipeline ([e4d3d12](https://github.com/non7top/simpletavern/commit/e4d3d12dd25aece9999738b98bc370778f359392))
* **images:** draw image prompts in messages with SwarmUI ([7dfddcf](https://github.com/non7top/simpletavern/commit/7dfddcfbf100416a5ece32713fd9456951f6f517))
* **library:** list the chats of all characters ([682a5cd](https://github.com/non7top/simpletavern/commit/682a5cdc911a7b898aa3226035a9ecc02bca2f23))
* **lorebook:** add a Lore lookup tool that writes lore entries from Wikipedia and AniList ([8155b89](https://github.com/non7top/simpletavern/commit/8155b89eaccd1d0a05cae47dc5babbdfe2ac8a9c))
* **lorebook:** add a Lore lookup tool that writes lore entries from Wikipedia and AniList ([5edba7c](https://github.com/non7top/simpletavern/commit/5edba7cc6fd39f8167c78b5f689b991d8c95dbc1))
* **perchance:** add Show in folder button for captured trace ([dbcd0ce](https://github.com/non7top/simpletavern/commit/dbcd0ce1fa287f8dbf5fa3db8858cadd01a2c574))
* **replay:** replay a chat against other models in the app and with make replay, export it to JSON, capture Perchance requests ([19e194f](https://github.com/non7top/simpletavern/commit/19e194f339b6e77d23fcfe827230c107d176e8d6))
* **ui:** add chat window with sidebar, streaming chat, swipes and dialogs ([91841ce](https://github.com/non7top/simpletavern/commit/91841ce67e169c0a97aea0013228d86c4d15b341))
* **ui:** add Impersonate button, default button choice and Enter / Ctrl+Enter / Shift+Enter keys ([a096f25](https://github.com/non7top/simpletavern/commit/a096f25e2f513bf43e0bfa9612105ba69d75d443))
* **ui:** compact shortcut badges like the Perchance chat ([d0a2d94](https://github.com/non7top/simpletavern/commit/d0a2d94d85c33baf49e1e60b0667aa5c158b5132))
* **ui:** edit shortcuts with auto-reply, pick an image prompt style per model, add a Lore sidebar tab and a Settings menu entry ([675af9b](https://github.com/non7top/simpletavern/commit/675af9b6711cd1cdba3849ea30c784f1ed339a50))
* **ui:** open a character in the main panel with a Go to chats button, and rename chats with a dialog ([2cde280](https://github.com/non7top/simpletavern/commit/2cde280199ea39a228f0e0cb75684b9fa0a6a607))
* **ui:** rename chats inline and draw small avatars at the screen's pixel size ([60b7e43](https://github.com/non7top/simpletavern/commit/60b7e4331d47da58508866656d5011a1eff2934b))
* **ui:** select the template placeholder and keep the button menu inside the window ([690c097](https://github.com/non7top/simpletavern/commit/690c0978973b5f19359db46c8b26d0f9ebbcc674))
* **ui:** show characters and chats as cards like the Perchance thread list ([d0b2e3c](https://github.com/non7top/simpletavern/commit/d0b2e3c6364fe796de79194235957ad5c4537b18))
* **ui:** show Perchance generated images stored in customData.__savedImages ([28c26c7](https://github.com/non7top/simpletavern/commit/28c26c7a3b09898c99e536beb56ff2a8ca972140))
* **ui:** show what the character used for a message, like the Perchance brain button ([e2a0cfe](https://github.com/non7top/simpletavern/commit/e2a0cfe5d63d9154989468ea4f6e1ddc9315102b))
* **ui:** split the sidebar into Characters and Chats tabs ([ab2e8f2](https://github.com/non7top/simpletavern/commit/ab2e8f25e324a38259acb344a421a74cf49969c9))
* **ui:** two-click shortcut badges and F1-F10 keys ([8406c58](https://github.com/non7top/simpletavern/commit/8406c583ea22e5b470ea14679b5af1cbf9ac2131))


### Bug Fixes

* **characters:** stop description and avatar prompt generation from being cut off at the token limit ([dbd0531](https://github.com/non7top/simpletavern/commit/dbd0531ebe6dc4f153f29c86b03f186b05ff3fe7))
* **characters:** stop generated descriptions from being cut off, and add link import, chat options and inline editing ([b79a823](https://github.com/non7top/simpletavern/commit/b79a823b2a1cc82666223b7f3b198ae9b6aff15d))
* **chat:** anchor the speaker of user and narrator messages, auto-reply after /user and keep the prompt used ([6feb350](https://github.com/non7top/simpletavern/commit/6feb350502d437372e8f2bfd1ffbeb37151aa25d))
* **chat:** anchor the speaker, auto-reply after /user, and replay chats against other models ([1846b8b](https://github.com/non7top/simpletavern/commit/1846b8bc28929fa92dbead5ebe57d5252b32a302))
* **e2e:** use ports that do not clash with an app on the shared WSL localhost ([52886a1](https://github.com/non7top/simpletavern/commit/52886a147a13f943e2130e9a86e82a6a49df6d9a))
* **prompts:** replace em-dashes in writing preset with spaced hyphens ([2d3dc2a](https://github.com/non7top/simpletavern/commit/2d3dc2aa1a3d98d9023cd34046baefd6cbc05807))
* **prompts:** replace em-dashes in writing preset with spaced hyphens ([1544367](https://github.com/non7top/simpletavern/commit/1544367a023ddee34f20544ae392258235b87a78))
* **release:** start at 0.1.0 instead of the 1.0.0 release-please picks for a repo with no tags ([78cf3ab](https://github.com/non7top/simpletavern/commit/78cf3ab23ca149ba686764878734ddbf680a485a))
* **storage:** open unusable libraries safely and show writes that failed ([f00bdb1](https://github.com/non7top/simpletavern/commit/f00bdb174c1367d16817a148570776d9da6ba2e0))
* **ui:** a badge click sends only while the box holds its template; bare /nar is a plain message ([5b6fa7e](https://github.com/non7top/simpletavern/commit/5b6fa7e48fd6af2550cbd5914fe0345f0c3124f5))
* **ui:** crop avatars from the top so tall images keep the face ([5cfc029](https://github.com/non7top/simpletavern/commit/5cfc02986657fd3eee5a49fafa06fcdfa53239e1))
* **ui:** halve and sharpen small avatars on low-density screens ([0662f74](https://github.com/non7top/simpletavern/commit/0662f74fe990531f8ff1815ccfab9fb907194c27))
* **ui:** highlight the whole selected character row and check the Characters tab in e2e ([3b9b69f](https://github.com/non7top/simpletavern/commit/3b9b69f9e16de1645c0dbcb57e4cf547231824e4))


### Dependencies

* bump node from 24-bookworm to 26-bookworm ([18b654a](https://github.com/non7top/simpletavern/commit/18b654a73f635f82a881102f6a1e3006400905d7))
* bump sigstore/cosign-installer ([eb27bd9](https://github.com/non7top/simpletavern/commit/eb27bd95b9e8e467f9e86517e0a0e5751cb6bf03))
