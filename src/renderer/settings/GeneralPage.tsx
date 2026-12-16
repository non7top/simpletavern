import type { Settings } from '../../shared/types';
import { api } from '../util';

interface Props {
  draft: Settings;
  set: <K extends keyof Settings>(key: K, value: Settings[K]) => void;
  library: string;
}

export default function GeneralPage({ draft, set, library }: Props) {
  return (
    <>
      <label>
        Your name
        <input value={draft.userName} onChange={(event) => set('userName', event.target.value)} />
      </label>
      <h3>Library</h3>
      <div className="row">
        <code className="path">{library}</code>
        <button type="button" onClick={() => void api.library.choose()}>
          Change
        </button>
      </div>
    </>
  );
}
