import { useCallback, useEffect, useState } from 'react';
import type { SlotProps, UiRegistry } from '../../shared/addonUi';
import { api, errorText } from '../../renderer/util';
import type { DocumentInfo } from './index';
import { type DocumentScope, isPdf, MAX_DOCUMENT_CHARS, MAX_PDF_BYTES } from './logic';

const call = (verb: string, args?: unknown) => api.addons.call('databank', verb, args);

interface Target {
  scope: DocumentScope;
  ownerId: number;
  label: string;
}

const scopeText = (document: DocumentInfo) => (document.scope === 'global' ? 'all chats' : `${document.scope} ${document.owner}`);

function Documents({ filter, targets, refreshKey, events }: { filter: { threadId?: number; characterId?: number }; targets: Target[]; refreshKey?: number; events: UiRegistry['events'] }) {
  const [documents, setDocuments] = useState<DocumentInfo[]>([]);
  const [searchable, setSearchable] = useState(true);
  const [scope, setScope] = useState<DocumentScope>(targets[0].scope);
  const [preview, setPreview] = useState<{ id: number; text: string } | null>(null);
  const [error, setError] = useState('');
  const { threadId, characterId } = filter;

  const load = useCallback(async () => {
    try {
      const result = (await call('list', { threadId, characterId })) as { searchable: boolean; documents: DocumentInfo[] };
      setDocuments(result.documents);
      setSearchable(result.searchable);
    } catch (failure) {
      setError(errorText(failure));
    }
  }, [threadId, characterId]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: refreshKey reloads after chat changes
  useEffect(() => {
    void load();
    return events.on('embeddings:progress', () => void load());
  }, [load, refreshKey, events]);

  const run = async (action: () => Promise<unknown>) => {
    setError('');
    try {
      await action();
    } catch (failure) {
      setError(errorText(failure));
    }
    await load();
  };

  const add = (files: File[]) =>
    run(async () => {
      const target = targets.find((entry) => entry.scope === scope) ?? targets[0];
      for (const file of files) {
        const pdf = isPdf(file.name);
        // A character takes up to 4 bytes, so a bigger text file cannot fit and is not read.
        if (file.size > (pdf ? MAX_PDF_BYTES : MAX_DOCUMENT_CHARS * 4)) throw new Error(`${file.name} is too large.`);
        const content = pdf ? { data: new Uint8Array(await file.arrayBuffer()) } : { text: await file.text() };
        await call('add', { scope: target.scope, ownerId: target.ownerId, name: file.name, ...content });
      }
    });

  return (
    <>
      {targets.length > 1 && (
        <label>
          Attach to
          <select value={scope} onChange={(event) => setScope(event.target.value as DocumentScope)}>
            {targets.map((target) => (
              <option key={target.scope} value={target.scope}>
                {target.label}
              </option>
            ))}
          </select>
        </label>
      )}
      <label>
        Add files (txt, md, pdf)
        <input
          type="file"
          accept=".txt,.md,.markdown,.pdf,text/plain,text/markdown,application/pdf"
          multiple
          onChange={(event) => {
            const files = [...(event.target.files ?? [])];
            event.target.value = '';
            void add(files);
          }}
        />
      </label>
      {!searchable && documents.length > 0 && <p className="hint">These are not used until an embedding model is named in Settings, under Embeddings.</p>}
      {error && <div className="error">{error}</div>}
      {documents.length === 0 && <p className="hint">No documents.</p>}
      {documents.map((document) => (
        <div key={document.id}>
          <div className="row">
            <label className="check">
              <input type="checkbox" checked={!document.disabled} onChange={() => void run(() => call('setDisabled', { id: document.id, disabled: !document.disabled }))} />
              {document.name}
            </label>
            <span className="hint">
              {scopeText(document)}, {document.chars} characters{searchable && document.indexed === 0 ? ', not indexed yet (Tools, Search index)' : ''}
            </span>
            <button
              type="button"
              className="btn-plain"
              onClick={() =>
                preview?.id === document.id
                  ? setPreview(null)
                  : void run(async () => setPreview({ id: document.id, text: ((await call('preview', { id: document.id })) as string).slice(0, 4000) }))
              }
            >
              {preview?.id === document.id ? 'Hide' : 'Preview'}
            </button>
            <button type="button" className="btn-plain btn-danger" onClick={() => window.confirm(`Remove ${document.name}?`) && void run(() => call('remove', { id: document.id }))}>
              Remove
            </button>
          </div>
          {preview?.id === document.id && (
            <p className="hint" style={{ whiteSpace: 'pre-wrap', maxHeight: '12rem', overflow: 'auto' }}>
              {preview.text}
            </p>
          )}
        </div>
      ))}
    </>
  );
}

const EVERYTHING: Target = { scope: 'global', ownerId: 0, label: 'All chats' };

function Panel({ threadId, refreshKey, events }: SlotProps['thread.panel'] & { events: UiRegistry['events'] }) {
  const [characterId, setCharacterId] = useState<number | null>(null);

  useEffect(() => {
    void api.threads.get(threadId).then((thread) => setCharacterId(thread?.characterId ?? null));
  }, [threadId]);

  const targets: Target[] = [{ scope: 'chat', ownerId: threadId, label: 'This chat' }, ...(characterId === null ? [] : [{ scope: 'character' as const, ownerId: characterId, label: 'This character' }]), EVERYTHING];
  return (
    <div className="panel-block">
      <h3>Data Bank</h3>
      <Documents key={threadId} filter={{ threadId }} targets={targets} refreshKey={refreshKey} events={events} />
    </div>
  );
}

export function registerUi(ui: UiRegistry): void {
  ui.slot('thread.panel', (props) => <Panel {...props} events={ui.events} />);
  ui.slot('settings.section', () => (
    <div className="form">
      <Documents filter={{}} targets={[EVERYTHING]} events={ui.events} />
    </div>
  ));
  ui.slot('character.fields', ({ characterId }) =>
    characterId === null ? null : (
      <fieldset>
        <legend>Data Bank</legend>
        <Documents filter={{ characterId }} targets={[{ scope: 'character', ownerId: characterId, label: 'This character' }]} events={ui.events} />
      </fieldset>
    ),
  );
}
