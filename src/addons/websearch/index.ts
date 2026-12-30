import type { AddonModule } from '../../main/addons/api';
import { limitOr, WEBSEARCH_LIMIT_DEFAULTS } from '../../shared/limits';
import { cleanConfig, formatResults, MAX_QUERY_CHARS, parseResults, type SearchResult, searchRequest, triggeredQuery } from './logic';

const TIMEOUT_MS = 15_000;
const MAX_RESPONSE_CHARS = 2_000_000;
const KEPT_PER_CHAT = 20;

export interface SearchRecord {
  id: number;
  query: string;
  results: SearchResult[];
  error: string;
  // Waiting to go with the next reply.
  waiting: boolean;
  at: number;
}

interface Row {
  id: number;
  anchor: number | null;
  query: string;
  results: string;
  error: string;
  triggered: number;
  at: number;
}

const record = (row: Row): SearchRecord => ({ id: row.id, query: row.query, results: JSON.parse(row.results) as SearchResult[], error: row.error, waiting: row.anchor === null, at: row.at });

export const websearch: AddonModule = {
  manifest: {
    id: 'websearch',
    name: 'Web search',
    description: 'Searches the web when you ask (/search, the Web button or a trigger phrase) and adds the top results to the prompt for that reply. Nothing is sent until a search service is set.',
    version: '1.0.0',
    apiVersion: 1,
    defaultEnabled: false,
  },
  register(context) {
    context.migrate([
      // anchor is the message the reply answers, so a retry gets the same results; NULL waits for the next reply.
      `CREATE TABLE a_websearch_searches (
        id INTEGER PRIMARY KEY AUTOINCREMENT, chat_id INTEGER NOT NULL, anchor INTEGER, query TEXT NOT NULL,
        results TEXT NOT NULL, error TEXT NOT NULL DEFAULT '', triggered INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL
      );
      CREATE TRIGGER a_websearch_chat_gone AFTER DELETE ON threads BEGIN
        DELETE FROM a_websearch_searches WHERE chat_id = OLD.id;
      END;
      CREATE TRIGGER a_websearch_message_gone AFTER DELETE ON messages BEGIN
        DELETE FROM a_websearch_searches WHERE anchor = OLD.id;
      END`,
    ]);
    const { db } = context.store;
    const select = 'SELECT id, anchor, query, results, error, triggered, created_at AS at FROM a_websearch_searches';
    const config = () => cleanConfig(context.settings.get({}));
    const limits = () => context.settings.get({ ...WEBSEARCH_LIMIT_DEFAULTS });

    const search = async (query: string): Promise<SearchResult[]> => {
      const current = config();
      const count = limitOr(limits().maxResults, WEBSEARCH_LIMIT_DEFAULTS.maxResults);
      const request = searchRequest(current, query, count);
      // A redirect could take the key to another host.
      const response = await context.fetch(request.url, { headers: request.headers, redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (!response.ok) {
        const hint = current.provider === 'searxng' && response.status === 403 ? ' Enable the json format in the server settings.' : '';
        throw new Error(`The search service answered ${response.status}.${hint}`);
      }
      const body = await response.text();
      if (body.length > MAX_RESPONSE_CHARS) throw new Error('The search answer is too large.');
      return parseResults(current.provider, JSON.parse(body), count);
    };

    const save = (chatId: number, anchor: number | null, query: string, results: SearchResult[], error: string, triggered: boolean) => {
      db.prepare(`DELETE FROM a_websearch_searches WHERE chat_id = ? AND ${anchor === null ? 'anchor IS NULL' : 'anchor = ?'}`).run(...(anchor === null ? [chatId] : [chatId, anchor]));
      db.prepare('INSERT INTO a_websearch_searches (chat_id, anchor, query, results, error, triggered, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(chatId, anchor, query, JSON.stringify(results), error, triggered ? 1 : 0, Date.now());
      db.prepare('DELETE FROM a_websearch_searches WHERE chat_id = ? AND id NOT IN (SELECT id FROM a_websearch_searches WHERE chat_id = ? ORDER BY id DESC LIMIT ?)').run(chatId, chatId, KEPT_PER_CHAT);
      context.events.emit('changed', { threadId: chatId });
    };

    const waiting = (chatId: number) => db.prepare(`${select} WHERE chat_id = ? AND anchor IS NULL`).get(chatId) as unknown as Row | undefined;
    const anchored = (chatId: number, anchor: number) => db.prepare(`${select} WHERE chat_id = ? AND anchor = ?`).get(chatId, anchor) as unknown as Row | undefined;
    // The message before the one being written, or 0 in an empty chat.
    const anchorOf = (chatId: number, messageId: number): number => {
      const target = context.store.getMessage(messageId);
      return context.store.listMessages(chatId).findLast((message) => target !== undefined && message.order < target.order)?.id ?? 0;
    };

    const searchNow = async (chatId: number, asked: string) => {
      const query = asked.trim().slice(0, MAX_QUERY_CHARS);
      if (!query) throw new Error('/search needs a query');
      if (!context.store.getThread(chatId)) throw new Error('Thread not found');
      const results = await search(query);
      if (!results.length) throw new Error(`Nothing found for "${query}".`);
      save(chatId, null, query, results, '', false);
      return results;
    };

    context.commands.register({
      name: 'search',
      usage: '/search query',
      help: 'Search the web; the results go with the next reply.',
      run: async (args, { threadId }) => formatResults(args, await searchNow(threadId, args), Number.MAX_SAFE_INTEGER),
    });

    context.ipc.handle('search', async (args) => {
      const { threadId, query } = args as { threadId: number; query: string };
      await searchNow(Number(threadId), String(query));
    });
    context.ipc.handle('list', (args) => (db.prepare(`${select} WHERE chat_id = ? ORDER BY id DESC`).all(Number((args as { threadId: number }).threadId)) as unknown as Row[]).map(record));
    context.ipc.handle('remove', (args) => {
      db.prepare('DELETE FROM a_websearch_searches WHERE id = ?').run(Number((args as { id: number }).id));
      context.events.emit('changed', {});
    });
    context.ipc.handle('config', () => config());
    context.ipc.handle('configure', (args) => context.settings.set({ ...cleanConfig(args) }));

    return {
      beforeGenerate: async ({ threadId, messageId }) => {
        const { provider, triggers } = config();
        if (provider === 'none' || waiting(threadId)) return;
        const anchor = anchorOf(threadId, messageId);
        const asked = context.store.getMessage(anchor);
        if (!asked || asked.characterId !== -1 || asked.hiddenFrom?.includes('ai')) return;
        const query = triggeredQuery(asked.message ?? '', triggers);
        const earlier = anchored(threadId, anchor);
        // A retry reuses the results; a failed search or an edited message is searched again.
        if (query === null || (earlier && !earlier.error && (!earlier.triggered || earlier.query === query))) return;
        try {
          save(threadId, anchor, query, await search(query), '', true);
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          save(threadId, anchor, query, [], message, true);
          context.events.emit('failed', { threadId, message });
          throw error;
        }
      },
      promptSections: (prompt) => {
        const row = waiting(prompt.thread.id) ?? anchored(prompt.thread.id, prompt.messages.at(-1)?.id ?? 0);
        if (!row) return [];
        const budget = Math.min(limitOr(limits().maxTokens, WEBSEARCH_LIMIT_DEFAULTS.maxTokens), Math.floor(prompt.contextTokens / 4));
        const text = formatResults(row.query, record(row).results, budget);
        return text ? [{ id: 'websearch:results', text, position: 'beforeLast', priority: 60 }] : [];
      },
      afterGenerate: ({ threadId, messageId }) => {
        const row = waiting(threadId);
        if (!row) return;
        const anchor = anchorOf(threadId, messageId);
        db.prepare('DELETE FROM a_websearch_searches WHERE chat_id = ? AND anchor = ?').run(threadId, anchor);
        db.prepare('UPDATE a_websearch_searches SET anchor = ? WHERE id = ?').run(anchor, row.id);
        context.events.emit('changed', { threadId });
      },
    };
  },
};
