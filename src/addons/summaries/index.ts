import { limitOr, SUMMARY_LIMIT_DEFAULTS } from '../../shared/limits';
import { userNameFor } from '../../shared/names';
import { withLibraryPersona } from '../../shared/personas';
import type { Message } from '../../shared/types';
import type { AddonContext, AddonModule, HistoryMessage } from '../../main/addons/api';
import type { ChatMsg } from '../../main/core/llm';
import { toHistory } from '../../main/core/prompt';
import {
  collectSummaries,
  coveredUpTo,
  effectiveSummaries,
  pendingForNextLevel,
  pickChunk,
} from './logic';

export const DEFAULTS = { auto: true, ...SUMMARY_LIMIT_DEFAULTS };

const SUMMARY_PROMPT =
  'Summarize the conversation segment below as a compact third-person account. Keep names, events, decisions, ' +
  'relationships and facts that matter later. Do not add commentary. Output only the summary.';

function transcript(messages: HistoryMessage[]): string {
  return messages.map((message) => `${message.name}: ${message.content}`).join('\n\n');
}

function threadHistory(context: AddonContext, threadId: number) {
  const { store } = context;
  const thread = store.getThread(threadId);
  const character = thread ? store.getCharacter(thread.characterId) : undefined;
  if (!thread || !character) return null;
  const characters = new Map(store.allCharacters().map((candidate) => [candidate.id, candidate]));
  const messages = store.listMessages(threadId);
  const userName = userNameFor(withLibraryPersona(thread, context.settings.all(), (id) => store.getCharacter(id)), character, context.settings.all().userName);
  return { thread, character, messages, history: toHistory({ messages, characters, thread }, userName) };
}

// Why "Summarize now" would do nothing, or null when there is something to summarize.
function nothingToSummarize(context: AddonContext, threadId: number): string | null {
  const settings = context.settings.get(DEFAULTS);
  const data = threadHistory(context, threadId);
  if (!data) return 'The chat was not found.';
  const entries = collectSummaries(data.messages);
  if (pendingForNextLevel(entries, 1, settings.level2After).length) return null;
  const covered = coveredUpTo(effectiveSummaries(entries));
  const uncovered = data.history.filter((message) => message.order > covered);
  if (pickChunk(uncovered, settings.keepRecent, settings.chunkTokens, 2).length) return null;
  return `Nothing to summarize yet: ${uncovered.length} messages are not summarized, the newest ${settings.keepRecent} are always kept as they are, and a summary needs at least 2 more. Lower "Newest messages never summarized" in Settings, Limits to summarize sooner.`;
}

async function summarizeOnce(context: AddonContext, threadId: number, force: boolean): Promise<boolean> {
  const settings = context.settings.get(DEFAULTS);
  const data = threadHistory(context, threadId);
  if (!data) return false;
  const entries = collectSummaries(data.messages);
  const covered = coveredUpTo(effectiveSummaries(entries));
  const uncovered = data.history.filter((message) => message.order > covered);
  const contextTokens = await context.llm.contextTokens();
  const backlog = uncovered.reduce((sum, message) => sum + message.tokens, 0);
  const budget = Math.max(contextTokens - 1500, 1000);

  const level1Pending = pendingForNextLevel(entries, 1, settings.level2After);
  if (level1Pending.length) {
    const last = level1Pending[level1Pending.length - 1];
    const earlier = entries.filter((entry) => entry.level === 2).at(-1);
    const prompt: ChatMsg[] = [
      { role: 'system', content: SUMMARY_PROMPT },
      { role: 'user', content: `${earlier ? `Earlier story:\n${earlier.text}\n\n` : ''}Summaries to merge, oldest first:\n\n${level1Pending.map((entry) => entry.text).join('\n\n')}` },
    ];
    const text = (await context.llm.chat('background', prompt, { temperature: 0.3, maxTokens: limitOr(settings.mergedSummaryTokens, SUMMARY_LIMIT_DEFAULTS.mergedSummaryTokens) })).trim();
    if (!text) return false;
    writeSummary(context, last.messageId, 2, text);
    return true;
  }

  if (!force && backlog <= settings.triggerRatio * budget) return false;
  const chunk = pickChunk(uncovered, settings.keepRecent, settings.chunkTokens, force ? 2 : 4);
  if (!chunk.length) return false;
  const ids = new Set(chunk.map((message) => message.id));
  const segment = uncovered.filter((message) => ids.has(message.id));
  const previous = effectiveSummaries(entries).map((entry) => entry.text).join('\n\n');
  const prompt: ChatMsg[] = [
    { role: 'system', content: SUMMARY_PROMPT },
    { role: 'user', content: `${previous ? `Story so far:\n${previous}\n\n` : ''}Segment to summarize:\n\n${transcript(segment)}` },
  ];
  const text = (await context.llm.chat('background', prompt, { temperature: 0.3, maxTokens: limitOr(settings.summaryTokens, SUMMARY_LIMIT_DEFAULTS.summaryTokens) })).trim();
  if (!text) return false;
  writeSummary(context, segment[segment.length - 1].id, 1, text);
  return true;
}

