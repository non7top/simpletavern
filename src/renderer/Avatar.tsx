import { useState } from 'react';

export default function Avatar({ name, url, size = 36 }: { name: string; url?: string; size?: number }) {
  const [failed, setFailed] = useState(false);
  const style = { width: size, height: size, fontSize: size * 0.45 };
  if (url && !failed) {
    return <img className="avatar" style={style} src={url} alt="" onError={() => setFailed(true)} />;
  }
  return (
    <div className="avatar avatar-letter" style={style}>
      {(name.trim()[0] ?? '?').toUpperCase()}
    </div>
  );
}
