// A scene value is a URL string or { url }, depending on who wrote the row.
export function sceneUrl(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  if (value && typeof value === 'object' && typeof (value as { url?: unknown }).url === 'string') return (value as { url: string }).url.trim();
  return '';
}

const IMAGE_URL = /^(https?:\/\/|data:image\/)/i;

const VIDEO_URL = /^(data:video\/|https?:\/\/[^?#]*\.(mp4|webm|mov|m4v)(\?|#|$))/i;

export function backgroundVideoUrl(value: unknown): string | undefined {
  const url = sceneUrl(value);
  return VIDEO_URL.test(url) ? url : undefined;
}

export function backgroundImageStyle(value: unknown): { backgroundImage: string; backgroundSize: string; backgroundPosition: string } | undefined {
  const url = sceneUrl(value);
  if (!IMAGE_URL.test(url) || backgroundVideoUrl(url)) return undefined;
  return { backgroundImage: `url(${JSON.stringify(url)})`, backgroundSize: 'cover', backgroundPosition: 'center' };
}
