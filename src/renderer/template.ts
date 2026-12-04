const PLACEHOLDER = /<optional (?:writing )?instruction>/i;

// Where typing should start after a template is inserted: over the placeholder if there is one, else at the end.
export function placeholderRange(template: string): { start: number; end: number } {
  const match = PLACEHOLDER.exec(template);
  return match ? { start: match.index, end: match.index + match[0].length } : { start: template.length, end: template.length };
}

// Moves a menu that would run past the window edge back inside it.
export function clampToViewport(position: number, size: number, viewport: number, margin = 4): number {
  return Math.max(Math.min(position, viewport - size - margin), margin);
}
