// A scene value is a URL string or { url }, depending on who wrote the row.
export function sceneUrl(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  if (value && typeof value === 'object' && typeof (value as { url?: unknown }).url === 'string') return (value as { url: string }).url.trim();
  return '';
}

const IMAGE_URL = /^(https?:\/\/|data:image\/)/i;

// Only images: a video background is stored and edited but not played.
export function backgroundImageStyle(value: unknown): { backgroundImage: string; backgroundSize: string; backgroundPosition: string } | undefined {
  const url = sceneUrl(value);
  if (!IMAGE_URL.test(url) || /\.(mp4|webm|mov|m4v)(\?|#|$)/i.test(url)) return undefined;
  return { backgroundImage: `url(${JSON.stringify(url)})`, backgroundSize: 'cover', backgroundPosition: 'center' };
}
