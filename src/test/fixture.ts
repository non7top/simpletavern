import { DatabaseSync } from 'node:sqlite';
import { migrate } from '../main/core/db';
import { DEFAULT_TABLES } from '../main/core/dump';
import { fixTypes, newCharacterRow, newMessageRow, newThreadRow } from '../main/core/rows';
import { Store } from '../main/core/store';

export function memoryStore(): Store {
  const db = new DatabaseSync(':memory:');
  migrate(db);
  return new Store(db);
}

export interface FixtureOptions {
  characters?: number;
  messagesPerThread?: number;
  summaries?: boolean;
  lore?: boolean;
}

// A synthetic Perchance export with invented text; real chats never go into tests.
export function makeDumpJson(options: FixtureOptions = {}): string {
  const { characters = 2, messagesPerThread = 6, summaries = false, lore = false } = options;
  const now = 1_700_000_000_000;
  const characterRows = [];
  const threadRows = [];
  const messageRows = [];
  let messageId = 1;
  for (let c = 1; c <= characters; c++) {
    characterRows.push(
      newCharacterRow(
        {
          name: `Character ${c}`,
          roleInstruction: `You are character ${c}, a fictional test persona.`,
          reminderMessage: c === 1 ? 'Stay in character.' : '',
          initialMessages: [{ author: 'ai', content: `Hello from character ${c}.` }],
          unknownFutureField: { keep: ['me', 1, null] },
        } as never,
        c,
        now + c,
      ),
    );
    const thread = newThreadRow({ characterId: c, name: `Thread ${c}`, loreBookId: c }, c, now + c);
    threadRows.push(thread);
    for (let order = 0; order < messagesPerThread; order++) {
      const speaker = order % 2 === 0 ? c : -1;
      const message = newMessageRow(
        { threadId: c, characterId: speaker, message: `Test line ${order} in thread ${c}.` },
        messageId,
        order,
        now + order,
      );
      if (summaries && order === 3) {
        message.summariesEndingHere = { '1': `Summary of thread ${c}.` };
      }
      if (summaries && order === 5) {
        message.summariesUsed = [{ messageId: messageId - 2, level: 1 }];
        fixTypes(message);
      }
      messageRows.push(message);
      messageId++;
    }
  }
  const loreRows = lore
    ? [{ id: 1, bookId: 1, bookUrl: '', text: 'The harbour is closed at night.', triggers: ['harbour', 'port'], embeddings: {}, $types: { triggers: 'arrayNonindexKeys' } }]
    : [];
  const rows: Record<string, unknown[]> = { characters: characterRows, threads: threadRows, messages: messageRows, lore: loreRows };
  return JSON.stringify({
    formatName: 'dexie',
    formatVersion: 1,
    data: {
      databaseName: 'chatbot-ui-v1',
      databaseVersion: 90,
      tables: DEFAULT_TABLES.map((table) => ({ name: table.name, schema: table.schema, rowCount: (rows[table.name] ?? []).length })),
      data: DEFAULT_TABLES.map((table) => ({ tableName: table.name, inbound: true, rows: rows[table.name] ?? [] })),
    },
  });
}

// A streamed chat reply, as the server sends it: the text in one chunk, the finish reason, then [DONE].
export function streamReply(content: string, finishReason = 'stop'): Response {
  const line = (chunk: unknown) => new TextEncoder().encode(`data: ${JSON.stringify(chunk)}\n\n`);
  return new Response(
    new ReadableStream({
      start(controller) {
        controller.enqueue(line({ choices: [{ delta: { content } }] }));
        controller.enqueue(line({ choices: [{ delta: {}, finish_reason: finishReason }] }));
        controller.enqueue(new TextEncoder().encode('data: [DONE]\n\n'));
        controller.close();
      },
    }),
    { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
  );
}
