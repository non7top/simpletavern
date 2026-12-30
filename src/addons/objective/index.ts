import type { AddonModule } from '../../main/addons/api';
import { stripThinking } from '../../main/core/llm';
import { toHistory } from '../../main/core/prompt';
import { limitOr, OBJECTIVE_LIMIT_DEFAULTS } from '../../shared/limits';
import { userNameFor } from '../../shared/names';
import { withLibraryPersona } from '../../shared/personas';
import type { Message } from '../../shared/types';
import { checkMessages, isDone, MAX_GOAL_CHARS, MAX_TASK_CHARS, MAX_TASKS, objectiveText, parseTasks, planMessages, replyKey, saysYes, type Task } from './logic';

export interface Objective {
  goal: string;
  enabled: boolean;
  // `done` is what counts now: a task ticked by a reply that is gone is open again.
  tasks: Task[];
}

export type TaskChange =
  | { action: 'add'; text: string }
  | { action: 'edit'; id: number; text: string }
  | { action: 'tick'; id: number; done: boolean }
  | { action: 'move'; id: number; by: -1 | 1 }
  | { action: 'remove'; id: number };

export function applyChange(tasks: Task[], change: TaskChange): Task[] {
  if (change.action === 'add') {
    const text = String(change.text).trim().slice(0, MAX_TASK_CHARS);
    return text && tasks.length < MAX_TASKS ? [...tasks, { id: Math.max(0, ...tasks.map((task) => task.id)) + 1, text, done: false }] : tasks;
  }
  const at = tasks.findIndex((task) => task.id === change.id);
  if (at < 0) return tasks;
  const next = [...tasks];
  if (change.action === 'remove') next.splice(at, 1);
  else if (change.action === 'tick') next[at] = { id: next[at].id, text: next[at].text, done: change.done === true };
  else if (change.action === 'edit') {
    const text = String(change.text).trim().slice(0, MAX_TASK_CHARS);
    if (text) next[at] = { ...next[at], text };
  } else {
    const to = at + (change.by < 0 ? -1 : 1);
    if (to >= 0 && to < next.length) [next[at], next[to]] = [next[to], next[at]];
  }
  return next;
}

