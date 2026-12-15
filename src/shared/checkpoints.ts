import type { Checkpoint } from './types';

// Named points of a chat, stored in the thread's `checkpoints` field. Entries that are not valid are ignored.
export function checkpointsOf(thread: Record<string, unknown>): Checkpoint[] {
  const value = thread.checkpoints;
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const { messageId, name } = (item ?? {}) as { messageId?: unknown; name?: unknown };
    return typeof messageId === 'number' && typeof name === 'string' && name.trim() ? [{ messageId, name }] : [];
  });
}
