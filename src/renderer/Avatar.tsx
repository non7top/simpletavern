import { useState } from 'react';
import { avatarLook } from './avatarLook';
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

export default function Avatar({ name, url, size = 36, scale, shape, zoom = false, fill = false }: Props) {
  const [failedUrl, setFailedUrl] = useState('');
  const [open, setOpen] = useState(false);
  const look = avatarLook(size, scale, shape);
  const style = { ...look, fontSize: Math.min(look.width, look.height) * 0.45 };

  if (url && failedUrl !== url) {
    return (
      <>
        <img
          className={`avatar${zoom ? ' avatar-zoom' : ''}${fill ? ' avatar-fill' : ''}`}
          style={fill ? undefined : style}
          src={url}
          alt=""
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
