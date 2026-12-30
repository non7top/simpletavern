export function fitSize(width: number, height: number, maxSide: number): { width: number; height: number } {
  const scale = Math.min(1, maxSide / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

// Always written out as JPEG: every vision server reads it, and it keeps the library small.
export async function attachmentDataUrl(image: Blob, maxSide: number): Promise<string> {
  const bitmap = await createImageBitmap(image);
  const canvas = document.createElement('canvas');
  Object.assign(canvas, fitSize(bitmap.width, bitmap.height, maxSide));
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Could not process the image.');
  // JPEG has no transparency, which would otherwise turn black.
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas.toDataURL('image/jpeg', 0.9);
}
