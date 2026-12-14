const MAX_SIDE = 1024;
const KEEP_AS_IS_BYTES = 300_000;

export const firstImage = <T extends { type: string }>(files: ArrayLike<T> | null | undefined): T | null =>
  Array.from(files ?? []).find((file) => file.type.startsWith('image/')) ?? null;

const readAsDataUrl = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error('Could not read the image.'));
    reader.readAsDataURL(blob);
  });

// Small images and GIFs are kept byte for byte; anything bigger is shrunk so the character card stays light.
export async function avatarDataUrl(image: Blob): Promise<string> {
  if (image.type === 'image/gif') return readAsDataUrl(image);
  const bitmap = await createImageBitmap(image);
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  if (scale === 1 && image.size <= KEEP_AS_IS_BYTES) {
    bitmap.close();
    return readAsDataUrl(image);
  }
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Could not process the image.');
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas.toDataURL('image/webp', 0.92);
}
