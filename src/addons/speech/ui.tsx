import { useCallback, useEffect, useRef, useState } from 'react';
import type { SlotProps, UiRegistry } from '../../shared/addonUi';
import { cleanSpeech, speakableText, type SpeechSettings, voiceFor } from '../../shared/speech';
import { bus } from '../../renderer/bus';
import { onVoicesChanged, speak, speechAvailable, stopSpeaking, systemVoices } from '../../renderer/speech';
import { api, errorText } from '../../renderer/util';

type Stored = Record<string, unknown> & { sttModel?: string; ttsModel?: string; ttsVoice?: string };

let stored: Stored = {};
let loaded: Promise<void> | null = null;
let activeAudio: HTMLAudioElement | null = null;

const load = (): Promise<void> => {
  loaded ??= api.settings.get().then((settings) => {
    stored = (settings.addonSettings.speech ?? {}) as Stored;
  });
  return loaded;
};

async function update(patch: Record<string, unknown>): Promise<void> {
  await load();
  stored = { ...stored, ...patch };
  await api.settings.save({ addonSettings: { speech: stored } });
  bus.emit('speech:settings');
}

function useStored(): [Stored, SpeechSettings] {
  const [, bump] = useState(0);
  useEffect(() => {
    void load().then(() => bump((value) => value + 1));
    return bus.on('speech:settings', () => bump((value) => value + 1));
  }, []);
  return [stored, cleanSpeech(stored)];
}

function useVoices(): SpeechSynthesisVoice[] {
  const [voices, setVoices] = useState(systemVoices);
  useEffect(() => onVoicesChanged(() => setVoices(systemVoices())), []);
  return voices;
}

let speaking = false;
const finish = () => {
  activeAudio = null;
  speaking = false;
  bus.emit('speech:state');
};

function stop(): void {
  stopSpeaking();
  if (activeAudio) {
    activeAudio.pause();
    activeAudio = null;
  }
  if (speaking) finish();
}

async function say(text: string, characterId: number): Promise<void> {
  await load();
  const settings = cleanSpeech(stored);
  const clean = speakableText(text, settings.readActions);
  if (!clean) return;
  stop();
  speaking = true;
  bus.emit('speech:state');
  const voice = voiceFor(settings, characterId);
  try {
    if (stored.ttsModel?.trim()) {
      const { audio, mime } = (await api.addons.call('speech', 'synthesize', { text: clean, voice: voice || stored.ttsVoice })) as { audio: string; mime: string };
      const element = new Audio(`data:${mime};base64,${audio}`);
      element.playbackRate = settings.rate;
      element.onended = finish;
      element.onerror = finish;
      activeAudio = element;
      await element.play();
    } else if (!speak(text, voice, settings, finish)) {
      finish();
    }
  } catch (error) {
    finish();
    throw error;
  }
}

function VoiceSelect({ value, onChange, label }: { value: string; onChange: (voice: string) => void; label: string }) {
  const voices = useVoices();
  return (
    <label>
      {label}
      <select value={value} onChange={(event) => onChange(event.target.value)}>
        <option value="">System default</option>
        {value && !voices.some((voice) => voice.name === value) && <option value={value}>{value} (not installed)</option>}
        {voices.map((voice) => (
          <option key={voice.voiceURI} value={voice.name}>
            {voice.name} ({voice.lang})
          </option>
        ))}
      </select>
    </label>
  );
}

function Section() {
  const [raw, settings] = useStored();
  const [error, setError] = useState('');
  const save = (patch: Record<string, unknown>) => void update(patch).catch((failure) => setError(errorText(failure)));
  return (
    <div className="form">
      <label className="check">
        <input type="checkbox" checked={settings.auto} onChange={(event) => save({ auto: event.target.checked })} /> Read every new reply aloud
      </label>
      <label className="check">
        <input type="checkbox" checked={settings.readActions} onChange={(event) => save({ readActions: event.target.checked })} /> Also read text between asterisks
      </label>
      <span className="hint">Thoughts in [brackets], image prompts, HTML tags and code blocks are never read.</span>
      {!speechAvailable() && <span className="hint">This system has no voices for the browser speech API. Use a text-to-speech server below.</span>}
      <VoiceSelect label="Voice" value={settings.voice} onChange={(voice) => save({ voice })} />
      <VoiceSelect label="Narrator voice" value={settings.narratorVoice} onChange={(narratorVoice) => save({ narratorVoice })} />
      <span className="hint">A voice for one character is set in that character's dialog.</span>
      <label>
        Speed ({settings.rate})
        <input type="range" min="0.5" max="2" step="0.1" value={settings.rate} onChange={(event) => save({ rate: Number(event.target.value) })} />
      </label>
      <label>
        Pitch ({settings.pitch})
        <input type="range" min="0.5" max="2" step="0.1" value={settings.pitch} onChange={(event) => save({ pitch: Number(event.target.value) })} />
      </label>
      <button type="button" onClick={() => void say('This is how the voice sounds.', 0).catch((failure) => setError(errorText(failure)))}>
        Test the voice
      </button>
      <h4>Servers (optional)</h4>
      <span className="hint">Empty means everything stays on this computer. A name here sends text (for speech) or your recording (for the microphone button) to the server address in Settings.</span>
      <label>
        Text-to-speech model
        <input defaultValue={String(raw.ttsModel ?? '')} onBlur={(event) => save({ ttsModel: event.target.value.trim() })} placeholder="for example tts-1, empty uses the system voices" />
      </label>
      <label>
        Text-to-speech voice name on the server
        <input defaultValue={String(raw.ttsVoice ?? '')} onBlur={(event) => save({ ttsVoice: event.target.value.trim() })} placeholder="for example alloy" />
      </label>
      <label>
        Speech-to-text model
        <input defaultValue={String(raw.sttModel ?? '')} onBlur={(event) => save({ sttModel: event.target.value.trim() })} placeholder="for example whisper-1, empty hides the microphone button" />
      </label>
      {error && <div className="error">{error}</div>}
    </div>
  );
}

