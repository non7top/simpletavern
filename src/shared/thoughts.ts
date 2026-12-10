const SPEAKER = String.raw`(?:[A-Z][\w'-]*|she|he|they|it|I)`;
const VERB = String.raw`(?:thought|thinks|think|wondered|wonders|mused|muses|reflected|reflects)`;
// A thought is written as [words,] with a clause like "she thought." after it. A bracket that starts with a label and a colon, like [Scene: ...], is not a thought.
const THOUGHT = new RegExp(String.raw`\[(?![^\]\n]{0,20}:)[^\]\n]+\](?:\s*,)?(?:\s+${SPEAKER}\s+${VERB}\b[^.!?\n]*[.!?]?)?`, 'g');

// What another character may know: their words and actions, not what they thought.
export function withoutThoughts(text: string): string {
  const stripped = text.replace(THOUGHT, '');
  if (stripped === text) return text;
  return stripped
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
