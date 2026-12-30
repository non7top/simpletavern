import { useEffect, useMemo, useState } from 'react';
import { describeGeneration, readGeneration, readParts, readPrompt } from '../shared/generation';
import type { Message } from '../shared/types';
import Dialog from './Dialog';
import { api } from './util';

interface Props {
  message: Message;
  messages: Message[];
  nameOf: (message: Message) => string;
  onClose: () => void;
}

interface LoreEntry {
  id: number;
  text: string;
}

// What the model was given for one message: the instruction, summaries, lore and the history it saw.
export default function ContextDialog({ message, messages, nameOf, onClose }: Props) {
  const [lore, setLore] = useState<LoreEntry[] | null>(null);
  const loreIds = useMemo(() => (message.loreIdsUsed ?? []).filter((id) => typeof id === 'number'), [message.loreIdsUsed]);
  const byId = new Map(messages.map((candidate) => [candidate.id, candidate]));

  useEffect(() => {
    if (loreIds.length === 0) return setLore([]);
    api.addons
      .call('lorebook', 'byIds', { ids: loreIds })
      .then((entries) => setLore(entries as LoreEntry[]))
      .catch(() => setLore(null));
  }, [loreIds]);

  const summaries = (message.summariesUsed ?? []).flatMap((use) => {
    const text = byId.get(use.messageId)?.summariesEndingHere?.[String(use.level)];
    return text ? [{ key: `${use.messageId}-${use.level}`, level: use.level, text }] : [];
  });
  const generation = readGeneration(message.customData);
  const count = Math.max(message.variants.length, 1);
  const active = message.variants.indexOf(null) === -1 ? message.variants.length : message.variants.indexOf(null);
  const prompt = readPrompt(message.customData, count, active);
  const parts = readParts(message.customData, count, active);
  const used = (message.messageIdsUsed ?? []).filter((id) => id !== -1).map((id) => byId.get(id));

  return (
    <Dialog title="What the character used for this message" onClose={onClose} wide>
      <div className="context">
        <h3>Written with</h3>
        {generation ? (
          <ul>
            {describeGeneration(generation).map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        ) : (
          <p className="hint">Not recorded for this message.</p>
        )}

        <h3>Prompt parts, in the order sent</h3>
        {parts.length === 0 ? (
          <p className="hint">Not recorded for this message.</p>
        ) : (
          <ol className="context-parts">
            {parts.map((part, index) => (
              <li key={index}>
                {part.label} <span className="hint">about {part.tokens} tokens</span>
              </li>
            ))}
          </ol>
        )}

        <h3>Instruction used</h3>
        {message.instruction ? <p className="pre">{message.instruction}</p> : <p className="hint">None.</p>}

        {prompt && (
          <>
            <h3>Prompt used</h3>
            <details>
              <summary>Show the system message and the task (the chat is under Messages used)</summary>
              <p className="pre">{prompt}</p>
            </details>
          </>
        )}

        <h3>Memories used</h3>
        <p className="hint">No memories were used. Memories are not part of this app yet.</p>

        <h3>Lore entries used</h3>
        {loreIds.length === 0 && <p className="hint">No lore entries were used.</p>}
        {loreIds.length > 0 && lore === null && <p className="hint">{loreIds.length} lore entries were used (the lorebook addon is not available to show them).</p>}
        {lore && lore.length > 0 && (
          <ul>
            {lore.map((entry) => (
              <li key={entry.id}>{entry.text}</li>
            ))}
          </ul>
        )}

        <h3>Summaries used</h3>
        {summaries.length === 0 && <p className="hint">No summaries were used.</p>}
        {summaries.map((summary) => (
          <p key={summary.key} className="pre">
            <b>Level {summary.level}:</b> {summary.text}
          </p>
        ))}

        <h3>Messages used</h3>
        {used.length === 0 ? (
          <p className="hint">Not recorded for this message.</p>
        ) : (
          <details>
            <summary>
              Show {used.length} messages
            </summary>
            {used.map((entry, index) => (
              <p key={entry?.id ?? `missing-${index}`} className="pre">
                {entry ? (
                  <>
                    <b>[{nameOf(entry)}]:</b> {entry.message}
                  </>
                ) : (
                  <span className="hint">[???]: this message no longer exists.</span>
                )}
              </p>
            ))}
          </details>
        )}
      </div>
    </Dialog>
  );
}
