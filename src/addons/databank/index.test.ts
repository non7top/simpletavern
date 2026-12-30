import { describe, expect, it, vi } from 'vitest';
import type { AddonContext, PromptContext } from '../../main/addons/api';
import { importDump, parseDumpBuffer } from '../../main/core/dump';
import { DEFAULT_SETTINGS } from '../../main/core/settings';
import { makeDumpJson, memoryStore } from '../../test/fixture';
import { type EmbeddingService, embeddings } from '../embeddings';
import { databank, type DocumentInfo } from './index';
import { fitPassages, MAX_DOCUMENT_CHARS, MAX_PDF_BYTES, MAX_PDF_PAGES } from './logic';

// One page per entry; an empty entry is a page without text, as in a scan.
function makePdf(pages: string[]): Uint8Array {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, index) => `${4 + index * 2} 0 R`).join(' ')}] >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    ...pages.flatMap((text, index) => {
      const content = text ? `BT /F1 12 Tf 72 700 Td (${text}) Tj ET` : '';
      return [
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + index * 2} 0 R >>`,
        `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
      ];
    }),
  ];
  let body = '%PDF-1.4\n';
  const offsets = objects.map((object, index) => {
    const offset = body.length;
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return `${String(offset).padStart(10, '0')} 00000 n \n`;
  });
  const xref = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.join('')}`;
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(body);
}

// The real index over a fake model: a vector says which of the words "dragon" and "tax" a text has.
function setup() {
  const store = memoryStore();
  importDump(store, parseDumpBuffer(Buffer.from(makeDumpJson())), 'replace');
  const handlers = new Map<string, Map<string, (args?: unknown) => unknown>>();
  const services = new Map<string, unknown>();
  const jobs: { run: () => Promise<void> }[] = [];
  const contextFor = (id: string) => {
    const own = new Map<string, (args?: unknown) => unknown>();
    handlers.set(id, own);
    return {
      store,
      settings: { get: (defaults: object) => ({ ...defaults, ...(id === 'embeddings' ? { model: 'm' } : {}) }), set: vi.fn(), all: () => DEFAULT_SETTINGS },
      llm: { embed: async (_model: string, input: string[]) => input.map((text) => [text.includes('dragon') ? 1 : 0, text.includes('tax') ? 1 : 0, 0.01]), models: async () => [] },
      migrate: (statements: string[]) => statements.forEach((statement) => store.db.exec(statement)),
      services: { provide: (name: string, implementation: unknown) => void services.set(name, implementation), use: (name: string) => services.get(name) },
      ipc: { handle: (verb: string, handler: (args?: unknown) => unknown) => void own.set(verb, handler) },
      jobs: { enqueue: (job: { run: () => Promise<void> }) => (jobs.push(job), true) },
      events: { emit: vi.fn(), on: vi.fn() },
    } as unknown as AddonContext;
  };
  embeddings.register(contextFor('embeddings'));
  const hooks = databank.register(contextFor('databank')) ?? {};
  const call = (verb: string, args?: unknown) => {
    const handler = handlers.get('databank')?.get(verb);
    if (!handler) throw new Error(`no handler ${verb}`);
    return handler(args);
  };
  const runJobs = async () => {
    while (jobs.length) await (jobs.shift() as { run: () => Promise<void> }).run();
  };
  const [first, second] = store.listAllThreads().map((thread) => store.getThread(thread.id) as NonNullable<ReturnType<typeof store.getThread>>);
  const ask = async (text: string, thread = first) => {
    const sections = await hooks.promptSections?.({
      thread,
      character: store.getCharacter(thread.characterId),
      messages: [{ id: 999999, message: text, hiddenFrom: [] }],
      contextTokens: 8192,
    } as unknown as PromptContext);
    return sections?.[0]?.text ?? '';
  };
  const add = (scope: string, ownerId: number, name: string, text: string) => call('add', { scope, ownerId, name, text });
  const addPdf = (name: string, data: Uint8Array) => call('add', { scope: 'global', ownerId: 0, name, data }) as Promise<void>;
  const names = (args: object = {}) => (call('list', args) as { documents: DocumentInfo[] }).documents.map((document) => document.name);
  return { store, call, add, addPdf, ask, names, runJobs, first, second, service: services.get('embeddings') as EmbeddingService };
}

describe('databank addon', () => {
  it('adds the parts of a document that are close to the latest messages, under its file name', async () => {
    const { add, ask, runJobs, call } = setup();
    add('global', 0, 'beasts.md', 'A dragon sleeps under the hill.');
    add('global', 0, 'money.txt', 'The tax is due in spring.');
    await runJobs();
    expect(await ask('Tell me about the dragon')).toBe('From the attached documents:\n\n[beasts.md]\nA dragon sleeps under the hill.');
    expect((call('list') as { documents: DocumentInfo[] }).documents.map((document) => document.indexed)).toEqual([1, 1]);
  });

  it('uses a chat document only in that chat, and a character document only with that character', async () => {
    const { add, ask, runJobs, names, first, second } = setup();
    add('chat', first.id, 'chat.md', 'A dragon of the chat.');
    add('character', second.characterId, 'character.md', 'A dragon of the character.');
    await runJobs();
    expect(await ask('dragon', first)).toContain('[chat.md]');
    expect((await ask('dragon', second)).includes('[chat.md]')).toBe(false);
    expect(names({ threadId: first.id })).toContain('chat.md');
    expect(names({ characterId: second.characterId })).toEqual(['character.md']);
    expect((await ask('dragon', first)).includes('[character.md]')).toBe(first.characterId === second.characterId);
    expect(await ask('dragon', second)).toContain('[character.md]');
  });

  it('leaves out a disabled or removed document', async () => {
    const { add, ask, runJobs, call, service } = setup();
    add('global', 0, 'beasts.md', 'A dragon sleeps.');
    await runJobs();
    const [{ id }] = (call('list') as { documents: DocumentInfo[] }).documents;
    call('setDisabled', { id, disabled: true });
    expect(await ask('dragon')).toBe('');
    call('setDisabled', { id, disabled: false });
    expect(await ask('dragon')).toContain('A dragon sleeps.');
    call('remove', { id });
    await runJobs();
    expect(await ask('dragon')).toBe('');
    expect(service.indexed('document')).toBe(0);
  });

  it('removes the documents of a deleted chat or character, so a reused id does not get them', () => {
    const { add, names, store, first } = setup();
    add('chat', first.id, 'chat.md', 'text');
    add('character', first.characterId, 'character.md', 'text');
    add('global', 0, 'all.md', 'text');
    store.deleteCharacter(first.characterId);
    expect(names()).toEqual(['all.md']);
  });

  it('refuses a document that is empty, binary, too long or for a chat that is gone', () => {
    const { add } = setup();
    expect(() => add('global', 0, 'a.txt', '  ')).toThrow(/empty/);
    expect(() => add('global', 0, 'a.txt', 'a\u0000b')).toThrow(/not a text file/);
    expect(() => add('global', 0, 'a.txt', 'a'.repeat(MAX_DOCUMENT_CHARS + 1))).toThrow(/longer than/);
    expect(() => add('chat', 4242, 'a.txt', 'text')).toThrow(/no longer exists/);
  });

  it('keeps the text of a PDF, page by page', async () => {
    const { addPdf, call, ask, runJobs } = setup();
    await addPdf('beasts.pdf', makePdf(['A dragon sleeps under the hill.', '', 'It wakes in spring.']));
    await runJobs();
    const [{ id }] = (call('list') as { documents: DocumentInfo[] }).documents;
    expect(call('preview', { id })).toBe('A dragon sleeps under the hill.\n\nIt wakes in spring.');
    expect(await ask('dragon')).toContain('[beasts.pdf]');
  });

  it('refuses a PDF that is a scan, damaged or over a limit', async () => {
    const { addPdf, names } = setup();
    await expect(addPdf('scan.pdf', makePdf(['']))).rejects.toThrow(/no text.*scan/);
    await expect(addPdf('bad.pdf', new TextEncoder().encode('not a pdf'))).rejects.toThrow(/could not be read as a PDF/);
    await expect(addPdf('big.pdf', new Uint8Array(MAX_PDF_BYTES + 1))).rejects.toThrow(/larger than 20 MB/);
    await expect(addPdf('long.pdf', makePdf(Array(MAX_PDF_PAGES + 1).fill('x')))).rejects.toThrow(/more than 1000 pages/);
    expect(names()).toEqual([]);
  });

  it('skips passages that pass the token budget', () => {
    const passages = [
      { title: 'a', text: 'x'.repeat(400) },
      { title: 'b', text: 'short' },
    ];
    expect(fitPassages(passages, 20).map((passage) => passage.title)).toEqual(['b']);
  });
});
