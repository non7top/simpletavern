// Rough estimate; a server tokenizer would replace it.
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}
