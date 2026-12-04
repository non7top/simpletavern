import { describe, expect, it, vi } from 'vitest';
import type { WriteFailure } from '../../shared/types';
import { WriteFailures } from './failures';

const full = () => Object.assign(new Error('database or disk is full'), { errcode: 13 });

describe('WriteFailures', () => {
  it('records a storage failure, rethrows it and clears it when the same write later works', () => {
    const seen: WriteFailure[][] = [];
    const failures = new WriteFailures((list) => seen.push(list));
    let broken = true;
    const write = () => {
      if (broken) throw full();
      return 'done';
    };
    expect(() => failures.guard('k', 'Rename a chat', write)).toThrow(/disk is full/);
    expect(failures.list()).toMatchObject([{ label: 'Rename a chat', reason: 'The disk is full.', messageId: null }]);
    broken = false;
    expect(failures.guard('k', 'Rename a chat', write)).toBe('done');
    expect(failures.list()).toEqual([]);
    expect(seen.length).toBe(2);
  });

  it('ignores errors that are not storage errors', () => {
    const failures = new WriteFailures();
    expect(() =>
      failures.guard('k', 'x', () => {
        throw new Error('Thread not found');
      }),
    ).toThrow('Thread not found');
    expect(failures.list()).toEqual([]);
  });

  it('keeps unsaved text for a message and retries the write', () => {
    const failures = new WriteFailures();
    const save = vi.fn();
    save.mockImplementationOnce(() => {
      throw full();
    });
    expect(() => failures.guard('message:5', 'Reply', save, { messageId: 5, text: 'kept text' })).toThrow();
    expect(failures.pendingText(5)).toBe('kept text');
    expect(failures.pendingText(6)).toBeNull();
    failures.retry(failures.list()[0].id);
    expect(save).toHaveBeenCalledTimes(2);
    expect(failures.list()).toEqual([]);
    expect(failures.pendingText(5)).toBeNull();
  });

  it('keeps the failure and updates the reason when the retry fails again', () => {
    const failures = new WriteFailures();
    const save = () => {
      throw full();
    };
    expect(() => failures.guard('k', 'x', save)).toThrow();
    const [first] = failures.list();
    expect(() => failures.retry(first.id)).toThrow(/disk is full/);
    expect(failures.list()).toHaveLength(1);
  });

  it('replaces an older failure for the same key and can dismiss', () => {
    const failures = new WriteFailures();
    const save = () => {
      throw full();
    };
    for (let i = 0; i < 3; i++) expect(() => failures.guard('k', 'x', save)).toThrow();
    expect(failures.list()).toHaveLength(1);
    failures.dismiss(failures.list()[0].id);
    expect(failures.list()).toEqual([]);
  });
});
