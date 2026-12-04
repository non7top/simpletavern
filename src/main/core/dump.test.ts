import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { makeDumpJson, memoryStore } from '../../test/fixture';
import { DumpError, exportDump, importDump, parseDumpBuffer, previewDump } from './dump';

const load = (json: string) => parseDumpBuffer(Buffer.from(json));

describe('dump import and export', () => {
  it('round-trips byte for byte, including unknown fields, lore and summaries', () => {
    const json = makeDumpJson({ summaries: true, lore: true });
    const store = memoryStore();
    importDump(store, load(json), 'replace');
    expect(exportDump(store)).toBe(json);
  });

  it('keeps a source rowCount that does not match its rows', () => {
    const base = JSON.parse(makeDumpJson());
    const misc = base.data.tables.find((table: { name: string }) => table.name === 'misc');
    misc.rowCount = 1;
    const json = JSON.stringify(base);
    const store = memoryStore();
    importDump(store, load(json), 'replace');
    expect(exportDump(store)).toBe(json);
  });

  it('reads gzipped files', () => {
    const json = makeDumpJson();
    const store = memoryStore();
    importDump(store, parseDumpBuffer(gzipSync(Buffer.from(json))), 'replace');
    expect(exportDump(store)).toBe(json);
  });

  it('exports an empty library as a valid dump that imports again', () => {
    const empty = exportDump(memoryStore());
    const parsed = load(empty);
    expect(parsed.tables.map((table) => table.name)).toContain('lore');
    const store = memoryStore();
    importDump(store, parsed, 'replace');
    expect(exportDump(store)).toBe(empty);
  });

  it('keeps edits to message text in the export', () => {
    const store = memoryStore();
    importDump(store, load(makeDumpJson()), 'replace');
    const message = store.getMessage(2);
    if (!message) throw new Error('message missing');
    message.message = 'Edited text';
    store.saveMessage(message);
    const out = JSON.parse(exportDump(store));
    const rows = out.data.data.find((entry: { tableName: string }) => entry.tableName === 'messages').rows;
    expect(rows[1].message).toBe('Edited text');
    expect(out.data.tables.find((table: { name: string }) => table.name === 'messages').rowCount).toBe(12);
  });

  it('refuses other formats and versions with a clear message', () => {
    const base = JSON.parse(makeDumpJson());
    expect(() => load('not json')).toThrow(DumpError);
    expect(() => load(JSON.stringify({ ...base, formatName: 'other' }))).toThrow(/Not a Dexie export/);
    expect(() => load(JSON.stringify({ ...base, data: { ...base.data, databaseName: 'x' } }))).toThrow(/Not a Perchance chat export/);
    expect(() => load(JSON.stringify({ ...base, data: { ...base.data, databaseVersion: 91 } }))).toThrow(/Unsupported Perchance database version 91/);
  });

  it('previews counts', () => {
    const preview = previewDump(load(makeDumpJson({ lore: true })), 'x.json', false);
    expect(preview).toMatchObject({ characters: 2, threads: 2, messages: 12, otherRows: { lore: 1 } });
  });

  it('merges with new ids and remapped references', () => {
    const store = memoryStore();
    importDump(store, load(makeDumpJson({ summaries: true })), 'replace');
    const result = importDump(store, load(makeDumpJson({ summaries: true, lore: true })), 'merge');
    expect(result).toMatchObject({ characters: 2, threads: 2, messages: 12, skippedRows: 1 });
    expect(store.allCharacters().map((c) => c.id)).toEqual([1, 2, 3, 4]);
    const merged = store.listMessages(3);
    expect(merged[0].threadId).toBe(3);
    expect(merged[0].characterId).toBe(3);
    const used = merged[5].summariesUsed;
    expect(used?.[0].messageId).toBe(merged[3].id);
    expect(store.getThread(3)?.characterId).toBe(3);
    expect(store.rawRows('lore')).toHaveLength(0);
  });
});
