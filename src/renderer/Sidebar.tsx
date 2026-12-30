import { useContext, useMemo, useRef, useState } from 'react';
import { type CharacterSort, matchesFilter, parseTags, sortLibrary, tagCounts } from '../shared/characterLibrary';
import { CHAT_SORTS, type ChatSort, chatSort, sortChats } from '../shared/chatList';
import type { CharacterSummary, JobInfo, NewChatOptions, ThreadSummary } from '../shared/types';
import Avatar from './Avatar';
import Icon from './Icon';
import MessageMatches from './MessageMatches';
import { AddonsContext, Slot } from './slots';
import { api, errorText, timeAgo } from './util';

interface Props {
  characters: CharacterSummary[];
  threads: ThreadSummary[];
  characterId: number | null;
  threadId: number | null;
  jobs: JobInfo[];
  tab: Tab;
  onTab: (tab: Tab) => void;
  editingId: number | null;
  onOpenCharacter: (id: number) => void;
  // With a message id the chat is scrolled to that message.
  onSelectThread: (id: number, characterId: number, messageId?: number) => void;
  onImportChat: (characterId: number) => void;
  onNewCharacter: () => void;
  onImportLink: () => void;
  onImportCard: () => void;
  onEditCharacter: (id: number) => void;
  onNewThread: (characterId: number, options?: NewChatOptions) => void;
  onRenameThread: (id: number, name: string) => void;
  onDeleteThread: (id: number) => void;
  onCharactersDeleted: (ids: number[]) => void;
}

export type Tab = 'characters' | 'chats' | 'lore';

// A portrait avatar keeps its 2:3 shape at the same height as the others.
const thumb = (character: Pick<CharacterSummary, 'avatarShape'>) => (character.avatarShape === 'portrait' ? { size: 32, shape: 'portrait' } : { size: 48, shape: character.avatarShape });

