import { describe, expect, it } from 'vitest';
import { cleanQuickReplies, quickRepliesFor } from './quickReplies';

const button = (name: string) => ({ name, message: `/echo ${name}`, insertionType: 'replace', autoSend: true, type: 'message' });

describe('quick reply sets', () => {
  it('drops buttons without a name or a message', () => {
    const [set] = cleanQuickReplies([{ name: 'A', buttons: [button('ok'), { name: '', message: 'x' }, { name: 'empty', message: ' ' }] }]);
    expect(set.buttons.map((entry) => entry.name)).toEqual(['ok']);
    expect(set.enabled).toBe(true);
  });

  it('gives a chat the global sets and those of its characters', () => {
    const sets = cleanQuickReplies([
      { buttons: [button('global')] },
      { characterIds: [2], buttons: [button('two')] },
      { characterIds: [3], buttons: [button('three')] },
      { enabled: false, buttons: [button('off')] },
    ]);
    expect(quickRepliesFor(sets, [1, 2]).map((entry) => entry.name)).toEqual(['global', 'two']);
  });
});
