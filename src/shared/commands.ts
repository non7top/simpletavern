// A command needs whitespace after its name, so a bare "/nar" is an ordinary message, as in Perchance.
export const COMMAND_PATTERN = /^\/(\w+)[ \t]([\s\S]*)$/;

export const isCommand = (text: string): boolean => COMMAND_PATTERN.test(text.trimStart());
