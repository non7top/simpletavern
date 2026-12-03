import { useEffect, useRef, useState } from 'react';
import type { NavState } from '../shared/urlbar';

export default function UrlBarView() {
  const [nav, setNav] = useState<NavState>({ url: '', loading: false });
  const [text, setText] = useState('');
  const [editing, setEditing] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const api = window.urlBar;
    api.getNavState().then(setNav);
    const offNav = api.onNavState(setNav);
    const offFocus = api.onFocusUrl(() => {
      input.current?.focus();
      input.current?.select();
    });
    return () => {
      offNav();
      offFocus();
    };
  }, []);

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
      <div className={nav.loading ? 'loading-bar active' : 'loading-bar'} />
    </div>
  );
}
