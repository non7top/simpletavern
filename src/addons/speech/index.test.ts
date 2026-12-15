import { describe, expect, it, vi } from 'vitest';
import type { AddonContext } from '../../main/addons/api';
import { speech } from './index';

function setup(settings: Record<string, string> = {}) {
  const handlers = new Map<string, (args: unknown) => Promise<unknown>>();
  const llm = {
    transcribe: vi.fn(async () => 'hello there'),
    synthesize: vi.fn(async () => ({ audio: new Uint8Array([1, 2, 3]), mime: 'audio/mpeg' })),
  };
  const context = {
    settings: { get: (defaults: object) => ({ ...defaults, ...settings }) },
    llm,
    ipc: { handle: (verb: string, handler: (args: unknown) => Promise<unknown>) => void handlers.set(verb, handler) },
  } as unknown as AddonContext;
  speech.register(context);
  const call = (verb: string, args: unknown) => {
    const handler = handlers.get(verb);
    if (!handler) throw new Error(`no handler ${verb}`);
    return handler(args);
  };
  return { call, llm };
}

describe('speech addon', () => {
  it('sends a recording to the speech-to-text model and returns the words', async () => {
    const { call, llm } = setup({ sttModel: 'whisper-1' });
    expect(await call('transcribe', { audio: Buffer.from('abc').toString('base64'), mime: 'audio/webm' })).toEqual({ text: 'hello there' });
    expect(llm.transcribe).toHaveBeenCalledWith('whisper-1', Buffer.from('abc'), 'audio/webm');
  });

  it('refuses without a model, and for an empty recording, without calling the server', async () => {
    const none = setup();
    await expect(none.call('transcribe', { audio: 'YWJj' })).rejects.toThrow('speech-to-text model');
    await expect(none.call('synthesize', { text: 'Hi' })).rejects.toThrow('text-to-speech model');
    const empty = setup({ sttModel: 'm' });
    await expect(empty.call('transcribe', { audio: '' })).rejects.toThrow('empty');
    expect(none.llm.transcribe).not.toHaveBeenCalled();
    expect(none.llm.synthesize).not.toHaveBeenCalled();
    expect(empty.llm.transcribe).not.toHaveBeenCalled();
  });

  it('turns text into audio with the character voice, else the default voice', async () => {
    const { call, llm } = setup({ ttsModel: 'tts-1', ttsVoice: 'alloy' });
    expect(await call('synthesize', { text: 'Hi', voice: 'nova' })).toEqual({ audio: 'AQID', mime: 'audio/mpeg' });
    expect(llm.synthesize).toHaveBeenLastCalledWith('tts-1', 'nova', 'Hi');
    await call('synthesize', { text: 'Hi' });
    expect(llm.synthesize).toHaveBeenLastCalledWith('tts-1', 'alloy', 'Hi');
  });
});
