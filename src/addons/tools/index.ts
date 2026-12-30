import type { AddonContext, AddonModule } from '../../main/addons/api';
import { readVariables, rollDice } from '../../shared/macros';

const MAX_VALUE = 2000;

function variableName(value: unknown): string {
  const name = typeof value === 'string' ? value.trim() : '';
  if (!/^[^\s{}=]{1,80}$/.test(name)) throw new Error('A variable name has no spaces, braces or =');
  return name;
}

function threadOf(context: AddonContext, threadId: number) {
  const thread = context.store.getThread(threadId);
  if (!thread) throw new Error('Thread not found');
  return thread;
}

const nameSchema = { type: 'string', description: 'Name of the variable, without spaces' };

export const tools: AddonModule = {
  manifest: {
    id: 'tools',
    name: 'Basic tools',
    description: 'Tools the model can call in chats that have tools turned on: roll dice, read and set chat variables.',
    version: '1.0.0',
    apiVersion: 1,
    defaultEnabled: true,
  },
  register(context) {
    context.tools.register({
      name: 'roll_dice',
      description: 'Roll dice and get the total. Use it when chance decides what happens.',
      parameters: { type: 'object', properties: { dice: { type: 'string', description: 'Dice notation such as d20 or 2d6+1' } }, required: ['dice'] },
      run: ({ dice }) => {
        const total = typeof dice === 'string' ? rollDice(dice, Math.random) : null;
        if (total === null) throw new Error('Write the dice like d20 or 2d6+1, at most 100 dice');
        return `${String(dice).trim()} = ${total}`;
      },
    });
    context.tools.register({
      name: 'get_variable',
      description: 'Read a variable of this chat, such as a score or a mood.',
      parameters: { type: 'object', properties: { name: nameSchema }, required: ['name'] },
      run: ({ name }, { threadId }) => {
        const key = variableName(name);
        const value = readVariables(threadOf(context, threadId))[key];
        return value === undefined ? `The variable ${key} is not set.` : value;
      },
    });
    context.tools.register({
      name: 'set_variable',
      description: 'Set a variable of this chat to a value, replacing the old one.',
      parameters: { type: 'object', properties: { name: nameSchema, value: { type: 'string' } }, required: ['name', 'value'] },
      sideEffect: true,
      run: ({ name, value }, { threadId }) => {
        const key = variableName(name);
        if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') throw new Error('The value must be text');
        const thread = threadOf(context, threadId);
        context.store.saveThread({ ...thread, variables: { ...readVariables(thread), [key]: String(value).slice(0, MAX_VALUE) } });
        context.notify.threadChanged(threadId);
        return `${key} is now ${String(value).slice(0, MAX_VALUE)}`;
      },
    });
    return {};
  },
};
