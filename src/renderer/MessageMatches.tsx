import { useEffect, useState } from 'react';
import type { MessageMatch, MessageSearch, ThreadSummary } from '../shared/types';
import { api, errorText } from './util';

interface Props {
  query: string;
  // Searches again when the chats change.
  threads: ThreadSummary[];
  onOpen: (match: MessageMatch) => void;
}

export default function MessageMatches({ query, threads, onOpen }: Props) {
  const [result, setResult] = useState<MessageSearch | null>(null);
  const [error, setError] = useState('');

  // biome-ignore lint/correctness/useExhaustiveDependencies: threads triggers a new search
  useEffect(() => {
    let current = true;
    setError('');
    const timer = setTimeout(() => {
      api.threads
        .search(query)
        .then((found) => current && setResult(found))
        .catch((failure) => current && setError(errorText(failure)));
    }, 300);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [query, threads]);

  return (
    <>
      <h4 className="pad">In messages</h4>
      {error && <div className="error">{error}</div>}
      {result?.matches.length === 0 && <div className="hint pad">No message has this text.</div>}
      {result?.matches.map((match) => (
        <button key={match.messageId} type="button" className="match" onClick={() => onOpen(match)}>
          <span className="hint">
            {match.threadName} - {match.speaker}
          </span>
          <span>
            {match.before}
            <mark>{match.match}</mark>
            {match.after}
          </span>
        </button>
      ))}
      {result?.more && <div className="hint pad">Showing the first {result.matches.length} matches. Type more to narrow them.</div>}
    </>
  );
}
