export type ImagePromptStyle = 'auto' | 'natural' | 'tags' | 'custom';
export type ResolvedImageStyle = 'natural' | 'tags';

export const MAX_IMAGE_INSTRUCTION = 2000;

// The instruction Perchance gives its narrator to write the prompt of /image.
export const NATURAL_INSTRUCTION =
  "In one paragraph, describe all visual details of the above, current situation in the above chat/story/rp. Don't progress the story. Just describe the current scene/situation. Use visually descriptive language. Ensure you describe everything, including what the characters (if any) look like. This description will be used as the prompt for an AI image generator, so you can't assume the AI image generation model knows what the characters look like.";

export const TAGS_INSTRUCTION =
  "In one line, list the visual details of the above, current situation in the above chat/story/rp as at least 15 comma-separated tags for an anime image generator that was trained on Danbooru-style tags. Don't progress the story. Cover the number of people, each character's name as the chat writes it together with what they look like (hair, eyes, build, clothing), their expressions, poses and actions, then the setting, objects, lighting and camera angle. The image generator does not know the characters, so tag their looks. Write each tag with spaces, one to four words, never a sentence. This line is only an example of the shape, for a different scene, and must not be copied: solo, baker, short brown hair, apron, flour on cheek, smiling, kneading dough, wooden counter, warm kitchen, morning light, from the side. Reply with the tags only.";

// SDXL and SD 1.x checkpoints (the anime ones included) follow tags; Flux, Qwen-Image, SD 3.x and the rest read sentences.
export function recommendedImageStyle(architecture: string): ResolvedImageStyle {
  return /stable-diffusion-xl|stable-diffusion-v1|sdxl|sd-?1/i.test(architecture) ? 'tags' : 'natural';
}

export function imageInstructionFor(style: ImagePromptStyle, custom: string, recommended: ResolvedImageStyle): string {
  if (style === 'custom') return custom.trim().slice(0, MAX_IMAGE_INSTRUCTION) || NATURAL_INSTRUCTION;
  const resolved = style === 'auto' ? recommended : style;
  return resolved === 'tags' ? TAGS_INSTRUCTION : NATURAL_INSTRUCTION;
}
