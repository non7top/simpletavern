import { useEffect, useState } from 'react';
import type { SlotProps, UiRegistry } from '../../shared/addonUi';
import Dialog from '../../renderer/Dialog';
import { api, errorText } from '../../renderer/util';

interface Book {
  bookId: number;
  bookUrl: string;
  count: number;
  title: string;
  chats: number;
}

interface Entry {
  seq: number | null;
  text: string;
  triggers: string;
  cover: string | null;
  saved: boolean;
}

interface Stored {
  seq: number;
  text: string;
  triggers: string[];
  cover: string | null;
}

const words = (value: string) => value.split(',').map((word) => word.trim()).filter(Boolean);

function Section() {
  const [count, setCount] = useState<number | null>(null);
  useEffect(() => {
    void api.addons.call('lorebook', 'stats').then((stats) => setCount((stats as { entries: number }).entries));
  }, []);
  return <div className="hint">{count === null ? '...' : `${count} lore entries in the library.`}</div>;
}

function BookDialog({ book, onClose }: { book: Book; onClose: () => void }) {
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    void api.addons
      .call('lorebook', 'entries', { bookId: book.bookId, bookUrl: book.bookUrl })
      .then((list) => setEntries((list as Stored[]).map((item) => ({ seq: item.seq, text: item.text, triggers: item.triggers.join(', '), cover: item.cover, saved: true }))))
      .catch((failure) => setError(errorText(failure)));
  }, [book]);

  const change = (index: number, patch: Partial<Entry>) => setEntries((current) => (current ?? []).map((entry, at) => (at === index ? { ...entry, ...patch, saved: false } : entry)));

  const save = async (index: number) => {
    const entry = entries?.[index];
    if (!entry) return;
    setError('');
    try {
      const result = (await api.addons.call('lorebook', 'save', { bookId: book.bookId, seq: entry.seq ?? undefined, text: entry.text, triggers: words(entry.triggers) })) as { seq: number };
      setEntries((current) => (current ?? []).map((item, at) => (at === index ? { ...item, seq: result.seq, saved: true } : item)));
    } catch (failure) {
      setError(errorText(failure));
    }
  };

  const remove = async (index: number) => {
    const entry = entries?.[index];
    if (!entry) return;
    if (entry.seq !== null) {
      if (!window.confirm('Delete this lore entry?')) return;
      try {
        await api.addons.call('lorebook', 'delete', { seq: entry.seq });
      } catch (failure) {
        setError(errorText(failure));
        return;
      }
    }
    setEntries((current) => (current ?? []).filter((_item, at) => at !== index));
  };

  return (
    <Dialog title={book.title} onClose={onClose} wide>
      <div className="form lore-book">
        {error && <p className="error">{error}</p>}
        {book.bookUrl === '' && <p className="hint">This is the lorebook of {book.chats === 1 ? 'a chat' : `${book.chats} chats`}. An entry with no trigger words is always added to the prompt; the others are added when one of their words appears in the recent messages.</p>}
        {entries === null && <p className="hint">Loading...</p>}
        {entries?.map((entry, index) => (
          <div key={entry.seq ?? `new-${index}`} className="lore-entry">
            {entry.cover && <img className="lore-cover" src={entry.cover} alt="" />}
            <label>
              Text
              <textarea rows={4} value={entry.text} onChange={(event) => change(index, { text: event.target.value })} />
            </label>
            <label>
              Trigger words, separated by commas (empty means always active)
              <input value={entry.triggers} onChange={(event) => change(index, { triggers: event.target.value })} />
            </label>
            <div className="row">
              <button type="button" className="btn-primary" disabled={entry.saved || !entry.text.trim()} onClick={() => void save(index)}>
                {entry.saved ? 'Saved' : 'Save'}
              </button>
              <button type="button" onClick={() => void remove(index)}>
                Delete
              </button>
            </div>
          </div>
        ))}
        {entries?.length === 0 && <p className="hint">No entries yet.</p>}
        {book.bookUrl === '' && (
          <div className="row">
            <button type="button" onClick={() => setEntries((current) => [...(current ?? []), { seq: null, text: '', triggers: '', cover: null, saved: false }])}>
              Add entry
            </button>
          </div>
        )}
      </div>
    </Dialog>
  );
}

