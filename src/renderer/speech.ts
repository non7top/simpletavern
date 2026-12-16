import type { SpeechSettings } from '../shared/speech';
import { speakableText } from '../shared/speech';

export const speechAvailable = (): boolean => typeof window !== 'undefined' && 'speechSynthesis' in window;

// The system voices. The list can be empty until the system has loaded it, so callers also listen for `voiceschanged`.
export const systemVoices = (): SpeechSynthesisVoice[] => (speechAvailable() ? window.speechSynthesis.getVoices() : []);

export function onVoicesChanged(listener: () => void): () => void {
  if (!speechAvailable()) return () => undefined;
  window.speechSynthesis.addEventListener('voiceschanged', listener);
  return () => window.speechSynthesis.removeEventListener('voiceschanged', listener);
}

export const stopSpeaking = (): void => {
  if (speechAvailable()) window.speechSynthesis.cancel();
};

// Reads one message. `voiceName` is a system voice name; empty or unknown uses the default voice.
export function speak(text: string, voiceName: string, settings: SpeechSettings, onEnd?: () => void): boolean {
  const clean = speakableText(text, settings.readActions);
  if (!speechAvailable() || !clean) return false;
  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(clean);
  const voice = systemVoices().find((candidate) => candidate.name === voiceName);
  if (voice) utterance.voice = voice;
  utterance.rate = settings.rate;
  utterance.pitch = settings.pitch;
  if (onEnd) {
    utterance.onend = onEnd;
    utterance.onerror = onEnd;
  }
  window.speechSynthesis.speak(utterance);
  return true;
}
