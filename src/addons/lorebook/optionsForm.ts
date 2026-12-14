import type { LoreOptions } from './logic';

// The options of an entry as the editor holds them: numbers stay text while they are typed.
export interface OptionsForm {
  disabled: boolean;
  regex: boolean;
  wholeWord: boolean;
  caseSensitive: boolean;
  secondary: string;
  secondaryAll: boolean;
  inChat: boolean;
  depth: string;
  probability: string;
  order: string;
  sticky: string;
  cooldown: string;
}

export const EMPTY_FORM: OptionsForm = {
  disabled: false,
  regex: false,
  wholeWord: false,
  caseSensitive: false,
  secondary: '',
  secondaryAll: false,
  inChat: false,
  depth: '1',
  probability: '',
  order: '',
  sticky: '',
  cooldown: '',
};

const text = (value: number | undefined) => (value === undefined ? '' : String(value));

export function formFromOptions(options: LoreOptions): OptionsForm {
  return {
    disabled: options.disabled === true,
    regex: options.regex === true,
    wholeWord: options.wholeWord === true,
    caseSensitive: options.caseSensitive === true,
    secondary: (options.secondary ?? []).join(', '),
    secondaryAll: options.secondaryAll === true,
    inChat: options.depth !== undefined,
    depth: text(options.depth) || '1',
    probability: text(options.probability),
    order: text(options.order),
    sticky: text(options.sticky),
    cooldown: text(options.cooldown),
  };
}

const number = (value: string): number | undefined => {
  const parsed = Number(value);
  return value.trim() !== '' && Number.isFinite(parsed) ? parsed : undefined;
};

// The server drops values out of range, so this only turns the form into numbers and lists.
export function optionsFromForm(form: OptionsForm): Record<string, unknown> {
  return {
    disabled: form.disabled,
    regex: form.regex,
    wholeWord: form.wholeWord,
    caseSensitive: form.caseSensitive,
    secondary: form.secondary.split(',').map((word) => word.trim()).filter(Boolean),
    secondaryAll: form.secondaryAll,
    depth: form.inChat ? number(form.depth) : undefined,
    probability: number(form.probability),
    order: number(form.order),
    sticky: number(form.sticky),
    cooldown: number(form.cooldown),
  };
}
