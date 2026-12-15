import { matchingProfile } from '../shared/profiles';
import type { Settings } from '../shared/types';
import { api } from './util';

interface Props {
  settings: Settings;
  onSaved: (settings: Settings) => void;
  onError: (text: string) => void;
}

// Switches the whole connection (address, key, models, mode, template) to a saved profile.
export default function ProfileSwitch({ settings, onSaved, onError }: Props) {
  const names = Object.keys(settings.profiles ?? {});
  if (names.length === 0) return null;
  const current = matchingProfile(settings, settings.profiles);
  return (
    <select
      className="profile-switch"
      title="Connection profile"
      value={current ?? ''}
      onChange={(event) => {
        const profile = settings.profiles[event.target.value];
        if (profile) void api.settings.save({ ...profile }).then(onSaved, (failure) => onError(String(failure instanceof Error ? failure.message : failure)));
      }}
    >
      {current === null && <option value="">Custom connection</option>}
      {names.map((name) => (
        <option key={name} value={name}>
          {name}
        </option>
      ))}
    </select>
  );
}
