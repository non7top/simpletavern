import { describe, expect, it } from 'vitest';
import { cleanOptions } from './logic';
import { EMPTY_FORM, formFromOptions, optionsFromForm } from './optionsForm';

describe('lorebook options form', () => {
  it('shows an entry with no options as an empty form', () => {
    expect(formFromOptions({})).toEqual(EMPTY_FORM);
    expect(cleanOptions(optionsFromForm(EMPTY_FORM))).toEqual({});
  });

  it('round-trips every option through the form and the server cleaning', () => {
    const options = { disabled: true, regex: true, wholeWord: true, caseSensitive: true, secondary: ['a', 'b'], secondaryAll: true, depth: 0, probability: 25, order: 7, sticky: 2, cooldown: 4 };
    expect(cleanOptions(optionsFromForm(formFromOptions(options)))).toEqual(options);
  });

  it('keeps the depth only while the entry is placed in the chat, and ignores text that is not a number', () => {
    const form = { ...EMPTY_FORM, depth: '3', probability: 'abc', secondary: ' x , ,y ' };
    expect(cleanOptions(optionsFromForm(form))).toEqual({ secondary: ['x', 'y'] });
    expect(cleanOptions(optionsFromForm({ ...form, inChat: true }))).toEqual({ depth: 3, secondary: ['x', 'y'] });
  });
});