function writeSummary(context: AddonContext, messageId: number, level: number, text: string): void {
  const message = context.store.getMessage(messageId);
  if (!message) return;
  message.summariesEndingHere = { ...(message.summariesEndingHere ?? {}), [String(level)]: text };
  context.store.saveMessage(message);
  context.notify.threadChanged(message.threadId);
}

async function runJob(context: AddonContext, threadId: number, force: boolean): Promise<void> {
  for (let round = 0; round < 4; round++) {
    if (!(await summarizeOnce(context, threadId, force && round === 0))) break;
  }
}

// Perchance's "summarize oldest messages" setting; "ignore oldest messages" turns summaries off for that character.
const wantsSummaries = (character: { fitMessagesInContextMethod?: string }) => character.fitMessagesInContextMethod !== 'dropOld';

export const summaries: AddonModule = {
  manifest: {
    id: 'summaries',
    name: 'Summaries',
    description:
      'Uses the summaries stored in a chat (levels 1 and up) instead of old messages, and writes new ones in the background when the history outgrows the context.',
    version: '1.0.0',
    apiVersion: 1,
    defaultEnabled: true,
  },
  register(context) {
    const forThread = (messages: Message[]) => effectiveSummaries(collectSummaries(messages));

    context.ipc.handle('list', (args) => {
      const threadId = Number((args as { threadId: number }).threadId);
      return collectSummaries(context.store.listMessages(threadId));
    });
    context.ipc.handle('summarizeNow', (args) => {
      const threadId = Number((args as { threadId: number }).threadId);
      const reason = nothingToSummarize(context, threadId);
      if (reason) return { started: false, reason };
      const queued = context.jobs.enqueue({ key: `thread-${threadId}`, label: 'Summarizing chat', run: () => runJob(context, threadId, true) });
      return queued ? { started: true, reason: '' } : { started: false, reason: 'A summary of this chat is already being written.' };
    });
    context.ipc.handle('remove', (args) => {
      const { messageId, level } = args as { messageId: number; level: number };
      const message = context.store.getMessage(messageId);
      if (!message?.summariesEndingHere) return;
      const { [String(level)]: _removed, ...rest } = message.summariesEndingHere;
      message.summariesEndingHere = Object.keys(rest).length ? rest : null;
      context.store.saveMessage(message);
      context.notify.threadChanged(message.threadId);
    });

    return {
      promptSections: (prompt) => {
        if (!wantsSummaries(prompt.character)) return [];
        const effective = forThread(prompt.messages);
        if (!effective.length) return [];
        return [
          {
            id: 'summaries:story',
            text: `Summary of earlier events (oldest first):\n\n${effective.map((entry) => entry.text).join('\n\n')}`,
            position: 'system',
            priority: 50,
          },
        ];
      },
      transformHistory: (prompt, history) => {
        if (!wantsSummaries(prompt.character)) return history;
        const covered = coveredUpTo(forThread(prompt.messages));
        return covered < 0 ? history : history.filter((message) => message.order > covered);
      },
      afterGenerate: (event) => {
        const settings = context.settings.get(DEFAULTS);
        const message = context.store.getMessage(event.messageId);
        if (message) {
          const effective = forThread(context.store.listMessages(event.threadId).filter((candidate) => candidate.order < message.order));
          message.summariesUsed = effective.length ? effective.map((entry) => ({ messageId: entry.messageId, level: entry.level })) : null;
          context.store.saveMessage(message);
        }
        if (!settings.auto) return;
        const data = threadHistory(context, event.threadId);
        if (!data || !wantsSummaries(data.character)) return;
        const covered = coveredUpTo(effectiveSummaries(collectSummaries(data.messages)));
        const backlog = data.history.filter((candidate) => candidate.order > covered).reduce((sum, candidate) => sum + candidate.tokens, 0);
        const budget = Math.max(event.contextTokens - 1500, 1000);
        const level1 = collectSummaries(data.messages);
        if (backlog > settings.triggerRatio * budget || pendingForNextLevel(level1, 1, settings.level2After).length) {
          context.jobs.enqueue({
            key: `thread-${event.threadId}`,
            label: 'Summarizing chat',
            run: () => runJob(context, event.threadId, false),
          });
        }
      },
    };
  },
};
