import { useEffect, useState } from 'react';
import type { UiRegistry } from '../../shared/addonUi';
import { api } from '../../renderer/util';

function Section() {
  const [count, setCount] = useState<number | null>(null);
  useEffect(() => {
    void api.addons.call('lorebook', 'stats').then((stats) => setCount((stats as { entries: number }).entries));
  }, []);
  return <div className="hint">{count === null ? '...' : `${count} lore entries in the library.`}</div>;
}

export function registerUi(ui: UiRegistry): void {
  ui.slot('settings.section', Section);
}
