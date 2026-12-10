import { useContext, useMemo, useState } from 'react';
import type { CharacterSummary, JobInfo, ThreadSummary } from '../shared/types';
import Avatar from './Avatar';
import Icon from './Icon';
import { AddonsContext, Slot } from './slots';
import { timeAgo } from './util';

interface Props {
  characters: CharacterSummary[];
  threads: ThreadSummary[];
  characterId: number | null;
  threadId: number | null;
  jobs: JobInfo[];
  onSelectCharacter: (id: number) => void;
  onSelectThread: (id: number, characterId: number) => void;
  onNewCharacter: () => void;
  onImportLink: () => void;
  onEditCharacter: (id: number) => void;
  onNewThread: (characterId: number) => void;
  onRenameThread: (id: number, name: string) => void;
  onDeleteThread: (id: number) => void;
}

type Tab = 'characters' | 'chats' | 'lore';

export default function Sidebar(props: Props) {
  const [tab, setTab] = useState<Tab>(() => {
    const saved = localStorage.getItem('sidebarTab');
    return saved === 'chats' || saved === 'lore' ? saved : 'characters';
  });
  const [filter, setFilter] = useState('');
  const needle = filter.trim().toLowerCase();
  const shown = useMemo(() => props.characters.filter((character) => character.name.toLowerCase().includes(needle)), [props.characters, needle]);
  const characterById = useMemo(() => new Map(props.characters.map((character) => [character.id, character])), [props.characters]);
  const shownThreads = useMemo(
    () => props.threads.filter((thread) => thread.name.toLowerCase().includes(needle) || (characterById.get(thread.characterId)?.name ?? '').toLowerCase().includes(needle)),
    [props.threads, characterById, needle],
  );
  const current = props.characters.find((character) => character.id === props.characterId);
  const loreOn = useContext(AddonsContext).some((addon) => addon.id === 'lorebook' && addon.enabled && addon.available);

  const openTab = (next: Tab) => {
    setTab(next);
    localStorage.setItem('sidebarTab', next);
  };

  const pickCharacter = (id: number) => {
    props.onSelectCharacter(id);
    openTab('chats');
  };

  return (
    <aside className="sidebar">
      <div className="sidebar-top">
        <nav className="tabs">
          <button type="button" className={tab === 'characters' ? 'active' : ''} onClick={() => openTab('characters')}>
            Characters
          </button>
          <button type="button" className={tab === 'chats' ? 'active' : ''} onClick={() => openTab('chats')}>
            Chats
          </button>
          <button type="button" className={tab === 'lore' ? 'active' : ''} onClick={() => openTab('lore')}>
            Lore
          </button>
        </nav>
        <input
          type="search"
          placeholder={tab === 'characters' ? 'Search characters' : tab === 'chats' ? 'Search chats' : 'Search lore books'}
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
        />
      </div>
      <div className="sidebar-list">
        {tab === 'characters' && (
          <>
            {shown.map((character) => (
              <div key={character.id} className={character.id === props.characterId ? 'card selected' : 'card'}>
                <button type="button" className="card-main" onClick={() => pickCharacter(character.id)}>
                  <Avatar name={character.name} url={character.avatarUrl} size={48} />
                  <span className="card-info">
                    <span className="card-title" title={character.name}>
                      {character.name}
                    </span>
                    <span className="card-sub">
                      {character.threadCount} {character.threadCount === 1 ? 'chat' : 'chats'}
                    </span>
                    <span className="card-foot">
                      <span>{timeAgo(character.lastMessageTime)}</span>
                      <span title="Character ID">#{character.id}</span>
                    </span>
                  </span>
                </button>
                <span className="card-tools">
                  <button type="button" className="icon-btn" title="Edit this character" onClick={() => props.onEditCharacter(character.id)}>
                    <Icon name="pencil" />
                  </button>
                  <button type="button" className="icon-btn" title="New chat with this character" onClick={() => props.onNewThread(character.id)}>
                    <Icon name="plus" />
                  </button>
                </span>
              </div>
            ))}
            {shown.length === 0 && <div className="hint pad">{props.characters.length ? 'No match.' : 'No characters yet. Import an export or create one.'}</div>}
            <div className="pad row">
              <button type="button" onClick={props.onNewCharacter}>
                New character
              </button>
              <button type="button" title="Import a character from a Perchance share link" onClick={props.onImportLink}>
                Import link
              </button>
            </div>
          </>
        )}
        {tab === 'chats' && (
          <>
            <div className="pad">
              <button type="button" className="btn-primary wide" disabled={!current} onClick={() => current && props.onNewThread(current.id)}>
                {current ? `New chat with ${current.name}` : 'New chat'}
              </button>
              {!current && <div className="hint">Pick a character first, or open a chat below.</div>}
            </div>
            {shownThreads.map((thread) => {
              const owner = characterById.get(thread.characterId);
              return (
                <div key={thread.id} className={thread.id === props.threadId ? 'card selected' : 'card'}>
                  <button type="button" className="card-main" onClick={() => props.onSelectThread(thread.id, thread.characterId)}>
                    <Avatar name={owner?.name ?? '?'} url={owner?.avatarUrl} size={48} />
                    <span className="card-info">
                      <span className="card-title" title={thread.name}>
                        {thread.name}
                      </span>
                      <span className="card-sub">
                        {owner?.name ?? 'Unknown'} <span className="card-id">#{thread.characterId}</span>
                      </span>
                      <span className="card-foot">
                        <span>
                          {thread.messageCount} msgs, {timeAgo(thread.lastMessageTime)}
                        </span>
                        <span title="Thread ID">#{thread.id}</span>
                      </span>
                    </span>
                  </button>
                  <span className="card-tools">
                    <button
                      type="button"
                      className="icon-btn"
                      title="Change thread name"
                      onClick={() => {
                        const name = window.prompt('Rename chat', thread.name);
                        if (name) props.onRenameThread(thread.id, name);
                      }}
                    >
                      <Icon name="pencil" />
                    </button>
                    <button type="button" className="icon-btn" title="Edit this character" onClick={() => props.onEditCharacter(thread.characterId)}>
                      <Icon name="user" />
                    </button>
                    <button
                      type="button"
                      className="icon-btn icon-danger"
                      title="Delete this thread"
                      onClick={() => window.confirm(`Delete "${thread.name}"?`) && props.onDeleteThread(thread.id)}
                    >
                      <Icon name="trash" />
                    </button>
                  </span>
                </div>
              );
            })}
            {shownThreads.length === 0 && <div className="hint pad">{props.threads.length ? 'No match.' : 'No chats yet.'}</div>}
          </>
        )}
        {tab === 'lore' && (loreOn ? <Slot name="sidebar.lore" addonId="lorebook" props={{ filter, threadId: props.threadId }} /> : <div className="hint pad">The Lorebook addon is off. Turn it on in Settings.</div>)}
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
