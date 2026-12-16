import { useContext, useEffect, useState } from 'react';
import type { AddonError } from '../../shared/types';
import { AddonsContext } from '../slots';
import { api } from '../util';

export default function AddonsPage({ onChanged, onOpen }: { onChanged: () => void; onOpen: (addonId: string) => void }) {
  const addons = useContext(AddonsContext);
  const [errors, setErrors] = useState<AddonError[]>([]);

  useEffect(() => {
    void api.addons.errors().then(setErrors);
  }, []);

  return (
    <>
      <span className="hint">An addon that is on and has settings gets its own page in the list on the left.</span>
      {addons.map((addon) => (
        <div key={addon.id} className="addon">
          <label className="check">
            <input type="checkbox" checked={addon.enabled} disabled={!addon.canDisable} onChange={(event) => void api.addons.setEnabled(addon.id, event.target.checked).then(onChanged)} />
            <span>
              <strong>{addon.name}</strong> <span className="hint">v{addon.version}</span>
              <span className="hint block">{addon.description}</span>
              {!addon.available && <span className="error block">Needs: {addon.requires.join(', ')}</span>}
            </span>
          </label>
          {addon.enabled && addon.available && (
            <button type="button" className="btn-plain" onClick={() => onOpen(addon.id)}>
              Settings
            </button>
          )}
        </div>
      ))}
      {errors.length > 0 && (
        <div className="error">
          {errors.slice(-5).map((entry) => (
            <div key={`${entry.at}-${entry.addonId}`}>
              {entry.addonId} ({entry.hook}): {entry.message}
            </div>
          ))}
        </div>
      )}
    </>
  );
}
