import { LOREBOOK_LIMIT_DEFAULTS } from '../../shared/limits';
import type { AddonModule } from '../../main/addons/api';
import { estimateTokens } from '../../main/core/tokens';
import { bookKey, entriesForThread, linkedBooks, parseLore, rankEntries } from './logic';

export const DEFAULTS = LOREBOOK_LIMIT_DEFAULTS;
const MAX_TEXT = 4000;
const MAX_TRIGGERS = 40;
const MAX_TRIGGER = 80;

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
        return [{ seq, id: entry.id, text: entry.text, triggers: entry.triggers, cover: typeof cover === 'string' ? cover : null }];
      });
    });
    context.ipc.handle('save', (args) => {
      const { bookId, seq, text, triggers } = args as { bookId?: unknown; seq?: unknown; text?: unknown; triggers?: unknown };
      const body = typeof text === 'string' ? text.trim().slice(0, MAX_TEXT) : '';
      if (!body) throw new Error('An entry needs some text');
      const words = cleanTriggers(triggers);
      if (typeof seq === 'number') {
        const found = context.store.rawRows('lore').find((candidate) => candidate.seq === seq);
        if (!found) throw new Error('The entry no longer exists');
        context.store.updateRawRow('lore', seq, { ...found.row, text: body, triggers: words, $types: { ...(found.row.$types as Record<string, string> | undefined), triggers: 'arrayNonindexKeys' } });
        return { seq };
      }
      const next = context.store.rawRows('lore').reduce((max, { row }) => Math.max(max, Number(row.id) || 0), 0) + 1;
      return { seq: context.store.insertRawRow('lore', { id: next, bookId: Number(bookId) || 0, bookUrl: '', text: body, triggers: words, embeddings: {}, $types: { triggers: 'arrayNonindexKeys' } }) };
    });
    context.ipc.handle('delete', (args) => {
      const { seq } = args as { seq?: unknown };
      if (typeof seq !== 'number') throw new Error('Expected an entry');
      context.store.deleteRawRow('lore', seq);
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
      promptSections: (prompt) => {
        const settings = context.settings.get(DEFAULTS);
        const available = entriesForThread(entries(), prompt.thread, prompt.character);
        const recent = prompt.messages.slice(-settings.scanMessages).map((message) => message.message);
        const budget = Math.min(settings.maxTokens, Math.floor(prompt.contextTokens / 4));
        const chosen: typeof available = [];
        let tokens = 0;
        for (const entry of rankEntries(available, recent)) {
          const cost = estimateTokens(entry.text);
          if (tokens + cost > budget) continue;
          tokens += cost;
          chosen.push(entry);
        }
        used.set(prompt.thread.id, chosen.map((entry) => entry.id));
        if (!chosen.length) return [];
        return [
          {
            id: 'lorebook:entries',
            text: `Relevant background information:\n${chosen.map((entry) => `- ${entry.text}`).join('\n')}`,
            position: 'system',
            priority: 40,
          },
        ];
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
