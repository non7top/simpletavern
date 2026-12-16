import type { AddonModule } from '../../main/addons/api';

export const DEFAULTS = { sttModel: '', ttsModel: '', ttsVoice: '' };

const MAX_AUDIO_BYTES = 25 * 1024 * 1024;
const MAX_SPEECH_CHARS = 4000;

const text = (value: unknown): string => (typeof value === 'string' ? value : '');

// The browser side (voices, buttons, recording) is in ui.tsx. This side only talks to an HTTP server when the user has named a model for it.
export const speech: AddonModule = {
  manifest: {
    id: 'speech',
    name: 'Speech',
    description: 'Reads replies aloud with the system voices, or with a text-to-speech server, and types what you say into the message box.',
    version: '1.0.0',
    apiVersion: 1,
    defaultEnabled: false,
  },
  register(context) {
    context.ipc.handle('transcribe', async (args) => {
      const { audio, mime } = (args ?? {}) as { audio?: unknown; mime?: unknown };
      const model = text(context.settings.get(DEFAULTS).sttModel).trim();
      if (!model) throw new Error('Name a speech-to-text model in Settings first.');
      const bytes = Buffer.from(text(audio), 'base64');
      if (!bytes.length || bytes.length > MAX_AUDIO_BYTES) throw new Error('The recording is empty or too long.');
      return { text: await context.llm.transcribe(model, bytes, text(mime) || 'audio/webm') };
    });
    context.ipc.handle('synthesize', async (args) => {
      const { text: input, voice } = (args ?? {}) as { text?: unknown; voice?: unknown };
      const settings = context.settings.get(DEFAULTS);
      const model = text(settings.ttsModel).trim();
      if (!model) throw new Error('Name a text-to-speech model in Settings first.');
      const result = await context.llm.synthesize(model, text(voice) || text(settings.ttsVoice), text(input).slice(0, MAX_SPEECH_CHARS));
      return { audio: Buffer.from(result.audio).toString('base64'), mime: result.mime };
    });
    return undefined;
  },
};
