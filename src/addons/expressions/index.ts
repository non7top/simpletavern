import { createHash } from 'node:crypto';
import type { AddonModule } from '../../main/addons/api';
import { stripThinking } from '../../main/core/llm';
import { EXPRESSION_LIMIT_DEFAULTS, limitOr } from '../../shared/limits';
import type { Message } from '../../shared/types';
import { classifyMessages, cleanName, keywordPick, NEUTRAL, readAnswer } from './logic';

export const DEFAULTS = { method: 'model' as 'model' | 'keywords', show: true };
export type ExpressionSettings = typeof DEFAULTS;

export interface Shown {
  name: string;
  emotion: string;
  image: string;
}

const MAX_IMAGE_CHARS = 8 * 1024 * 1024;

export const expressions: AddonModule = {
  manifest: {
    id: 'expressions',
    name: 'Expressions',
    description: 'Shows a picture of the character beside the chat that follows the mood of the newest reply. Add the pictures in the character dialog.',
    version: '1.0.0',
    apiVersion: 1,
    defaultEnabled: true,
  },
  register(context) {
    context.migrate([
      `CREATE TABLE a_expressions_images (character_id INTEGER NOT NULL, emotion TEXT NOT NULL, image TEXT NOT NULL, PRIMARY KEY (character_id, emotion));
      CREATE TABLE a_expressions_picks (message_id INTEGER NOT NULL, text_hash TEXT NOT NULL, emotion TEXT NOT NULL, PRIMARY KEY (message_id, text_hash));
      CREATE TRIGGER a_expressions_character_gone AFTER DELETE ON characters BEGIN
        DELETE FROM a_expressions_images WHERE character_id = OLD.id;
      END;
      CREATE TRIGGER a_expressions_message_gone AFTER DELETE ON messages BEGIN
        DELETE FROM a_expressions_picks WHERE message_id = OLD.id;
      END`,
    ]);
    const { db } = context.store;
    const settings = () => context.settings.get({ ...DEFAULTS });
    const limit = (key: keyof typeof EXPRESSION_LIMIT_DEFAULTS) => limitOr(context.settings.get({ ...EXPRESSION_LIMIT_DEFAULTS })[key], EXPRESSION_LIMIT_DEFAULTS[key]);
    // A pick asked for by looking at a chat is tried once, so an unreachable server is not asked on every redraw.
    const tried = new Set<string>();

    const emotionsOf = (characterId: number) => (db.prepare('SELECT emotion FROM a_expressions_images WHERE character_id = ? ORDER BY emotion').all(characterId) as { emotion: string }[]).map((row) => row.emotion);
    const imageOf = (characterId: number, emotion: string) => (db.prepare('SELECT image FROM a_expressions_images WHERE character_id = ? AND emotion = ?').get(characterId, emotion) as { image: string } | undefined)?.image;
    // Keyed by the text, so each swiped version keeps its own pick.
    const hashOf = (message: Message) => createHash('sha1').update(message.message).digest('hex');
    const pickOf = (message: Message) => (db.prepare('SELECT emotion FROM a_expressions_picks WHERE message_id = ? AND text_hash = ?').get(message.id, hashOf(message)) as { emotion: string } | undefined)?.emotion;
    const isReply = (message: Message) => message.characterId > 0 && message.message.trim() !== '' && !message.hiddenFrom?.includes('user');

    const classify = async (messageId: number): Promise<void> => {
      const message = context.store.getMessage(messageId);
      if (!message || !isReply(message) || pickOf(message)) return;
      const available = emotionsOf(message.characterId);
      if (!available.length) return;
      const hash = hashOf(message);
      const name = context.store.getCharacter(message.characterId)?.name ?? '';
      const answer = stripThinking(await context.llm.chat('background', classifyMessages(name, message.message.slice(-limit('replyChars')), available), { temperature: 0, maxTokens: limit('pickTokens') }));
      // The reply may have been changed or deleted while the model was thinking.
      const current = context.store.getMessage(messageId);
      if (!current || hashOf(current) !== hash) return;
      db.prepare('INSERT OR REPLACE INTO a_expressions_picks (message_id, text_hash, emotion) VALUES (?, ?, ?)').run(messageId, hash, readAnswer(answer, available));
      context.events.emit('changed', { threadId: current.threadId });
    };
    const enqueue = (message: Message) => context.jobs.enqueue({ key: `pick-${message.id}-${hashOf(message)}`, label: 'Choosing an expression', run: () => classify(message.id) });
    const wanted = (message: Message) => settings().show && settings().method === 'model' && isReply(message) && !pickOf(message) && emotionsOf(message.characterId).length > 0;

    const shown = (threadId: number): Shown | null => {
      const { method, show } = settings();
      if (!show) return null;
      const replies = context.store.listMessages(threadId).filter(isReply).reverse();
      const newest = replies[0];
      if (!newest) return null;
      const available = emotionsOf(newest.characterId);
      if (!available.length) return null;
      let emotion: string | undefined;
      if (method === 'keywords') emotion = keywordPick(newest.message, available);
      else {
        const key = `${newest.id}-${hashOf(newest)}`;
        if (wanted(newest) && !tried.has(key)) {
          tried.add(key);
          enqueue(newest);
        }
        // Until the model answers, the character keeps the face of their last judged reply.
        for (const reply of replies) {
          if (reply.characterId !== newest.characterId) continue;
          emotion = pickOf(reply);
          if (emotion) break;
        }
      }
      const found = [emotion, NEUTRAL].find((candidate) => candidate && available.includes(candidate));
      if (!found) return null;
      return { name: context.store.getCharacter(newest.characterId)?.name ?? '', emotion: found, image: imageOf(newest.characterId, found) as string };
    };

    const characterOf = (args: unknown) => Number((args as { characterId: number }).characterId);
    const list = (characterId: number) => db.prepare('SELECT emotion, image FROM a_expressions_images WHERE character_id = ? ORDER BY emotion').all(characterId) as { emotion: string; image: string }[];

    context.ipc.handle('current', (args) => shown(Number((args as { threadId: number }).threadId)));
    context.ipc.handle('list', (args) => list(characterOf(args)));
    context.ipc.handle('set', (args) => {
      const { emotion, image } = args as { emotion?: unknown; image?: unknown };
      const characterId = characterOf(args);
      const name = cleanName(emotion);
      if (!context.store.getCharacter(characterId)) throw new Error('Character not found');
      if (!name) throw new Error('An emotion name has letters, digits, spaces, - or _, up to 30.');
      if (typeof image !== 'string' || !/^data:image\/[a-z0-9.+-]+;base64,/i.test(image) || image.length > MAX_IMAGE_CHARS) throw new Error('Choose an image file of up to 6 MB.');
      db.prepare('INSERT OR REPLACE INTO a_expressions_images (character_id, emotion, image) VALUES (?, ?, ?)').run(characterId, name, image);
      context.events.emit('changed');
    });
    context.ipc.handle('remove', (args) => {
      db.prepare('DELETE FROM a_expressions_images WHERE character_id = ? AND emotion = ?').run(characterOf(args), String((args as { emotion: string }).emotion));
      context.events.emit('changed');
    });
    context.ipc.handle('settings', () => settings());
    context.ipc.handle('configure', (args) => {
      const { method, show } = (args ?? {}) as Partial<ExpressionSettings>;
      context.settings.set({ ...(method === 'model' || method === 'keywords' ? { method } : {}), ...(typeof show === 'boolean' ? { show } : {}) });
      context.events.emit('changed');
    });

    return {
      afterGenerate: ({ messageId }) => {
        const message = context.store.getMessage(messageId);
        if (message && wanted(message)) enqueue(message);
      },
    };
  },
};
