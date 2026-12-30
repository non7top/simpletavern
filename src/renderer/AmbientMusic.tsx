import { useEffect, useRef, useState } from 'react';
import { type MusicPrefs, musicTracks, readMusicPrefs } from './music';

const KEY = 'ambientMusic';

export default function AmbientMusic({ music }: { music: unknown }) {
  const tracks = musicTracks(music);
  const [prefs, setPrefs] = useState(() => readMusicPrefs(localStorage.getItem(KEY)));
  const [index, setIndex] = useState(0);
  const [failed, setFailed] = useState<string[]>([]);
  const [focused, setFocused] = useState(() => document.hasFocus());
  const audio = useRef<HTMLAudioElement>(null);
  const track = tracks[index % (tracks.length || 1)];
  const playing = prefs.on && !(prefs.stopOnBlur && !focused);

  const set = (patch: Partial<MusicPrefs>) => {
    const next = { ...prefs, ...patch };
    localStorage.setItem(KEY, JSON.stringify(next));
    setPrefs(next);
  };

  useEffect(() => {
    const focus = () => setFocused(true);
    const blur = () => setFocused(false);
    window.addEventListener('focus', focus);
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('focus', focus);
      window.removeEventListener('blur', blur);
    };
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new track has to be started
  useEffect(() => {
    const element = audio.current;
    if (!element) return;
    element.volume = prefs.volume;
    // A refused or broken track is reported by onError.
    if (playing) element.play().catch(() => undefined);
    else element.pause();
  }, [playing, prefs.volume, track]);

  if (!track) return null;

  const next = (skip: string[]) => {
    for (let step = 1; step <= tracks.length; step += 1) {
      const candidate = (index + step) % tracks.length;
      if (skip.includes(tracks[candidate])) continue;
      // The same address does not reload the element, so it is started again by hand.
      if (tracks[candidate] === track && audio.current?.ended) void audio.current.play().catch(() => undefined);
      return setIndex(candidate);
    }
  };

  return (
    <div className="ambient-music">
      <button
        type="button"
        aria-pressed={prefs.on}
        title="Play the character's scene music. Nothing is loaded while this is off."
        onClick={() => {
          setFailed([]);
          set({ on: !prefs.on });
        }}
      >
        {prefs.on ? 'Music: on' : 'Music: off'}
      </button>
      {prefs.on && (
        <>
          <button type="button" aria-pressed={prefs.muted} onClick={() => set({ muted: !prefs.muted })}>
            {prefs.muted ? 'Unmute' : 'Mute'}
          </button>
          <input type="range" aria-label="Music volume" title="Music volume" min={0} max={1} step={0.05} value={prefs.volume} onChange={(event) => set({ volume: Number(event.target.value) })} />
          {tracks.length > 1 && (
            <button type="button" title="Next track of the playlist" onClick={() => next([])}>
              Next ({(index % tracks.length) + 1}/{tracks.length})
            </button>
          )}
          <label className="check">
            <input type="checkbox" checked={prefs.stopOnBlur} onChange={(event) => set({ stopOnBlur: event.target.checked })} />
            <span>Stop when not focused</span>
          </label>
          {failed.includes(track) && <span className="error">This music cannot be played.</span>}
          <audio
            ref={audio}
            src={track}
            muted={prefs.muted}
            loop={tracks.length === 1}
            onEnded={() => next(failed)}
            onError={() => {
              const broken = [...failed, track];
              setFailed(broken);
              next(broken);
            }}
          />
        </>
      )}
    </div>
  );
}