export const objective: AddonModule = {
  manifest: {
    id: 'objective',
    name: 'Objective',
    description: 'Gives a chat a goal. The background model splits it into tasks, the current task goes into the prompt, and after each reply the model checks whether it is done.',
    version: '1.0.0',
    apiVersion: 1,
    defaultEnabled: false,
  },
  register(context) {
    context.migrate([
      `CREATE TABLE a_objective_chats (chat_id INTEGER PRIMARY KEY, goal TEXT NOT NULL DEFAULT '', enabled INTEGER NOT NULL DEFAULT 1, tasks TEXT NOT NULL DEFAULT '[]');
      CREATE TRIGGER a_objective_chat_gone AFTER DELETE ON threads BEGIN
        DELETE FROM a_objective_chats WHERE chat_id = OLD.id;
      END`,
    ]);
    const { db } = context.store;
    const limits = () => context.settings.get({ ...OBJECTIVE_LIMIT_DEFAULTS });
    const limit = (key: keyof typeof OBJECTIVE_LIMIT_DEFAULTS) => limitOr(limits()[key], OBJECTIVE_LIMIT_DEFAULTS[key]);

    const read = (chatId: number): Objective => {
      const row = db.prepare('SELECT goal, enabled, tasks FROM a_objective_chats WHERE chat_id = ?').get(chatId) as { goal: string; enabled: number; tasks: string } | undefined;
      return row ? { goal: row.goal, enabled: row.enabled === 1, tasks: JSON.parse(row.tasks) as Task[] } : { goal: '', enabled: true, tasks: [] };
    };
    const write = (chatId: number, next: Objective) => {
      if (!context.store.getThread(chatId)) throw new Error('Thread not found');
      db.prepare('INSERT OR REPLACE INTO a_objective_chats (chat_id, goal, enabled, tasks) VALUES (?, ?, ?, ?)').run(chatId, next.goal, next.enabled ? 1 : 0, JSON.stringify(next.tasks));
      context.events.emit('changed', { threadId: chatId });
    };
    const current = (chatId: number, messages: Message[]): Objective => {
      const stored = read(chatId);
      const replies = new Set(messages.map(replyKey));
      return { ...stored, tasks: stored.tasks.map((task) => ({ ...task, done: isDone(task, replies) })) };
    };

    const transcript = (chatId: number, messages: Message[]): string => {
      const thread = context.store.getThread(chatId);
      const character = thread ? context.store.getCharacter(thread.characterId) : undefined;
      if (!thread || !character) return '';
      const characters = new Map(context.store.allCharacters().map((candidate) => [candidate.id, candidate]));
      const userName = userNameFor(withLibraryPersona(thread, context.settings.all(), (id) => context.store.getCharacter(id)), character, context.settings.all().userName);
      return toHistory({ messages, characters, thread, transcript: true }, userName)
        .slice(-limit('checkMessages'))
        .map((message) => `${message.name}: ${message.content}`)
        .join('\n\n');
    };

    const check = async (chatId: number, messageId: number): Promise<void> => {
      const upTo = () => {
        const messages = context.store.listMessages(chatId);
        return messages.slice(0, messages.findIndex((message) => message.id === messageId) + 1);
      };
      const messages = upTo();
      const reply = messages.at(-1);
      if (!reply) return;
      const state = current(chatId, messages);
      const task = state.tasks.find((candidate) => !candidate.done);
      if (!state.enabled || !task) return;
      const key = replyKey(reply);
      const answer = stripThinking(await context.llm.chat('background', checkMessages(task.text, transcript(chatId, messages)), { temperature: 0, maxTokens: limit('checkTokens') }));
      if (!saysYes(answer)) return;
      // The chat and the tasks may have changed while the model was thinking.
      if (!upTo().some((message) => replyKey(message) === key)) return;
      const stored = read(chatId);
      if (!stored.tasks.some((candidate) => candidate.id === task.id && candidate.text === task.text)) return;
      write(chatId, { ...stored, tasks: stored.tasks.map((candidate) => (candidate.id === task.id ? { ...candidate, done: true, by: key } : candidate)) });
    };

    const chatOf = (args: unknown) => Number((args as { threadId: number }).threadId);
    const shown = (chatId: number) => current(chatId, context.store.listMessages(chatId));

    context.ipc.handle('get', (args) => shown(chatOf(args)));
    context.ipc.handle('save', (args) => {
      const { goal, enabled } = args as { goal?: string; enabled?: boolean };
      const chatId = chatOf(args);
      const stored = read(chatId);
      write(chatId, { ...stored, goal: goal === undefined ? stored.goal : String(goal).trim().slice(0, MAX_GOAL_CHARS), enabled: enabled === undefined ? stored.enabled : enabled === true });
    });
    context.ipc.handle('task', (args) => {
      const chatId = chatOf(args);
      const stored = read(chatId);
      write(chatId, { ...stored, tasks: applyChange(stored.tasks, (args as { change: TaskChange }).change) });
    });
    context.ipc.handle('plan', async (args) => {
      const chatId = chatOf(args);
      const thread = context.store.getThread(chatId);
      const { goal } = read(chatId);
      if (!thread || !goal) throw new Error('Write a goal first.');
      const character = context.store.getCharacter(thread.characterId);
      const about = character?.roleInstruction ? `The character is ${character.name}: ${character.roleInstruction.slice(0, 2000)}` : '';
      const maxTasks = Math.min(limit('maxTasks'), MAX_TASKS);
      const reply = stripThinking(await context.llm.chat('background', planMessages(goal, about, maxTasks), { temperature: 0.4, maxTokens: limit('planTokens') }));
      const tasks = parseTasks(reply, maxTasks).map((text, index) => ({ id: index + 1, text, done: false }));
      if (!tasks.length) throw new Error('The model sent no tasks.');
      if (read(chatId).goal !== goal) return;
      write(chatId, { ...read(chatId), tasks });
    });

    return {
      promptSections: (prompt) => {
        const state = current(prompt.thread.id, prompt.messages);
        const task = state.tasks.find((candidate) => !candidate.done);
        return state.enabled && task ? [{ id: 'objective:task', text: objectiveText(state.goal || task.text, task.text), position: 'beforeLast', priority: 30 }] : [];
      },
      afterGenerate: ({ threadId, messageId }) => {
        const state = shown(threadId);
        const message = context.store.getMessage(messageId);
        if (!message || !state.enabled || state.tasks.every((task) => task.done)) return;
        context.jobs.enqueue({ key: `check-${replyKey(message)}-${message.message.length}`, label: 'Checking the objective', run: () => check(threadId, messageId) });
      },
    };
  },
};
