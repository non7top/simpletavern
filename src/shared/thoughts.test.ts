import { describe, expect, it } from 'vitest';
import { withoutThoughts } from './thoughts';

describe('withoutThoughts', () => {
  it('removes a bracketed thought and the clause that names who thought it', () => {
    const text = '[I hope the rye kills the chill,] Kaelen thought.\n*He leaned on the wall*\n"Another miserable day," he muttered.';
    expect(withoutThoughts(text)).toBe('*He leaned on the wall*\n"Another miserable day," he muttered.');
  });

  it('removes a thought in the middle of a line and closes the gap', () => {
    expect(withoutThoughts('*Chloe looks up* [He sounds so weary, I hope he rests,] she thought. "Hello there."')).toBe('*Chloe looks up* "Hello there."');
  });

  it('removes a bracket with no clause after it', () => {
    expect(withoutThoughts('She smiles. [This is going well.] "Welcome."')).toBe('She smiles. "Welcome."');
  });

  it('keeps labelled brackets and text without brackets as they are', () => {
    expect(withoutThoughts('[Scene: the tavern at night]\nA door creaks.')).toBe('[Scene: the tavern at night]\nA door creaks.');
    expect(withoutThoughts('Plain text, "spoken", *acted*.')).toBe('Plain text, "spoken", *acted*.');
  });

  it('returns an empty string when the message was only a thought', () => {
    expect(withoutThoughts('[Nobody must know,] she thought.')).toBe('');
  });
});
