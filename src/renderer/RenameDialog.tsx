import { useState } from 'react';
import Dialog from './Dialog';

interface Props {
  title: string;
  initial: string;
  onSave: (name: string) => void;
  onClose: () => void;
}

// Electron has no window.prompt, so renaming asks in the app itself.
export default function RenameDialog({ title, initial, onSave, onClose }: Props) {
  const [name, setName] = useState(initial);
  const save = () => {
    const trimmed = name.trim();
    if (!trimmed) return;
    onSave(trimmed);
    onClose();
  };

  return (
    <Dialog title={title} onClose={onClose}>
      <label>
        Name
        <input
          autoFocus
          value={name}
          onChange={(event) => setName(event.target.value)}
          onFocus={(event) => event.target.select()}
          onKeyDown={(event) => event.key === 'Enter' && save()}
        />
      </label>
      <div className="row">
        <button type="button" className="btn-primary" disabled={!name.trim()} onClick={save}>
          Save
        </button>
        <button type="button" onClick={onClose}>
          Cancel
        </button>
      </div>
    </Dialog>
  );
}
