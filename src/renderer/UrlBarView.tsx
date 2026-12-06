import { useEffect, useRef, useState } from 'react';
import type { CaptureState, NavState } from '../shared/urlbar';

const NO_CAPTURE: CaptureState = { active: false, count: 0, file: '', error: '' };

export default function UrlBarView() {
  const [nav, setNav] = useState<NavState>({ url: '', loading: false });
  const [capture, setCapture] = useState<CaptureState>(NO_CAPTURE);
  const [text, setText] = useState('');
  const [editing, setEditing] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const api = window.urlBar;
    api.getNavState().then(setNav);
    api.getCaptureState().then((state) => state && setCapture(state));
    const offNav = api.onNavState(setNav);
    const offCapture = api.onCaptureState(setCapture);
    const offFocus = api.onFocusUrl(() => {
      input.current?.focus();
      input.current?.select();
    });
    return () => {
      offNav();
      offCapture();
      offFocus();
    };
  }, []);

  const captureTitle = capture.error
    ? `Capture failed: ${capture.error}`
    : capture.active
      ? `Recording every request of this page to ${capture.file}. Click to stop.`
      : capture.file
        ? `Last capture: ${capture.file}. Click to record again.`
        : 'Record every request of this page (and its frames) to a file. Request bodies and the text-generation replies are kept; cookies and authorization headers are not.';

  return (
    <div className="toolbar">
      <input
        ref={input}
        className="url"
        type="text"
        spellCheck={false}
        value={editing ? text : nav.url}
        onFocus={(event) => {
          setText(nav.url);
          setEditing(true);
          event.currentTarget.select();
        }}
        onBlur={() => setEditing(false)}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            window.urlBar.go(text);
            input.current?.blur();
          } else if (event.key === 'Escape') {
            input.current?.blur();
          }
        }}
      />
      <button type="button" className={capture.active ? 'capture recording' : 'capture'} title={captureTitle} onClick={() => window.urlBar.toggleCapture().then((state) => state && setCapture(state))}>
        {capture.active ? `Stop capture (${capture.count})` : capture.error ? 'Capture failed' : 'Capture'}
      </button>
      {!capture.active && capture.file && !capture.error && (
        <>
          <span className="capture-file" title={capture.file}>
            {capture.file.split(/[\\/]/).pop()}
          </span>
          <button type="button" className="capture-open" title={`Show ${capture.file} in folder`} onClick={() => void window.urlBar.openCapture()}>
            Show in folder
          </button>
        </>
      )}
      <div className={nav.loading ? 'loading-bar active' : 'loading-bar'} />
    </div>
  );
}
