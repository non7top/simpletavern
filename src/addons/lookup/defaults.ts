// Shared by the dialog (to show it) and the distill call (to send it); no Node imports, so the renderer can load it.
export const DEFAULT_INSTRUCTION =
  'Extract structured lorebook entries from the following reference text. Strip out citations, reception, merchandising and publication history unless they matter to the subject. ' +
  'For fiction, focus on story, characters, dynamics and themes; for a real place, thing or event, focus on what it is, where, when, who was involved and how it works. ' +
  'Write an entry only when the text gives facts about it; skip anything the text does not describe.';

export const MAX_INSTRUCTION = 1500;
