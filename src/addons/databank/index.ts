import type { AddonModule } from '../../main/addons/api';
import { DATABANK_LIMIT_DEFAULTS, limitOr } from '../../shared/limits';
import type { EmbeddingService } from '../embeddings';
import { cleanDocument, type DocumentScope, fitPassages, formatPassages } from './logic';
import { extractPdfText } from './pdf';

export const DEFAULTS = { ...DATABANK_LIMIT_DEFAULTS };
const QUERY_MESSAGES = 3;
const QUERY_CHARS = 1500;

export interface DocumentInfo {
  id: number;
  scope: DocumentScope;
  ownerId: number;
  // The chat or character name; empty for a global document.
  owner: string;
  name: string;
  chars: number;
  disabled: boolean;
  // Chunks in the index for the current model.
  indexed: number;
}

interface Row {
  id: number;
  scope: DocumentScope;
  ownerId: number;
  name: string;
  text: string;
}

const COLUMNS = 'id, scope, owner_id AS ownerId, name, text';

export const databank: AddonModule = {
  manifest: {
    id: 'databank',
    name: 'Data Bank',
    description: 'Attach text and PDF files to a chat, a character or everything. The parts closest in meaning to the latest messages are added to the prompt. Needs the Embeddings addon with a model name.',
    version: '1.0.0',
    apiVersion: 1,
    defaultEnabled: true,
    requires: ['embeddings'],
  },
  register(context) {
    context.migrate([
      // The triggers work while the addon is off too: ids of deleted chats and characters are used again.
      `CREATE TABLE a_databank_documents (
        id INTEGER PRIMARY KEY AUTOINCREMENT, scope TEXT NOT NULL, owner_id INTEGER NOT NULL, name TEXT NOT NULL,
        text TEXT NOT NULL, disabled INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL
      );
      CREATE TRIGGER a_databank_chat_gone AFTER DELETE ON threads BEGIN
        DELETE FROM a_databank_documents WHERE scope = 'chat' AND owner_id = OLD.id;
      END;
      CREATE TRIGGER a_databank_character_gone AFTER DELETE ON characters BEGIN
        DELETE FROM a_databank_documents WHERE scope = 'character' AND owner_id = OLD.id;
      END`,
    ]);
    const { db } = context.store;
    const embeddings = () => context.services.use<EmbeddingService>('embeddings');

    const items = (rows: Row[]) => rows.map((row) => ({ id: String(row.id), chatId: row.scope === 'chat' ? row.ownerId : null, title: row.name, text: row.text }));
    embeddings()?.registerSource({
      id: 'document',
      label: 'Documents',
      perChat: true,
      items: (scope) =>
        items(
          (scope
            ? db.prepare(`SELECT ${COLUMNS} FROM a_databank_documents WHERE scope = 'chat' AND owner_id = ?`).all(scope.chatId)
            : db.prepare(`SELECT ${COLUMNS} FROM a_databank_documents`).all()) as unknown as Row[],
        ),
      read: (ids) =>
        ids.length === 0 ? [] : items(db.prepare(`SELECT ${COLUMNS} FROM a_databank_documents WHERE id IN (${ids.map(() => '?').join(',')})`).all(...ids.map(Number)) as unknown as Row[]),
    });

    const sync = (scope: DocumentScope, ownerId: number) => embeddings()?.requestSync(scope === 'chat' ? { chatId: ownerId } : undefined);

    const ownerName = (scope: DocumentScope, ownerId: number): string | undefined => {
      if (scope === 'global') return '';
      return scope === 'chat' ? context.store.getThread(ownerId)?.name : context.store.getCharacter(ownerId)?.name;
    };

    // With a chat: what that chat can use. With a character: its own documents. Else everything.
    context.ipc.handle('list', (args) => {
      const { threadId, characterId } = (args ?? {}) as { threadId?: number; characterId?: number };
      const select = 'SELECT id, scope, owner_id AS ownerId, name, LENGTH(text) AS chars, disabled FROM a_databank_documents';
      const rows = (
        threadId !== undefined
          ? db
              .prepare(`${select} WHERE scope = 'global' OR (scope = 'chat' AND owner_id = ?) OR (scope = 'character' AND owner_id = ?) ORDER BY id`)
              .all(threadId, context.store.getThread(threadId)?.characterId ?? 0)
          : characterId !== undefined
            ? db.prepare(`${select} WHERE scope = 'character' AND owner_id = ? ORDER BY id`).all(characterId)
            : db.prepare(`${select} ORDER BY id`).all()
      ) as unknown as (Omit<DocumentInfo, 'owner' | 'indexed' | 'disabled'> & { disabled: number })[];
      const service = embeddings();
      const indexed = service?.indexedItems('document') ?? new Map<string, number>();
      return {
        searchable: service?.available() ?? false,
        documents: rows.map((row): DocumentInfo => ({ ...row, disabled: row.disabled === 1, owner: ownerName(row.scope, row.ownerId) ?? '', indexed: indexed.get(String(row.id)) ?? 0 })),
      };
    });
    const add = (args: unknown) => {
      const document = cleanDocument(args);
      if (ownerName(document.scope, document.ownerId) === undefined) throw new Error(`That ${document.scope} no longer exists.`);
      db.prepare('INSERT INTO a_databank_documents (scope, owner_id, name, text, created_at) VALUES (?, ?, ?, ?, ?)').run(document.scope, document.ownerId, document.name, document.text, Date.now());
      sync(document.scope, document.ownerId);
    };
    context.ipc.handle('add', (args) => {
      const { data, name } = (args ?? {}) as { data?: unknown; name?: unknown };
      if (data === undefined) return add(args);
      // The owner is looked up after reading, as it can be deleted meanwhile.
      return extractPdfText(data, String(name ?? '')).then((text) => add({ ...(args as object), text }));
    });
    context.ipc.handle('preview', (args) => {
      const row = db.prepare('SELECT text FROM a_databank_documents WHERE id = ?').get(Number((args as { id: number }).id)) as { text: string } | undefined;
      return row?.text ?? '';
    });
    context.ipc.handle('setDisabled', (args) => {
      const { id, disabled } = args as { id: number; disabled: boolean };
      db.prepare('UPDATE a_databank_documents SET disabled = ? WHERE id = ?').run(disabled ? 1 : 0, Number(id));
    });
    context.ipc.handle('remove', (args) => {
      const id = Number((args as { id: number }).id);
      const row = db.prepare(`SELECT ${COLUMNS} FROM a_databank_documents WHERE id = ?`).get(id) as unknown as Row | undefined;
      db.prepare('DELETE FROM a_databank_documents WHERE id = ?').run(id);
      if (row) sync(row.scope, row.ownerId);
    });

    return {
      promptSections: async (prompt) => {
        const service = embeddings();
        if (!service?.available()) return [];
        const ids = (
          db
            .prepare(
              `SELECT id FROM a_databank_documents WHERE disabled = 0
               AND (scope = 'global' OR (scope = 'chat' AND owner_id = ?) OR (scope = 'character' AND owner_id IN (?, ?)))`,
            )
            // The chat's own character, and the one speaking now in a group.
            .all(prompt.thread.id, prompt.thread.characterId, prompt.character.id) as { id: number }[]
        ).map((row) => String(row.id));
        if (!ids.length) return [];
        const query = prompt.messages
          .filter((message) => !message.hiddenFrom?.includes('ai') && (message.message ?? '').trim() !== '')
          .slice(-QUERY_MESSAGES)
          .map((message) => message.message.trim())
          .join('\n')
          .slice(-QUERY_CHARS);
        if (!query) return [];
        const settings = context.settings.get(DEFAULTS);
        const hits = await service.search(query, {
          sources: ['document'],
          itemIds: ids,
          limit: limitOr(settings.maxChunks, DATABANK_LIMIT_DEFAULTS.maxChunks),
          min: limitOr(settings.minSimilarity, DATABANK_LIMIT_DEFAULTS.minSimilarity),
        });
        const budget = Math.min(limitOr(settings.maxTokens, DATABANK_LIMIT_DEFAULTS.maxTokens), Math.floor(prompt.contextTokens / 4));
        const picked = fitPassages(hits, budget);
        if (!picked.length) return [];
        return [{ id: 'databank:passages', text: formatPassages(picked), position: 'system', priority: 43 }];
      },
    };
  },
};
