import type { WriteFailure } from '../../shared/types';
import { describeStorageError } from './storage';

interface Entry {
  info: WriteFailure;
  key: string;
  retry: () => void;
  text: string | null;
}

export interface Pending {
  messageId: number;
  text: string;
}

// Remembers writes that failed for storage reasons, so the user can see what is not saved and retry it.
export class WriteFailures {
  private entries = new Map<number, Entry>();
  private nextId = 1;

  constructor(private onChange: (list: WriteFailure[]) => void = () => undefined) {}

  list(): WriteFailure[] {
    return [...this.entries.values()].map((entry) => entry.info);
  }

  pendingText(messageId: number): string | null {
    for (const entry of this.entries.values()) if (entry.info.messageId === messageId) return entry.text;
    return null;
  }

  // Runs `fn`. A storage error is recorded under `key` (replacing an older one) and rethrown; success clears the key.
  guard<T>(key: string, label: string, fn: () => T, pending?: Pending): T {
    try {
      const result = fn();
      this.clear(key);
      return result;
    } catch (error) {
      const reason = describeStorageError(error);
      if (reason) this.record(key, label, reason, () => void fn(), pending);
      throw error;
    }
  }

  clear(key: string): void {
    let changed = false;
    for (const [id, entry] of this.entries) {
      if (entry.key !== key) continue;
      this.entries.delete(id);
      changed = true;
    }
    if (changed) this.onChange(this.list());
  }

  retry(id: number): void {
    const entry = this.entries.get(id);
    if (!entry) return;
    try {
      entry.retry();
    } catch (error) {
      const reason = describeStorageError(error);
      if (!reason) throw error;
      entry.info = { ...entry.info, reason, at: Date.now() };
      this.onChange(this.list());
      throw error;
    }
    this.entries.delete(id);
    this.onChange(this.list());
  }

  dismiss(id: number): void {
    if (this.entries.delete(id)) this.onChange(this.list());
  }

  private record(key: string, label: string, reason: string, retry: () => void, pending?: Pending): void {
    for (const [id, entry] of this.entries) if (entry.key === key) this.entries.delete(id);
    const id = this.nextId++;
    this.entries.set(id, {
      key,
      retry,
      text: pending?.text ?? null,
      info: { id, label, reason, at: Date.now(), messageId: pending?.messageId ?? null },
    });
    this.onChange(this.list());
  }
}
