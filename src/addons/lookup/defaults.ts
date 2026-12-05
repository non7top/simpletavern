// Shared by the dialog (to show it) and the distill call (to send it); no Node imports, so the renderer can load it.
export const DEFAULT_INSTRUCTION =
  'Extract structured lorebook entries from the following reference text. Strip out real-world publication history, reception, and merchandising, and focus strictly on story, characters, dynamics, and themes. ' +
  'Write an entry only when the text gives facts about it; skip anything the text does not describe.';

export const MAX_INSTRUCTION = 1500;