export default function Sidebar(props: Props) {
  const { tab, onTab: openTab } = props;
  const [filter, setFilter] = useState('');
  const [renamingId, setRenamingId] = useState<number | null>(null);
  const [draft, setDraft] = useState('');
  const renameSettled = useRef(false);
  const [sort, setSortState] = useState<CharacterSort>(() => {
    const saved = localStorage.getItem('simpletavern.characterSort');
    return saved === 'name' || saved === 'created' ? saved : 'recent';
  });
  const [activeTags, setActiveTags] = useState<string[]>([]);
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const [pickedIds, setPickedIds] = useState<Set<number>>(new Set());
  const [tagText, setTagText] = useState('');
  const [note, setNote] = useState('');
  const setSort = (next: CharacterSort) => {
    setSortState(next);
    localStorage.setItem('simpletavern.characterSort', next);
  };

  const startRename = (thread: ThreadSummary) => {
    renameSettled.current = false;
    setDraft(thread.name);
    setRenamingId(thread.id);
  };

  // Enter, Escape and leaving the field can all fire for one edit, so only the first counts.
  const finishRename = (thread: ThreadSummary, save: boolean) => {
    if (renameSettled.current) return;
    renameSettled.current = true;
    setRenamingId(null);
    const name = draft.trim();
    if (save && name && name !== thread.name) props.onRenameThread(thread.id, name);
  };
  const needle = filter.trim().toLowerCase();
  const listed = useMemo(() => props.characters.filter((character) => !character.hidden), [props.characters]);
  const shown = useMemo(
    () => sortLibrary(listed.filter((character) => matchesFilter(character, { needle, tags: activeTags, favoritesOnly })), sort),
    [listed, needle, activeTags, favoritesOnly, sort],
  );
  const tags = useMemo(() => tagCounts(listed), [listed]);
  const picked = shown.filter((character) => pickedIds.has(character.id));
  const failed = (error: unknown) => setNote(errorText(error));
  const bulk = (run: () => Promise<unknown>) => {
    setNote('');
    run().catch(failed);
  };
  const characterById = useMemo(() => new Map(props.characters.map((character) => [character.id, character])), [props.characters]);
  const [threadSort, setThreadSortState] = useState<ChatSort>(() => chatSort(localStorage.getItem('simpletavern.chatSort')));
  const setThreadSort = (next: ChatSort) => {
    setThreadSortState(next);
    localStorage.setItem('simpletavern.chatSort', next);
  };
  // 0 shows the chats of every character.
  const [chatsOf, setChatsOf] = useState(0);
  const chatOwners = useMemo(
    () => props.characters.filter((character) => props.threads.some((thread) => thread.characterId === character.id)).sort((a, b) => a.name.localeCompare(b.name)),
    [props.characters, props.threads],
  );
  // A character whose chats are all gone no longer filters.
  const ownerFilter = chatOwners.some((character) => character.id === chatsOf) ? chatsOf : 0;
  const shownThreads = useMemo(() => {
    const nameOf = (id: number) => characterById.get(id)?.name ?? '';
    const matching = props.threads.filter(
      (thread) => (!ownerFilter || thread.characterId === ownerFilter) && (thread.name.toLowerCase().includes(needle) || nameOf(thread.characterId).toLowerCase().includes(needle)),
    );
    return sortChats(matching, threadSort, nameOf);
  }, [props.threads, characterById, needle, ownerFilter, threadSort]);
  const [newFor, setNewFor] = useState<number | undefined>(undefined);
  const [newWithoutUser, setNewWithoutUser] = useState(false);
  const [newWithoutCharacter, setNewWithoutCharacter] = useState(false);
  const newTarget = newFor ?? (listed.some((character) => character.id === props.characterId) ? (props.characterId as number) : 0);
  const loreOn = useContext(AddonsContext).some((addon) => addon.id === 'lorebook' && addon.enabled && addon.available);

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
            <div className="pad">
              <div className="library-bar">
                <select value={sort} onChange={(event) => setSort(event.target.value as CharacterSort)} title="Sort the list (favorites always come first)">
                  <option value="recent">Recent chat</option>
                  <option value="name">Name</option>
                  <option value="created">Newest</option>
                </select>
                <button type="button" className={favoritesOnly ? 'tag-chip on' : 'tag-chip'} title="Show favorites only" onClick={() => setFavoritesOnly((on) => !on)}>
                  Favorites
                </button>
                <button
                  type="button"
                  className={selecting ? 'tag-chip on' : 'tag-chip'}
                  title="Select several characters to tag, export or delete them"
                  onClick={() => {
                    setSelecting((on) => !on);
                    setPickedIds(new Set());
                    setNote('');
                  }}
                >
                  Select
                </button>
              </div>
              {tags.length > 0 && (
                <div className="tag-row">
                  {tags.map(({ tag, count }) => {
                    const on = activeTags.some((active) => active.toLowerCase() === tag.toLowerCase());
                    return (
                      <button
                        key={tag.toLowerCase()}
                        type="button"
                        className={on ? 'tag-chip on' : 'tag-chip'}
                        onClick={() => setActiveTags((old) => (on ? old.filter((active) => active.toLowerCase() !== tag.toLowerCase()) : [...old, tag]))}
                      >
                        {tag} {count}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
            {selecting && (
              <div className="bulk-bar">
                <div className="row">
                  <span>{picked.length} selected</span>
                  <button type="button" className="btn-plain" onClick={() => setPickedIds(new Set(shown.map((character) => character.id)))}>
                    All shown
                  </button>
                  <button type="button" className="btn-plain" onClick={() => setPickedIds(new Set())}>
                    None
                  </button>
                </div>
                <div className="row">
                  <input value={tagText} onChange={(event) => setTagText(event.target.value)} placeholder="tags, separated by commas" />
                </div>
                <div className="row">
                  <button
                    type="button"
                    disabled={picked.length === 0 || parseTags(tagText).length === 0}
                    onClick={() => bulk(() => api.characters.update(picked.map((character) => character.id), { addTags: parseTags(tagText) }))}
                  >
                    Add tags
                  </button>
                  <button
                    type="button"
                    disabled={picked.length === 0 || parseTags(tagText).length === 0}
                    onClick={() => bulk(() => api.characters.update(picked.map((character) => character.id), { removeTags: parseTags(tagText) }))}
                  >
                    Remove tags
                  </button>
                  <button type="button" disabled={picked.length === 0} onClick={() => bulk(() => api.characters.update(picked.map((character) => character.id), { favorite: true }))}>
                    Favorite
                  </button>
                  <button type="button" disabled={picked.length === 0} onClick={() => bulk(() => api.characters.update(picked.map((character) => character.id), { favorite: false }))}>
                    Unfavorite
                  </button>
                </div>
                <div className="row">
                  <button
                    type="button"
                    disabled={picked.length === 0}
                    onClick={() =>
                      bulk(async () => {
                        const done = await api.characters.exportMany(picked.map((character) => character.id));
                        if (done) setNote(`Wrote ${done.count} card${done.count === 1 ? '' : 's'} to ${done.folder}`);
                      })
                    }
                  >
                    Export cards
                  </button>
                  <button
                    type="button"
                    disabled={picked.length === 0}
                    onClick={() =>
                      bulk(async () => {
                        for (const character of picked) await api.characters.duplicate(character.id);
                      })
                    }
                  >
                    Duplicate
                  </button>
                  <button
                    type="button"
                    className="btn-danger"
                    disabled={picked.length === 0}
                    onClick={() => {
                      if (!window.confirm(`Delete ${picked.length} character${picked.length === 1 ? '' : 's'} and all their chats?`)) return;
                      const ids = picked.map((character) => character.id);
                      bulk(async () => {
                        await api.characters.deleteMany(ids);
                        setPickedIds(new Set());
                        props.onCharactersDeleted(ids);
                      });
                    }}
                  >
                    Delete
                  </button>
                </div>
                {note && <div className="hint">{note}</div>}
              </div>
            )}
            {shown.map((character) => (
              <div key={character.id} className={character.id === (props.editingId ?? props.characterId) ? 'card selected' : 'card'}>
                {selecting && (
                  <label className="card-pick">
                    <input
                      type="checkbox"
                      checked={pickedIds.has(character.id)}
                      onChange={(event) =>
                        setPickedIds((old) => {
                          const next = new Set(old);
                          if (event.target.checked) next.add(character.id);
                          else next.delete(character.id);
                          return next;
                        })
                      }
                    />
                  </label>
                )}
                <button type="button" className="card-main" onClick={() => props.onOpenCharacter(character.id)}>
                  <Avatar name={character.name} url={character.avatarUrl} {...thumb(character)} />
                  <span className="card-info">
                    <span className="card-title" title={character.name}>
                      {character.name}
                    </span>
                    <span className="card-sub">
                      {character.threadCount} {character.threadCount === 1 ? 'chat' : 'chats'}
                    </span>
                    {character.tags.length > 0 && (
                      <span className="card-tags" title={character.tags.join(', ')}>
                        {character.tags.join(', ')}
                      </span>
                    )}
                    <span className="card-foot">
                      <span>{timeAgo(character.lastMessageTime)}</span>
                      <span title="Character ID">#{character.id}</span>
                    </span>
                  </span>
                </button>
                <span className="card-tools">
                  <button
                    type="button"
                    className={character.favorite ? 'icon-btn star-on' : 'icon-btn'}
                    title={character.favorite ? 'Remove from favorites' : 'Add to favorites'}
                    onClick={() => bulk(() => api.characters.update([character.id], { favorite: !character.favorite }))}
                  >
                    <Icon name="star" />
                  </button>
                  <button type="button" className="icon-btn" title="Edit this character" onClick={() => props.onOpenCharacter(character.id)}>
                    <Icon name="pencil" />
                  </button>
                  <button type="button" className="icon-btn" title="Duplicate this character (without its chats)" onClick={() => bulk(() => api.characters.duplicate(character.id))}>
                    <Icon name="copy" />
                  </button>
                  <button type="button" className="icon-btn" title="New chat with this character" onClick={() => props.onNewThread(character.id)}>
                    <Icon name="plus" />
                  </button>
                </span>
              </div>
            ))}
            {shown.length === 0 && <div className="hint pad">{listed.length ? 'No match.' : 'No characters yet. Import an export or create one.'}</div>}
            <div className="pad row">
              <button type="button" onClick={props.onNewCharacter}>
                New character
              </button>
              <button type="button" title="Import a character from a Perchance share link" onClick={props.onImportLink}>
                Import link
              </button>
              <button type="button" title="Import a character card (PNG or JSON) from SillyTavern, Chub and similar sites" onClick={props.onImportCard}>
                Import card
              </button>
            </div>
          </>
        )}
        {tab === 'chats' && (
          <>
            <div className="pad new-chat">
              <button
                type="button"
                className="btn-primary wide"
                onClick={() => props.onNewThread(newTarget, { withoutUser: newWithoutUser, withoutCharacter: newTarget === 0 || newWithoutCharacter })}
              >
                Start new chat
              </button>
              <label>
                With
                <select value={newTarget} onChange={(event) => setNewFor(Number(event.target.value))}>
                  <option value={0}>Narrator only</option>
                  {listed.map((character) => (
                    <option key={character.id} value={character.id}>
                      {character.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <input type="checkbox" checked={newWithoutUser} onChange={(event) => setNewWithoutUser(event.target.checked)} />
                <span>Disable user</span>
              </label>
              <label>
                <input type="checkbox" checked={newTarget === 0 || newWithoutCharacter} disabled={newTarget === 0} onChange={(event) => setNewWithoutCharacter(event.target.checked)} />
                <span>Disable character</span>
              </label>
              <button type="button" title="Import a SillyTavern .jsonl chat into the character picked above" onClick={() => props.onImportChat(newTarget)}>
                Import chat
              </button>
              <div className="library-bar">
                <select value={threadSort} onChange={(event) => setThreadSort(chatSort(event.target.value))} title="Sort the chats">
                  {CHAT_SORTS.map((entry) => (
                    <option key={entry.value} value={entry.value}>
                      {entry.label}
                    </option>
                  ))}
                </select>
                <select value={ownerFilter} onChange={(event) => setChatsOf(Number(event.target.value))} title="Show the chats of one character">
                  <option value={0}>All characters</option>
                  {chatOwners.map((character) => (
                    <option key={character.id} value={character.id}>
                      {character.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            {shownThreads.map((thread) => {
              const owner = characterById.get(thread.characterId);
              const editing = renamingId === thread.id;
              const content = (
                <>
                  <Avatar name={owner?.name ?? '?'} url={owner?.avatarUrl} {...(owner ? thumb(owner) : { size: 48 })} />
                  <span className="card-info">
                    {editing ? (
                      <input
                        className="card-rename"
                        autoFocus
                        value={draft}
                        onChange={(event) => setDraft(event.target.value)}
                        onFocus={(event) => event.target.select()}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter') finishRename(thread, true);
                          else if (event.key === 'Escape') finishRename(thread, false);
                        }}
                        onBlur={() => finishRename(thread, true)}
                      />
                    ) : (
                      <span className="card-title" title={thread.name}>
                        {thread.name}
                      </span>
                    )}
                    <span className="card-sub">
                      {owner?.name ?? 'Unknown'} <span className="card-id">#{thread.characterId}</span>
                      {thread.parentId !== undefined && <span title="This chat was branched from another chat"> - branch of {props.threads.find((other) => other.id === thread.parentId)?.name ?? `#${thread.parentId}`}</span>}
                    </span>
                    <span className="card-foot">
                      <span>
                        {thread.messageCount} msgs, {timeAgo(thread.lastMessageTime)}
                      </span>
                      <span title="Thread ID">#{thread.id}</span>
                    </span>
                  </span>
                </>
              );
              return (
                <div key={thread.id} className={thread.id === props.threadId ? 'card selected' : 'card'}>
                  {editing ? (
                    <div className="card-main">{content}</div>
                  ) : (
                    <button type="button" className="card-main" onClick={() => props.onSelectThread(thread.id, thread.characterId)}>
                      {content}
                    </button>
                  )}
                  <span className="card-tools">
                    <button type="button" className="icon-btn" title="Change thread name" onClick={() => startRename(thread)}>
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
            {needle.length >= 2 && <MessageMatches query={needle} threads={props.threads} onOpen={(match) => props.onSelectThread(match.threadId, match.characterId, match.messageId)} />}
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