function LoreTab({ filter, threadId }: SlotProps['sidebar.lore']) {
  const [books, setBooks] = useState<Book[] | null>(null);
  const [open, setOpen] = useState<Book | null>(null);
  const [current, setCurrent] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [linked, setLinked] = useState<string[]>([]);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    const reload = () => setVersion((count) => count + 1);
    const offChat = api.on.threadChanged(reload);
    const offLibrary = api.on.libraryChanged(reload);
    return () => {
      offChat();
      offLibrary();
    };
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: version reloads the links after the chat changed
  useEffect(() => {
    if (threadId === null) return setLinked([]);
    void api.addons.call('lorebook', 'linked', { threadId }).then((keys) => setLinked(keys as string[]));
  }, [threadId, version]);

  const toggleLink = (book: Book, on: boolean) => {
    if (threadId === null) return;
    api.addons
      .call('lorebook', 'link', { threadId, bookId: book.bookId, bookUrl: book.bookUrl, linked: on })
      .then((keys) => setLinked(keys as string[]))
      .catch((failure) => setError(errorText(failure)));
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: the counts change when the dialog closes or the chat changed
  useEffect(() => {
    void api.addons
      .call('lorebook', 'books')
      .then((list) => setBooks(list as Book[]))
      .catch((failure) => setError(errorText(failure)));
  }, [open, version]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: version reloads the chat's own book after it changed
  useEffect(() => {
    if (threadId === null) return setCurrent(null);
    void api.threads.get(threadId).then((thread) => setCurrent(thread?.loreBookId ?? null));
  }, [threadId, version]);

  const needle = filter.trim().toLowerCase();
  const shown = (books ?? []).filter((book) => book.title.toLowerCase().includes(needle));
  return (
    <>
      {error && <div className="error pad">{error}</div>}
      {books === null && !error && <div className="hint pad">Loading...</div>}
      {shown.map((book) => (
        <div key={`${book.bookUrl}:${book.bookId}`} className={book.bookUrl === '' && book.bookId === current ? 'card selected' : 'card'}>
          <button type="button" className="card-main" onClick={() => setOpen(book)}>
            <span className="card-info">
              <span className="card-title" title={book.title}>
                {book.title}
              </span>
              <span className="card-sub">
                {book.count} {book.count === 1 ? 'entry' : 'entries'}
                {book.bookUrl === '' && book.bookId === current ? ', this chat' : ''}
                {linked.includes(book.bookUrl ? `url:${book.bookUrl}` : `id:${book.bookId}`) ? ', linked to this chat' : ''}
              </span>
            </span>
          </button>
          {threadId !== null && !(book.bookUrl === '' && book.bookId === current) && (
            <button
              type="button"
              className="btn-plain"
              title="Add this lorebook to the prompt of the open chat, as well as the chat's own"
              onClick={() => toggleLink(book, !linked.includes(book.bookUrl ? `url:${book.bookUrl}` : `id:${book.bookId}`))}
            >
              {linked.includes(book.bookUrl ? `url:${book.bookUrl}` : `id:${book.bookId}`) ? 'Unlink' : 'Link'}
            </button>
          )}
        </div>
      ))}
      {books !== null && shown.length === 0 && <div className="hint pad">{books.length ? 'No match.' : 'No lore yet. Tools > Lore lookup writes entries for a chat.'}</div>}
      {open && <BookDialog book={open} onClose={() => setOpen(null)} />}
    </>
  );
}

export function registerUi(ui: UiRegistry): void {
  ui.slot('settings.section', Section);
  ui.slot('sidebar.lore', LoreTab);
}
