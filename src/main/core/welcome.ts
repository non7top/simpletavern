import type { Thread, WelcomeState } from '../../shared/types';
import { inTransaction } from './db';
import type { Store } from './store';

const ASSISTANT = 'welcome.assistant';
const PRISTINE = 'welcome.pristine';
const PANEL = 'welcome.panel';

export const ASSISTANT_FIELDS = {
  name: 'Assistant',
  roleInstruction: '{{char}} is a helpful assistant who answers questions, helps with writing and ideas, and says so when unsure.',
  initialMessages: [{ author: 'ai', content: 'Hello, I am your assistant. What can I help you with?' }],
};

const contents = (store: Store): string =>
  JSON.stringify(['characters', 'threads', 'messages', 'raw_rows'].map((table) => store.db.prepare(`SELECT raw FROM ${table} ORDER BY rowid`).all()));

// Only for a library that was just created: nothing else may call this, or a deleted assistant would come back.
export function seedWelcome(store: Store, now = Date.now()): void {
  inTransaction(store.db, () => {
    const character = store.createCharacter(ASSISTANT_FIELDS, now);
    store.createThread(character.id, undefined, now);
    // The creation time too, because ids are reused after a delete or a replacing import.
    store.setKv(ASSISTANT, JSON.stringify({ id: character.id, creationTime: character.creationTime }));
    store.setKv(PANEL, 'pending');
    store.setKv(PRISTINE, contents(store));
  });
}

// An untouched welcome chat does not count, so importing into a fresh install stays a plain import.
export function hasUserData(store: Store): boolean {
  return store.hasData() && contents(store) !== store.getKv(PRISTINE);
}

function assistantId(store: Store): number | null {
  const saved = store.getKv(ASSISTANT);
  if (!saved) return null;
  const { id, creationTime } = JSON.parse(saved) as { id: number; creationTime: number };
  return store.getCharacter(id)?.creationTime === creationTime ? id : null;
}

export function welcomeState(store: Store): WelcomeState {
  const id = assistantId(store);
  return {
    panel: store.getKv(PANEL) === 'pending',
    assistant: id === null ? null : { characterId: id, threadId: store.listThreads(id)[0]?.id ?? null },
  };
}

export function dismissWelcome(store: Store): void {
  store.setKv(PANEL, 'done');
}

// The newest chat with the assistant while only its greeting is in it, else a new one.
export function quickChat(store: Store, now = Date.now()): Thread {
  const id = assistantId(store);
  if (id === null) throw new Error('The assistant was deleted');
  const latest = store.listThreads(id)[0];
  const greetings = store.getCharacter(id)?.initialMessages?.length ?? 0;
  const unused = latest && latest.messageCount <= greetings && store.listMessages(latest.id).every((message) => message.characterId !== -1);
  return (unused ? store.getThread(latest.id) : undefined) ?? store.createThread(id, undefined, now);
}