function ReadButton({ message, text }: SlotProps['message.actions']) {
  const [, tick] = useState(0);
  const [error, setError] = useState('');
  const [mine, setMine] = useState(false);
  useEffect(() => bus.on('speech:state', () => tick((value) => value + 1)), []);
  const playing = mine && speaking;
  return (
    <>
      <button
        type="button"
        className="btn-plain"
        title={error || (playing ? 'Stop reading' : 'Read this message aloud')}
        onClick={() => {
          setError('');
          if (playing) return stop();
          setMine(true);
          void say(text, message.characterId).catch((failure) => setError(errorText(failure)));
        }}
      >
        {playing ? 'Stop' : 'Read'}
      </button>
    </>
  );
}

function VoiceField({ characterId }: SlotProps['character.fields']) {
  const [, settings] = useStored();
  if (characterId === null) return null;
  const current = settings.voices[String(characterId)] ?? '';
  return (
    <VoiceSelect
      label="Voice that reads this character's messages aloud"
      value={current}
      onChange={(voice) => {
        const voices = { ...settings.voices, [String(characterId)]: voice };
        if (!voice) delete voices[String(characterId)];
        void update({ voices });
      }}
    />
  );
}

function Microphone({ insertText }: SlotProps['composer.actions']) {
  const [raw] = useStored();
  const [state, setState] = useState<'idle' | 'recording' | 'sending'>('idle');
  const [error, setError] = useState('');
  const recorder = useRef<MediaRecorder | null>(null);

  const start = useCallback(async () => {
    setError('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const chunks: Blob[] = [];
      const next = new MediaRecorder(stream);
      next.ondataavailable = (event) => chunks.push(event.data);
      next.onstop = () => {
        for (const track of stream.getTracks()) track.stop();
        setState('sending');
        void new Blob(chunks, { type: next.mimeType })
          .arrayBuffer()
          .then((buffer) => api.addons.call('speech', 'transcribe', { audio: btoa(String.fromCharCode(...new Uint8Array(buffer))), mime: next.mimeType }))
          .then((result) => insertText((result as { text: string }).text))
          .catch((failure) => setError(errorText(failure)))
          .finally(() => setState('idle'));
      };
      recorder.current = next;
      next.start();
      setState('recording');
    } catch (failure) {
      setError(errorText(failure));
    }
  }, [insertText]);

  if (!String(raw.sttModel ?? '').trim()) return null;
  return (
    <button
      type="button"
      className={state === 'recording' ? 'btn-danger-solid' : 'btn-plain'}
      disabled={state === 'sending'}
      title={error || 'Record your voice and add the words to the message. Click again to stop.'}
      onClick={() => (state === 'recording' ? recorder.current?.stop() : void start())}
    >
      {state === 'recording' ? 'Stop recording' : state === 'sending' ? 'Writing...' : 'Mic'}
    </button>
  );
}

export function registerUi(ui: UiRegistry): void {
  ui.slot('settings.section', Section);
  ui.slot('message.actions', ReadButton);
  ui.slot('character.fields', VoiceField);
  ui.slot('composer.actions', Microphone);
  ui.services.provide('speech', { say, stop, isSpeaking: () => speaking });
  ui.events.on('core:reply', (payload) => {
    const { threadId, messageId } = payload as { threadId: number; messageId: number };
    void load().then(async () => {
      if (cleanSpeech(stored).auto !== true) return;
      const message = (await api.messages.list(threadId)).find((candidate) => candidate.id === messageId);
      if (message) await say(message.message, message.characterId);
    });
  });
}
