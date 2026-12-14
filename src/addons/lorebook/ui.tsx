import { useEffect, useState } from 'react';
import type { SlotProps, UiRegistry } from '../../shared/addonUi';
import Dialog from '../../renderer/Dialog';
import { api, errorText } from '../../renderer/util';
import type { LoreOptions } from './logic';
import { EMPTY_FORM, formFromOptions, type OptionsForm, optionsFromForm } from './optionsForm';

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
  options: OptionsForm;
  cover: string | null;
  saved: boolean;
}

interface Stored {
  seq: number;
  text: string;
  triggers: string[];
  options: LoreOptions;
  cover: string | null;
}

function OptionsEditor({ form, onChange }: { form: OptionsForm; onChange: (patch: Partial<OptionsForm>) => void }) {
  const flag = (key: 'disabled' | 'regex' | 'wholeWord' | 'caseSensitive' | 'secondaryAll', label: string) => (
    <label className="check">
      <input type="checkbox" checked={form[key]} onChange={(event) => onChange({ [key]: event.target.checked })} />
      {label}
    </label>
  );
  const field = (key: 'probability' | 'order' | 'sticky' | 'cooldown', label: string, placeholder: string) => (
    <label>
      {label}
      <input inputMode="numeric" value={form[key]} placeholder={placeholder} onChange={(event) => onChange({ [key]: event.target.value })} />
    </label>
  );
  return (
    <details className="lore-options">
      <summary>Matching and placement</summary>
      <div className="form">
        {flag('disabled', 'Turned off (never added to the prompt)')}
        <div className="row">
          {flag('regex', 'Trigger words are regular expressions')}
          {flag('wholeWord', 'Whole words only')}
          {flag('caseSensitive', 'Match upper and lower case')}
        </div>
        <label>
          Second trigger words, separated by commas (the entry also needs these in the recent messages)
          <input value={form.secondary} onChange={(event) => onChange({ secondary: event.target.value })} />
        </label>
        {flag('secondaryAll', 'Needs every second trigger word, not just one')}
        <div className="row">
          <label>
            Placed
            <select value={form.inChat ? 'chat' : 'system'} onChange={(event) => onChange({ inChat: event.target.value === 'chat' })}>
              <option value="system">In the system message</option>
              <option value="chat">In the chat</option>
            </select>
          </label>
          {form.inChat && (
            <label>
              Messages from the end (1 is before the newest message, 0 is after it)
              <input inputMode="numeric" value={form.depth} onChange={(event) => onChange({ depth: event.target.value })} />
            </label>
          )}
        </div>
        <div className="row">
          {field('probability', 'Chance in percent', '100')}
          {field('order', 'Order (lower first)', '100')}
          {field('sticky', 'Stays for more messages', '0')}
          {field('cooldown', 'Cooldown in messages', '0')}
        </div>
        <span className="hint">The cooldown starts when a reply used the entry; your messages count too. An entry in a cooldown is not added, even when it would stay.</span>
      </div>
    </details>
  );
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
      .then((list) => setEntries((list as Stored[]).map((item) => ({ seq: item.seq, text: item.text, triggers: item.triggers.join(', '), options: formFromOptions(item.options ?? {}), cover: item.cover, saved: true }))))
      .catch((failure) => setError(errorText(failure)));
  }, [book]);

  const change = (index: number, patch: Partial<Entry>) => setEntries((current) => (current ?? []).map((entry, at) => (at === index ? { ...entry, ...patch, saved: false } : entry)));

  const save = async (index: number) => {
    const entry = entries?.[index];
    if (!entry) return;
    setError('');
    try {
      const result = (await api.addons.call('lorebook', 'save', { bookId: book.bookId, seq: entry.seq ?? undefined, text: entry.text, triggers: words(entry.triggers), options: optionsFromForm(entry.options) })) as { seq: number };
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
            <OptionsEditor form={entry.options} onChange={(patch) => change(index, { options: { ...entry.options, ...patch } })} />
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
            <button type="button" onClick={() => setEntries((current) => [...(current ?? []), { seq: null, text: '', triggers: '', options: EMPTY_FORM, cover: null, saved: false }])}>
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
