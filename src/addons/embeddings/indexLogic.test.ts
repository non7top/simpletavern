import { describe, expect, it } from 'vitest';
import { chunksOf, chunkText, decodeVector, encodeVector, type IndexItem, mergeRanked, planSource, type StoredChunk } from './indexLogic';

describe('chunkText', () => {
  it('keeps short text whole and joins short paragraphs', () => {
    expect(chunkText('One.\n\nTwo.')).toEqual(['One.\n\nTwo.']);
    expect(chunkText('   ')).toEqual([]);
  });

  it('starts a new chunk at the limit and cuts a long paragraph at a sentence end', () => {
    const sentence = 'This is a sentence of some length. ';
    const long = sentence.repeat(10).trim();
    const chunks = chunkText(long, 120);
    expect(chunks.length).toBeGreaterThan(2);
    expect(chunks.every((chunk) => chunk.length <= 120)).toBe(true);
    expect(chunks.every((chunk) => chunk.endsWith('.'))).toBe(true);
    expect(chunks.join(' ')).toBe(long);
  });

  it('cuts text without spaces at the limit instead of looping', () => {
    const chunks = chunkText('x'.repeat(300), 100);
    expect(chunks.map((chunk) => chunk.length)).toEqual([100, 100, 100]);
  });
});

describe('planSource', () => {
  const item = (id: string, text: string, chatId?: number): IndexItem => ({ id, chatId, title: `t${id}`, text });
  const stored = (id: string, text: string, model = 'm', chunk = 0): StoredChunk => ({ itemId: id, chunk, hash: chunksOf(item(id, text))[0].hash, model });

  it('tells apart up to date, changed, new and removed items', () => {
    const plan = planSource([item('1', 'same'), item('2', 'now different'), item('3', 'brand new')], [stored('1', 'same'), stored('2', 'was before'), stored('9', 'gone')], 'm');
    expect(plan.items.map((entry) => [entry.itemId, entry.state])).toEqual([
      ['1', 'ok'],
      ['2', 'stale'],
      ['3', 'missing'],
    ]);
    expect(plan.todo.map((chunk) => chunk.itemId)).toEqual(['2', '3']);
    expect(plan.orphans.map((row) => row.itemId)).toEqual(['9']);
    expect(plan.counts).toEqual({ items: 3, chunks: 3, ok: 1, stale: 1, missing: 1, orphaned: 1 });
  });

  it('treats vectors made by another model as stale', () => {
    const plan = planSource([item('1', 'same')], [stored('1', 'same', 'old-model')], 'new-model');
    expect(plan.counts).toMatchObject({ ok: 0, stale: 1 });
    expect(plan.todo).toHaveLength(1);
  });

  it('marks an item stale when a later chunk was cut after the text got shorter, and drops its extra rows', () => {
    const long = `${'a'.repeat(1000)}\n\n${'b'.repeat(1000)}`;
    const both = chunksOf(item('1', long));
    expect(both).toHaveLength(2);
    const plan = planSource([item('1', 'a'.repeat(1000))], both.map((chunk) => ({ itemId: '1', chunk: chunk.chunk, hash: chunk.hash, model: 'm' })), 'm');
    expect(plan.counts).toMatchObject({ ok: 1, orphaned: 1 });
    expect(plan.orphans[0].chunk).toBe(1);
  });

  it('skips items without text and carries the chat id', () => {
    const plan = planSource([item('1', '  '), item('2', 'text', 7)], [], 'm');
    expect(plan.items).toEqual([{ itemId: '2', title: 't2', chatId: 7, state: 'missing', chunks: 1 }]);
  });
});

describe('vector blobs', () => {
  it('survive a round trip as 32-bit floats, also from an unaligned view', () => {
    const bytes = encodeVector([0.5, -1.25, 3]);
    expect(bytes.byteLength).toBe(12);
    expect(decodeVector(bytes)).toEqual([0.5, -1.25, 3]);
    const shifted = new Uint8Array(13);
    shifted.set(bytes, 1);
    expect(decodeVector(shifted.subarray(1))).toEqual([0.5, -1.25, 3]);
  });
});

describe('mergeRanked', () => {
  it('puts entries found by both lists first and keeps the limit', () => {
    const merged = mergeRanked([['a', 'b', 'c'], ['c', 'd']], (value) => value, 3);
    expect(merged[0]).toBe('c');
    expect(merged).toHaveLength(3);
  });
});
