// Shared by CharacterDialog (to prefill the editable prompt) and characterDescription (to send it).
// Counts reasoning tokens too, so it has to leave room for thinking plus the full description.
export const DEFAULT_DESCRIPTION_MAX_TOKENS = 4000;
export const MIN_DESCRIPTION_MAX_TOKENS = 256;
export const MAX_DESCRIPTION_MAX_TOKENS = 100000;
export const DEFAULT_DESCRIPTION_INSTRUCTION = [
  'You write character descriptions for interactive roleplay chats so an actor or model can faithfully play the character.',
  'Use an information-dense style (200-600 words, mostly short sentences, no purple prose or flowery filler).',
  'Refer to the character as {{char}} (or by their name if given) and to the user as {{user}}.',
  'Write in grounded, specific prose rather than defaulting to generic archetype labels unless the user asks for them.',
  'Return only the character description using this exact template, with no extra preamble or wrapper:',
  '',
  '# Visual Description:',
  '(One short, concise, information-dense paragraph describing what they look like and wear.)',
  '',
  '# Personality Description:',
  '(One information-dense paragraph in short sentences covering personality, idiosyncrasies, goals, fears, likes, dislikes, ethics, and how they relate to {{user}}.)',
  '',
  '# Roleplay Behavior Examples:',
  '(A numbered list of 5 separate, diverse roleplay moments showing how the character speaks, acts, and reacts. Each item must start with *action* or "speech" and use *asterisks* for actions and "quotes" for speech, with enough context to capture a distinct side of the character.)',
].join('\n');

export const DEFAULT_AVATAR_INSTRUCTION = [
  'Write one concise visual prompt for an AI image generator to create a character portrait avatar.',
  'Include framing, appearance, hair, eyes, expression, clothing, pose, lighting, and background based on the character details.',
  'Keep it focused on a single character portrait so it reads cleanly as an avatar.',
  'Return only the image prompt text itself, with no title, labels, quotes, or commentary.',
].join('\n');
