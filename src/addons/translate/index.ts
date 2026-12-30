import { type AddonModule, StopReply } from '../../main/addons/api';
import { stripThinking } from '../../main/core/llm';
import { readGeneration } from '../../shared/generation';
import { limitOr, TRANSLATE_LIMIT_DEFAULTS } from '../../shared/limits';
import type { Message } from '../../shared/types';
import { cleanConfig, hashOf, MAX_RESPONSE_CHARS, serverRequest, translateAround, translatePrompt } from './logic';

const TIMEOUT_MS = 60_000;

export interface TranslationState {
  // Empty when no display language is chosen.
  language: string;
  translated: boolean;
  original: boolean;
}

export const translate: AddonModule = {
  manifest: {
    id: 'translate',
    name: 'Translation',
    description: 'Shows replies in your language while the stored chat stays as the model wrote it, and can translate what you type before the model reads it. Uses the background model or your translation server.',
    version: '1.0.0',
    apiVersion: 1,
    defaultEnabled: false,
  },
  register(context) {
    context.migrate([
      // One translation per message text and language, so swipes back and forth are not translated twice.
      // `input` rows hold what you typed for a message that was stored translated.
      `CREATE TABLE a_translate_texts (
        message_id INTEGER NOT NULL, source TEXT NOT NULL, lang TEXT NOT NULL, text TEXT NOT NULL, input INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (message_id, source, lang)
      );
      CREATE TABLE a_translate_originals (message_id INTEGER PRIMARY KEY);
      CREATE TRIGGER a_translate_message_gone AFTER DELETE ON messages BEGIN
        DELETE FROM a_translate_texts WHERE message_id = OLD.id;
        DELETE FROM a_translate_originals WHERE message_id = OLD.id;
      END`,
    ]);
    const { db } = context.store;
    const config = () => cleanConfig(context.settings.get({}));

    const request = async (source: string, target: string): Promise<string> => {
      const current = config();
      if (current.translator === 'server') {
        const { url, body } = serverRequest(current, source, target);
        // A redirect could take the key to another host.
        const response = await context.fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) });
        if (!response.ok) throw new Error(`The translation server answered ${response.status}.`);
        const answer = await response.text();
        if (answer.length > MAX_RESPONSE_CHARS) throw new Error('The translation answer is too large.');
        const translated = (JSON.parse(answer) as { translatedText?: unknown }).translatedText;
        if (typeof translated !== 'string' || !translated.trim()) throw new Error('The translation server sent no translation.');
        return translated;
      }
      const maxTokens = limitOr(context.settings.get({ ...TRANSLATE_LIMIT_DEFAULTS }).maxTokens, TRANSLATE_LIMIT_DEFAULTS.maxTokens);
      const reply = stripThinking(await context.llm.chat('background', [{ role: 'system', content: translatePrompt(target) }, { role: 'user', content: source }], { temperature: 0.1, maxTokens }));
      if (!reply) throw new Error('The model sent an empty translation.');
      return reply;
    };

    const cached = (message: Message, lang: string) => db.prepare('SELECT text FROM a_translate_texts WHERE message_id = ? AND source = ? AND lang = ?').get(message.id, hashOf(message.message ?? ''), lang) as { text: string } | undefined;
    const showsOriginal = (id: number) => db.prepare('SELECT 1 FROM a_translate_originals WHERE message_id = ?').get(id) !== undefined;
    const store = (id: number, source: string, lang: string, text: string, input: boolean) =>
      db.prepare('INSERT OR REPLACE INTO a_translate_texts (message_id, source, lang, text, input) VALUES (?, ?, ?, ?, ?)').run(id, hashOf(source), lang, text, input ? 1 : 0);
    const changed = (threadId: number) => {
      context.notify.threadChanged(threadId);
      context.events.emit('changed', { threadId });
    };

    const translateMessage = async (id: number): Promise<void> => {
      const { language } = config();
      const message = context.store.getMessage(id);
      if (!language || !message?.message?.trim() || cached(message, language)) return;
      const source = message.message;
      const translated = await translateAround(source, (part) => request(part, language));
      // The message may be gone by now; a row for it would be handed to a later message with the same id.
      if (translated !== source && context.store.getMessage(id)) store(id, source, language, translated, false);
      changed(message.threadId);
    };

    const failed = (threadId: number, error: unknown): string => {
      const message = error instanceof Error ? error.message : String(error);
      context.events.emit('failed', { threadId, message });
      return message;
    };

    context.ipc.handle('state', (args): TranslationState => {
      const { language } = config();
      const message = context.store.getMessage(Number((args as { id: number }).id));
      return { language, translated: Boolean(language && message && cached(message, language)), original: message ? showsOriginal(message.id) : false };
    });
    context.ipc.handle('translate', async (args) => {
      const id = Number((args as { id: number }).id);
      db.prepare('DELETE FROM a_translate_originals WHERE message_id = ?').run(id);
      await translateMessage(id);
    });
    context.ipc.handle('original', (args) => {
      const { id, on } = args as { id: number; on: boolean };
      const message = context.store.getMessage(Number(id));
      if (!message) return;
      db.prepare(on ? 'INSERT OR IGNORE INTO a_translate_originals (message_id) VALUES (?)' : 'DELETE FROM a_translate_originals WHERE message_id = ?').run(message.id);
      changed(message.threadId);
    });
    context.ipc.handle('config', () => config());
    context.ipc.handle('configure', (args) => context.settings.set({ ...cleanConfig(args) }));

    return {
      displayText: (message) => {
        const { language } = config();
        if (!language || showsOriginal(message.id)) return null;
        return cached(message, language)?.text ?? null;
      },
      beforeGenerate: async ({ threadId, messageId }) => {
        const { input, language, modelLanguage } = config();
        if (!input || !language || language === modelLanguage) return;
        const target = context.store.getMessage(messageId);
        const asked = context.store.listMessages(threadId).findLast((message) => target !== undefined && message.order < target.order);
        // Only what you typed: the model wrote the others in its own language. A message is translated once.
        if (!asked || asked.characterId !== -1 || !asked.message?.trim() || asked.hiddenFrom?.includes('ai') || readGeneration(asked.customData)) return;
        if (db.prepare('SELECT 1 FROM a_translate_texts WHERE message_id = ?').get(asked.id)) return;
        const typed = asked.message;
        try {
          const translated = await translateAround(typed, (part) => request(part, modelLanguage));
          const saved = context.store.getMessage(asked.id);
          if (!saved || saved.message !== typed) return;
          store(saved.id, translated, language, typed, true);
          saved.message = translated;
          context.store.saveMessage(saved);
          changed(threadId);
        } catch (error) {
          throw new StopReply(`Your message could not be translated, so no reply was written: ${failed(threadId, error)}`);
        }
      },
      afterGenerate: ({ threadId, messageId }) => {
        const { language } = config();
        const message = context.store.getMessage(messageId);
        if (!language || !message?.message?.trim()) return;
        context.jobs.enqueue({
          key: `message-${messageId}-${hashOf(message.message)}-${language}`,
          label: 'Translating a reply',
          run: () =>
            translateMessage(messageId).catch((error) => {
              failed(threadId, error);
              throw error;
            }),
        });
      },
    };
  },
};
