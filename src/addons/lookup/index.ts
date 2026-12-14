import { limitOr, LOOKUP_LIMIT_DEFAULTS, LOOKUP_LIMIT_FIELDS } from '../../shared/limits';
import type { AddonContext, AddonModule } from '../../main/addons/api';
import { inTransaction } from '../../main/core/db';
import { MAX_INSTRUCTION } from './defaults';
import { ARCHIVIST_PROMPT, archivistRequest, downloadCover, fullText, type LoreDraft, parseEntries, search, suggestTriggers } from './logic';

const SUMMARY_CHARS = 900;
const MAX_TEXT = 4000;
const MAX_QUERY = 120;
const PROMPT_TOKENS = 800;
const MAX_NAME = 80;
const MAX_ADD = 30;
const MAX_COVER_CHARS = 900_000;
const COVER_DATA_URL = /^data:image\/(jpeg|png|webp|gif);base64,[A-Za-z0-9+/=]+$/;
const MIN_SOURCE_CHARS = 2000;
const DEFAULT_CONTEXT = 4096;
const PROGRESS_INTERVAL_MS = 400;

export const DEFAULTS = LOOKUP_LIMIT_DEFAULTS;

const field = (key: string) => LOOKUP_LIMIT_FIELDS.find((candidate) => candidate.key === key);

export const lookup: AddonModule = {
  manifest: {
    id: 'lookup',
    name: 'Lore lookup',
    description: 'A panel that searches Wikipedia and AniList for a title and adds the chosen result to the chat\'s lorebook. The search words are sent to those sites only when you press Search.',
    version: '1.0.0',
    apiVersion: 1,
    requires: ['lorebook'],
    defaultEnabled: true,
  },
  register(context: AddonContext) {
    context.ipc.handle('search', async (args) => {
      const query = String((args as { query?: unknown }).query ?? '').trim().slice(0, MAX_QUERY);
      if (query.length < 2) throw new Error('Type at least two characters to search');
      return search(context.fetch, query, SUMMARY_CHARS);
    });

    // What one write can read and send back: the settings, cut down to what the loaded context can hold.
    const budget = async () => {
      const contextTokens = (await context.llm.contextTokens().catch(() => 0)) || DEFAULT_CONTEXT;
      const settings = context.settings.get(DEFAULTS);
      const outputTokens = Math.min(limitOr(settings.entryTokens, DEFAULTS.entryTokens, field('entryTokens')), Math.floor(contextTokens / 2));
      const wanted = limitOr(settings.sourceSentChars, DEFAULTS.sourceSentChars, field('sourceSentChars'));
      const readChars = Math.min(Math.max((contextTokens - PROMPT_TOKENS - outputTokens) * 3, MIN_SOURCE_CHARS), wanted);
      return { contextTokens, outputTokens, readChars };
    };

    context.ipc.handle('source', async (args) => {
      const { source, ref } = args as { source?: unknown; ref?: unknown };
      const shown = limitOr(context.settings.get(DEFAULTS).sourceShownChars, DEFAULTS.sourceShownChars, field('sourceShownChars'));
      const full = await fullText(context.fetch, String(source), String(ref));
      return { text: full.slice(0, shown), totalChars: full.length, ...(await budget()) };
    });

    context.ipc.handle('cover', async (args) => ({ dataUrl: await downloadCover(context.fetch, String((args as { url?: unknown }).url ?? '')) }));

    context.ipc.handle('distill', async (args) => {
      const { title, text, instruction, progressKey } = args as { title?: unknown; text?: unknown; instruction?: unknown; progressKey?: unknown };
      const name = String(title ?? '').trim().slice(0, MAX_QUERY);
      const body = String(text ?? '').trim();
      if (!name) throw new Error('No title');
      if (!body) throw new Error('The source text is empty');
      const { contextTokens, outputTokens, readChars } = await budget();
      const sent = body.slice(0, readChars);
      let lastSent = 0;
      const onProgress =
        typeof progressKey === 'string' && progressKey
          ? (progress: { reasoning: string; text: string }) => {
              if (Date.now() - lastSent < PROGRESS_INTERVAL_MS) return;
              lastSent = Date.now();
              context.notify.progress(progressKey, progress);
            }
          : undefined;
      const reply = await context.llm.chat('background', [{ role: 'system', content: ARCHIVIST_PROMPT }, { role: 'user', content: archivistRequest(sent, String(instruction ?? '').slice(0, MAX_INSTRUCTION)) }], { temperature: 0.2, maxTokens: outputTokens, onProgress });
      const entries = parseEntries(reply).map((entry) => (entry.alwaysActive && /^(?:series |subject )?overview$/i.test(entry.name.trim()) ? { ...entry, name: `${name} overview` } : entry));
      if (!entries.length) throw new Error('The model did not return usable entries. The reply may have been cut off: raise "Tokens for writing the entries" in Settings, Limits, or turn thinking off.');
      return { entries, sentChars: sent.length, totalChars: body.length, contextTokens, outputTokens, readChars };
    });

    context.ipc.handle('add', (args) => {
      const { threadId, entries, cover } = args as { threadId?: unknown; entries?: unknown; cover?: unknown };
      const thread = context.store.getThread(Number(threadId));
      if (!thread) throw new Error('Thread not found');
      const drafts = (Array.isArray(entries) ? entries : []).slice(0, MAX_ADD).flatMap((item) => {
        const entry = (item && typeof item === 'object' ? item : {}) as Partial<LoreDraft>;
        const name = String(entry.name ?? '').trim().slice(0, MAX_NAME);
        const content = String(entry.content ?? '').trim().slice(0, MAX_TEXT);
        if (!content) return [];
        const keywords = suggestTriggers(...(Array.isArray(entry.keywords) ? entry.keywords.map((keyword) => String(keyword).slice(0, 80)) : []));
        return [{ text: name && !content.toLowerCase().startsWith(name.toLowerCase()) ? `${name}: ${content}` : content, triggers: entry.alwaysActive === true ? [] : keywords }];
      });
      if (!drafts.length) throw new Error('There is nothing to add');
      const image = typeof cover === 'string' && cover ? cover : '';
      if (image && (!COVER_DATA_URL.test(image) || image.length > MAX_COVER_CHARS)) throw new Error('The cover image is not valid');
      const ids = inTransaction(context.store.db, () => {
        let next = context.store.rawRows('lore').reduce((max, { row }) => Math.max(max, Number(row.id) || 0), 0);
        return drafts.map((draft, index) => {
          next += 1;
          const row: Record<string, unknown> = { id: next, bookId: thread.loreBookId, bookUrl: '', text: draft.text, triggers: draft.triggers, embeddings: {}, $types: { triggers: 'arrayNonindexKeys' } };
          if (image && index === 0) row.cover = { dataUrl: image };
          context.store.insertRawRow('lore', row);
          return next;
        });
      });
      context.notify.threadChanged(thread.id);
      return { ids };
    });

    return {};
  },
};
