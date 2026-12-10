import { useEffect, useState } from 'react';
import { avatarLook } from './avatarLook';
import { cropForThumbnail } from './avatarThumbnail';
import Dialog from './Dialog';

interface Props {
  name: string;
  url?: string;
  size?: number;
  scale?: number;
  shape?: string;
  zoom?: boolean;
  // Takes the width of a column and the height of the row it sits in, instead of a fixed size.
  fill?: boolean;
}

const MAX_THUMBNAIL_SIDE = 64;
const cache = new Map<string, string>();

// The pixel ratio changes when the window moves to the other screen.
function useDevicePixelRatio(): number {
  const [ratio, setRatio] = useState(window.devicePixelRatio || 1);
  useEffect(() => {
    const query = window.matchMedia(`(resolution: ${ratio}dppx)`);
    const update = () => setRatio(window.devicePixelRatio || 1);
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, [ratio]);
  return ratio;
}

// The browser shrinks a large picture into a small box with coarse filtering, so small avatars are drawn once at the screen's own pixel size with high-quality scaling.
function makeThumbnail(image: HTMLImageElement, width: number, height: number, portrait: boolean, ratio: number, key: string): string | null {
  const cached = cache.get(key);
  if (cached) return cached;
  const crop = cropForThumbnail(image.naturalWidth, image.naturalHeight, width / height, portrait);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * ratio));
  canvas.height = Math.max(1, Math.round(height * ratio));
  const context = canvas.getContext('2d');
  if (!context || canvas.width * 1.5 > crop.width) return null;
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  context.drawImage(image, crop.x, crop.y, crop.width, crop.height, 0, 0, canvas.width, canvas.height);
  const result = canvas.toDataURL('image/png');
  cache.set(key, result);
  return result;
}

export default function Avatar({ name, url, size = 36, scale, shape, zoom = false, fill = false }: Props) {
  const [failedUrl, setFailedUrl] = useState('');
  const [open, setOpen] = useState(false);
  const [thumbnail, setThumbnail] = useState<{ key: string; src: string } | null>(null);
  const ratio = useDevicePixelRatio();
  const look = avatarLook(size, scale, shape);
  const style = { ...look, fontSize: Math.min(look.width, look.height) * 0.45 };
  const small = !fill && !zoom && look.width <= MAX_THUMBNAIL_SIDE;
  const key = `${url}|${look.width}x${look.height}|${shape === 'portrait'}|${ratio}`;
  const shown = url && thumbnail?.key === key ? thumbnail.src : url;

  if (url && failedUrl !== url) {
    return (
      <>
        <img
          className={`avatar${zoom ? ' avatar-zoom' : ''}${fill ? ' avatar-fill' : ''}`}
          style={fill ? undefined : style}
          src={shown}
          alt=""
          onLoad={(event) => {
            if (!small || thumbnail?.key === key) return;
            const src = makeThumbnail(event.currentTarget, look.width, look.height, shape === 'portrait', ratio, key);
            if (src) setThumbnail({ key, src });
          }}
          onError={() => setFailedUrl(url)}
          onClick={zoom ? () => setOpen(true) : undefined}
        />
        {open && (
          <Dialog title={name} onClose={() => setOpen(false)} wide>
            <img className="avatar-large" src={url} alt={name} />
          </Dialog>
        )}
      </>
    );
  }
  return (
    <div className="avatar avatar-letter" style={style}>
      {(name.trim()[0] ?? '?').toUpperCase()}
    </div>
  );
}
