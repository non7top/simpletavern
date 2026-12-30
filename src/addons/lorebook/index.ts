import { limitOr, LOREBOOK_LIMIT_DEFAULTS } from '../../shared/limits';
import type { AddonModule, PromptSection } from '../../main/addons/api';
import { estimateTokens } from '../../main/core/tokens';
import type { EmbeddingService } from '../embeddings';
import { bookKey, cleanOptions, entriesForThread, isEligible, linkedBooks, type LoreEntry, parseLore, rankEntries, searchEntries, semanticEntries } from './logic';

export const DEFAULTS = LOREBOOK_LIMIT_DEFAULTS;
const SEMANTIC_MESSAGES = 3;
const SEMANTIC_QUERY_CHARS = 1500;
// Only this many entries are compared by meaning, so a huge lorebook does not become one huge request.
const SEMANTIC_POOL = 300;
const MAX_TEXT = 4000;
const MAX_TRIGGERS = 40;
const MAX_TRIGGER = 80;
const SEARCH_RESULTS = 5;

export const lorebook: AddonModule = {
  manifest: {
    id: 'lorebook',
    name: 'Lorebook',
    description: 'Adds lore entries to the prompt when their trigger words appear in the recent messages.',
    version: '1.0.0',
    apiVersion: 1,
    defaultEnabled: true,
  },
  register(context) {
    const entries = () => context.store.rawRows('lore').flatMap(({ row }) => parseLore(row) ?? []);
    const used = new Map<number, number[]>();

    const bookTitles = () => {
      const titles = new Map<number, string[]>();
      for (const summary of context.store.listAllThreads()) {
        const thread = context.store.getThread(summary.id);
        if (thread) titles.set(thread.loreBookId, [...(titles.get(thread.loreBookId) ?? []), summary.name]);
      }
      return titles;
    };
    const cleanTriggers = (value: unknown): string[] =>
      (Array.isArray(value) ? value : []).flatMap((item) => (typeof item === 'string' && item.trim() ? [item.trim().slice(0, MAX_TRIGGER)] : [])).slice(0, MAX_TRIGGERS);

    const embeddings = () => context.services.use<EmbeddingService>('embeddings');
    // The lorebook keeps its entries in its own rows; the index reads them back through this source.
    const loreItems = (rows: LoreEntry[]) => rows.map((entry) => ({ id: String(entry.id), chatId: null, title: entry.text.slice(0, 60), text: entry.text }));
    embeddings()?.registerSource({
      id: 'lore',
      label: 'Lore entries',
      items: () => loreItems(entries()),
      read: (ids) => loreItems(entries().filter((entry) => ids.includes(String(entry.id)))),
    });
    const lorePassed = () => embeddings()?.requestSync();

    // Entries close in meaning to the latest messages: from the index when it holds these entries, else by embedding them now.
    // A failing embedding server never costs the keyword entries.
    const similarEntries = async (candidates: LoreEntry[], messages: string[], limit: number, min: number): Promise<LoreEntry[]> => {
      const service = embeddings();
      if (limit < 1 || !service?.available()) return [];
      const query = messages
        .filter((message) => (message ?? '').trim() !== '')
        .slice(-SEMANTIC_MESSAGES)
        .join('\n')
        .slice(-SEMANTIC_QUERY_CHARS);
      if (!query || !candidates.length) return [];
      try {
        if (service.indexed('lore') > 0) {
          const byId = new Map(candidates.map((entry) => [String(entry.id), entry]));
          const hits = await service.search(query, { sources: ['lore'], itemIds: [...byId.keys()], limit, min });
          return hits.flatMap((hit) => byId.get(hit.itemId) ?? []);
        }
        const pool = candidates.slice(0, SEMANTIC_POOL);
        const [queryVector, ...vectors] = await service.embed([query, ...pool.map((entry) => entry.text)]);
        return semanticEntries(pool, vectors, queryVector, { limit, min });
      } catch (failure) {
        context.log(`Lore search by meaning failed: ${failure instanceof Error ? failure.message : String(failure)}`);
        return [];
      }
    };

    context.tools.register({
      name: 'search_lore',
      description: 'Search the lore entries of this chat for facts about a person, place or thing.',
      parameters: { type: 'object', properties: { query: { type: 'string', description: 'What to look for' } }, required: ['query'] },
      run: async ({ query }, { threadId, characterId }) => {
        const wanted = typeof query === 'string' ? query.trim().slice(0, SEMANTIC_QUERY_CHARS) : '';
        if (!wanted) throw new Error('Say what to search for');
        const thread = context.store.getThread(threadId);
        const character = context.store.getCharacter(characterId);
        if (!thread || !character) throw new Error('Thread not found');
        const settings = context.settings.get(DEFAULTS);
        const available = entriesForThread(entries(), thread, character);
        const byWords = searchEntries(available, wanted);
        const byMeaning = await similarEntries(
          available.filter((entry) => !entry.options.disabled && !byWords.includes(entry)),
          [wanted],
          limitOr(settings.semanticEntries, DEFAULTS.semanticEntries),
          limitOr(settings.semanticMin, DEFAULTS.semanticMin),
        );
        const found = [...byWords, ...byMeaning].slice(0, SEARCH_RESULTS);
        return found.length ? found.map((entry) => `- ${entry.text}`).join('\n') : 'Nothing about that in the lore.';
      },
    });

    context.ipc.handle('stats', () => ({ entries: entries().length }));
    // Books are the chats' own lorebooks and the URL books of characters; a chat with no entries yet is listed too.
    context.ipc.handle('books', () => {
      const titles = bookTitles();
      const groups = new Map<string, { bookId: number; bookUrl: string; count: number }>();
      for (const entry of entries()) {
        const key = entry.bookUrl ? `url:${entry.bookUrl}` : `id:${entry.bookId}`;
        const group = groups.get(key) ?? { bookId: entry.bookUrl ? 0 : entry.bookId, bookUrl: entry.bookUrl, count: 0 };
        group.count += 1;
        groups.set(key, group);
      }
      for (const bookId of titles.keys()) if (!groups.has(`id:${bookId}`)) groups.set(`id:${bookId}`, { bookId, bookUrl: '', count: 0 });
      return [...groups.values()].map((group) => ({ ...group, title: group.bookUrl || titles.get(group.bookId)?.join(', ') || `Lore book ${group.bookId}`, chats: titles.get(group.bookId)?.length ?? 0 }));
    });
    context.ipc.handle('entries', (args) => {
      const { bookId, bookUrl } = args as { bookId?: unknown; bookUrl?: unknown };
      const url = typeof bookUrl === 'string' ? bookUrl : '';
      return context.store.rawRows('lore').flatMap(({ seq, row }) => {
        const entry = parseLore(row);
        if (!entry || (url ? entry.bookUrl !== url : entry.bookUrl !== '' || entry.bookId !== Number(bookId))) return [];
        const cover = (row.cover as { dataUrl?: unknown } | undefined)?.dataUrl;
        return [{ seq, id: entry.id, text: entry.text, triggers: entry.triggers, options: entry.options, cover: typeof cover === 'string' ? cover : null }];
      });
    });
    context.ipc.handle('save', (args) => {
      const { bookId, seq, text, triggers, options } = args as { bookId?: unknown; seq?: unknown; text?: unknown; triggers?: unknown; options?: unknown };
      const body = typeof text === 'string' ? text.trim().slice(0, MAX_TEXT) : '';
      if (!body) throw new Error('An entry needs some text');
      const words = cleanTriggers(triggers);
      const cleaned = cleanOptions(options && typeof options === 'object' ? { ...options, secondary: cleanTriggers((options as { secondary?: unknown }).secondary) } : {});
      const hasOptions = Object.keys(cleaned).length > 0;
      if (typeof seq === 'number') {
        const found = context.store.rawRows('lore').find((candidate) => candidate.seq === seq);
        if (!found) throw new Error('The entry no longer exists');
        const { tavern: _old, ...rest } = found.row;
        context.store.updateRawRow('lore', seq, { ...rest, ...(hasOptions ? { tavern: cleaned } : {}), text: body, triggers: words, $types: { ...(found.row.$types as Record<string, string> | undefined), triggers: 'arrayNonindexKeys' } });
        lorePassed();
        return { seq };
      }
      const next = context.store.rawRows('lore').reduce((max, { row }) => Math.max(max, Number(row.id) || 0), 0) + 1;
      const created = context.store.insertRawRow('lore', { id: next, bookId: Number(bookId) || 0, bookUrl: '', text: body, triggers: words, ...(hasOptions ? { tavern: cleaned } : {}), embeddings: {}, $types: { triggers: 'arrayNonindexKeys' } });
      lorePassed();
      return { seq: created };
    });
    context.ipc.handle('delete', (args) => {
      const { seq } = args as { seq?: unknown };
      if (typeof seq !== 'number') throw new Error('Expected an entry');
      context.store.deleteRawRow('lore', seq);
      lorePassed();
    });
    context.ipc.handle('linked', (args) => {
      const thread = context.store.getThread(Number((args as { threadId?: unknown }).threadId));
      return thread ? linkedBooks(thread) : [];
    });
    context.ipc.handle('link', (args) => {
      const { threadId, bookId, bookUrl, linked } = args as { threadId?: unknown; bookId?: unknown; bookUrl?: unknown; linked?: unknown };
      const thread = context.store.getThread(Number(threadId));
      if (!thread) throw new Error('Thread not found');
      const key = bookKey({ bookId: Number(bookId) || 0, bookUrl: typeof bookUrl === 'string' ? bookUrl : '' });
      if (key === `id:${thread.loreBookId}`) throw new Error("This is the chat's own lorebook, it is always used");
      const others = linkedBooks(thread).filter((existing) => existing !== key);
      const next = linked === true ? [...others, key] : others;
      const { linkedLoreBooks: _old, ...rest } = thread;
      context.store.saveThread((next.length ? { ...rest, linkedLoreBooks: next } : rest) as typeof thread);
      context.notify.threadChanged(thread.id);
      return next;
    });
    context.ipc.handle('byIds', (args) => {
      const ids = new Set((args as { ids: number[] }).ids);
      return entries()
        .filter((entry) => ids.has(entry.id))
        .map((entry) => ({ id: entry.id, text: entry.text }));
    });

    return {
      promptSections: async (prompt) => {
        const settings = context.settings.get(DEFAULTS);
        const available = entriesForThread(entries(), prompt.thread, prompt.character);
        const usedAgo = new Map<number, number>();
        prompt.messages.forEach((message, index) => {
          for (const id of message.loreIdsUsed ?? []) usedAgo.set(id, prompt.messages.length - index);
        });
        const budget = Math.min(settings.maxTokens, Math.floor(prompt.contextTokens / 4));
        const chosen: LoreEntry[] = [];
        let tokens = 0;
        const ranked = rankEntries(
          available,
          prompt.messages.map((message) => message.message),
          { scan: settings.scanMessages, recursionDepth: settings.recursionDepth, usedAgo },
        );
        const byMeaning = await similarEntries(
          available.filter((entry) => !ranked.includes(entry) && isEligible(entry, usedAgo)),
          prompt.messages.map((message) => message.message),
          limitOr(settings.semanticEntries, DEFAULTS.semanticEntries),
          limitOr(settings.semanticMin, DEFAULTS.semanticMin),
        );
        for (const entry of [...ranked, ...byMeaning]) {
          const cost = estimateTokens(entry.text);
          if (tokens + cost > budget) continue;
          tokens += cost;
          chosen.push(entry);
        }
        used.set(prompt.thread.id, chosen.map((entry) => entry.id));
        const sections: PromptSection[] = [];
        const inSystem = chosen.filter((entry) => entry.options.depth === undefined);
        if (inSystem.length) sections.push({ id: 'lorebook:entries', text: `Relevant background information:\n${inSystem.map((entry) => `- ${entry.text}`).join('\n')}`, position: 'system', priority: 40 });
        for (const depth of [...new Set(chosen.flatMap((entry) => entry.options.depth ?? []))].sort((a, b) => a - b)) {
          const group = chosen.filter((entry) => entry.options.depth === depth);
          sections.push({ id: `lorebook:depth-${depth}`, text: `Relevant background information:\n${group.map((entry) => `- ${entry.text}`).join('\n')}`, position: 'atDepth', depth, priority: 40 });
        }
        return sections;
      },
      afterGenerate: (event) => {
        const ids = used.get(event.threadId);
        const message = context.store.getMessage(event.messageId);
        if (!ids || !message) return;
        message.loreIdsUsed = ids;
        context.store.saveMessage(message);
      },
    };
  },
};
