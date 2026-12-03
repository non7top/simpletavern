export const api = window.simpletavern;

// Electron wraps errors thrown in the main process; keep the original message.
export function errorText(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  return text.replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
}

export function timeAgo(timestamp: number, now = Date.now()): string {
  const seconds = Math.max(Math.round((now - timestamp) / 1000), 0);
  if (seconds < 60) return 'just now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return `${Math.round(hours / 24)} d ago`;
}
