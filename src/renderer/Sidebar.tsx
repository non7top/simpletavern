import { useMemo, useState } from 'react';
import type { CharacterSummary, JobInfo, ThreadSummary } from '../shared/types';
import Avatar from './Avatar';
import { timeAgo } from './util';

interface Props {
  characters: CharacterSummary[];
  threads: ThreadSummary[];
  characterId: number | null;
  threadId: number | null;
  jobs: JobInfo[];
  onSelectCharacter: (id: number) => void;
  onSelectThread: (id: number) => void;
  onNewCharacter: () => void;
  onEditCharacter: (id: number) => void;
  onNewThread: (characterId: number) => void;
  onRenameThread: (id: number, name: string) => void;
  onDeleteThread: (id: number) => void;
  onImport: () => void;
  onExport: () => void;
  onSettings: () => void;
}

export default function Sidebar(props: Props) {
  const [filter, setFilter] = useState('');
  const shown = useMemo(
    () => props.characters.filter((character) => character.name.toLowerCase().includes(filter.trim().toLowerCase())),
    [props.characters, filter],
  );

  return (
    <aside className="sidebar">
      <div className="sidebar-top">
        <div className="brand">simpletavern</div>
        <div className="row">
          <button type="button" onClick={props.onImport}>
            Import
          </button>
          <button type="button" onClick={props.onExport}>
            Export
          </button>
          <button type="button" onClick={props.onSettings}>
            Settings
          </button>
        </div>
        <input type="search" placeholder="Search characters" value={filter} onChange={(event) => setFilter(event.target.value)} />
      </div>
      <div className="sidebar-list">
        {shown.map((character) => {
          const selected = character.id === props.characterId;
          return (
            <div key={character.id} className={selected ? 'character selected' : 'character'}>
              <button type="button" className="character-row" onClick={() => props.onSelectCharacter(character.id)}>
                <Avatar name={character.name} url={character.avatarUrl} size={32} />
                <span className="character-name">{character.name}</span>
                <span className="hint">{character.threadCount}</span>
              </button>
              {selected && (
                <div className="threads">
                  <div className="row">
                    <button type="button" className="btn-primary" onClick={() => props.onNewThread(character.id)}>
                      New chat
                    </button>
                    <button type="button" onClick={() => props.onEditCharacter(character.id)}>
                      Edit character
                    </button>
                  </div>
                  {props.threads.map((thread) => (
                    <div key={thread.id} className={thread.id === props.threadId ? 'thread selected' : 'thread'}>
                      <button type="button" className="thread-main" onClick={() => props.onSelectThread(thread.id)}>
                        <span className="thread-name">{thread.name}</span>
                        <span className="hint">
                          {thread.messageCount} msgs, {timeAgo(thread.lastMessageTime)}
                        </span>
                      </button>
                      <button
                        type="button"
                        className="btn-plain"
                        onClick={() => {
                          const name = window.prompt('Rename chat', thread.name);
                          if (name) props.onRenameThread(thread.id, name);
                        }}
                      >
                        Rename
                      </button>
                      <button
                        type="button"
                        className="btn-plain btn-danger"
                        onClick={() => window.confirm(`Delete "${thread.name}"?`) && props.onDeleteThread(thread.id)}
                      >
                        Delete
                      </button>
                    </div>
                  ))}
                  {props.threads.length === 0 && <div className="hint">No chats yet.</div>}
                </div>
              )}
            </div>
          );
        })}
        {shown.length === 0 && <div className="hint pad">{props.characters.length ? 'No match.' : 'No characters yet. Import an export or create one.'}</div>}
        <div className="pad">
          <button type="button" onClick={props.onNewCharacter}>
            New character
          </button>
        </div>
      </div>
      {props.jobs.length > 0 && (
        <div className="jobs hint">
          {props.jobs.map((job) => (
            <div key={job.key}>
              {job.state === 'running' ? 'Running: ' : 'Queued: '}
              {job.label}
            </div>
          ))}
        </div>
      )}
    </aside>
  );
}
