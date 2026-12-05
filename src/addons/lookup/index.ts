import type { AddonContext, AddonModule } from '../../main/addons/api';
import { inTransaction } from '../../main/core/db';
import { MAX_INSTRUCTION } from './defaults';
import { ARCHIVIST_PROMPT, archivistRequest, downloadCover, fullText, type LoreDraft, parseEntries, search, suggestTriggers } from './logic';

const SUMMARY_CHARS = 900;
const MAX_TEXT = 4000;
const MAX_QUERY = 120;
const MAX_SOURCE_CHARS = 8000;
const RESERVED_TOKENS = 2800;
const OUTPUT_TOKENS = 2000;
const MAX_NAME = 80;
const MAX_ADD = 30;
const MAX_COVER_CHARS = 900_000;
const COVER_DATA_URL = /^data:image\/(jpeg|png|webp|gif);base64,[A-Za-z0-9+/=]+$/;
const MAX_SOURCE_SHOWN = 30_000;
const MIN_SOURCE_CHARS = 2000;
const DEFAULT_CONTEXT = 4096;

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

    context.ipc.handle('source', async (args) => {
      const { source, ref } = args as { source?: unknown; ref?: unknown };
      return { text: (await fullText(context.fetch, String(source), String(ref))).slice(0, MAX_SOURCE_SHOWN) };
    });

    context.ipc.handle('cover', async (args) => ({ dataUrl: await downloadCover(context.fetch, String((args as { url?: unknown }).url ?? '')) }));

    context.ipc.handle('distill', async (args) => {
      const { title, text, instruction } = args as { title?: unknown; text?: unknown; instruction?: unknown };
      const name = String(title ?? '').trim().slice(0, MAX_QUERY);
      const body = String(text ?? '').trim();
      if (!name) throw new Error('No title');
      if (!body) throw new Error('The source text is empty');
      const contextTokens = (await context.llm.contextTokens().catch(() => 0)) || DEFAULT_CONTEXT;
      const limit = Math.min(Math.max((contextTokens - RESERVED_TOKENS) * 3, MIN_SOURCE_CHARS), MAX_SOURCE_CHARS);
      const sent = body.slice(0, limit);
      const reply = await context.llm.chat('background', [{ role: 'system', content: ARCHIVIST_PROMPT }, { role: 'user', content: archivistRequest(sent, String(instruction ?? '').slice(0, MAX_INSTRUCTION)) }], { temperature: 0.2, maxTokens: OUTPUT_TOKENS });
      const entries = parseEntries(reply).map((entry) => (entry.alwaysActive && /series overview/i.test(entry.name) ? { ...entry, name: `${name} overview` } : entry));
      if (!entries.length) throw new Error('The model did not return usable entries. Try again, or turn thinking off in Settings.');
      return { entries, sentChars: sent.length, totalChars: body.length };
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
      return { ids };
    });

    return {};
  },
};
