import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Character, ContextUsage, ListedMessage, Message, Settings, StreamEvent, Thread } from '../shared/types';
import AmbientMusic from './AmbientMusic';
import Composer from './Composer';
import ChatOptionsDialog from './ChatOptionsDialog';
import ContextDialog from './ContextDialog';
import ContextMeter from './ContextMeter';
import Dialog from './Dialog';
import MessageItem, { type Speaker } from './MessageItem';
import ProfileSwitch from './ProfileSwitch';
import ReplayDialog from './ReplayDialog';
import { Slot } from './slots';
import { checkpointsOf } from '../shared/checkpoints';
import { CORE_LIMIT_DEFAULTS, CORE_LIMIT_FIELDS, limitOr } from '../shared/limits';
import { memberIds, readGroup } from '../shared/group';
import { userNameFor } from '../shared/names';
import { quickRepliesFor } from '../shared/quickReplies';
import { withLibraryPersona } from '../shared/personas';
import { imageStatus } from './images';
import { backgroundImageStyle, backgroundVideoUrl } from './scene';
import { api, errorText } from './util';

interface Props {
  thread: Thread;
  character: Character | null;
  characters: Map<number, Character>;
  settings: Settings;
  onSettings: (settings: Settings) => void;
  refreshKey: number;
  onNotice: (text: string) => void;
  onBranched: (thread: Thread) => void;
  // A message to scroll to, from a search; onJumped is called once it is shown.
  jumpTo: number | null;
  onJumped: () => void;
}

export default function ChatView({ thread, character, characters, settings, onSettings, refreshKey, onNotice, onBranched, jumpTo, onJumped }: Props) {
  const [messages, setMessages] = useState<ListedMessage[]>([]);
  const [busy, setBusy] = useState(false);
  const [stream, setStream] = useState<StreamEvent | null>(null);
  const [panel, setPanel] = useState(false);
  const [contextFor, setContextFor] = useState<Message | null>(null);
  const [replaying, setReplaying] = useState(false);
  const [options, setOptions] = useState(false);
  const [commandOutput, setCommandOutput] = useState('');
  const [version, setVersion] = useState(0);
  const [usage, setUsage] = useState<ContextUsage | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);

  const reload = useCallback(async () => {
    setMessages(await api.messages.list(thread.id));
    setVersion((value) => value + 1);
  }, [thread.id]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: refreshKey forces a reload
  useEffect(() => {
    void reload();
  }, [reload, refreshKey]);

  useEffect(() => {
    setStream(null);
    stickToBottom.current = true;
    void api.chat.isGenerating(thread.id).then(setBusy);
    const offChanged = api.on.threadChanged((id) => id === thread.id && void reload());
    const offStream = api.on.stream((event) => event.threadId === thread.id && setStream(event));
    return () => {
      offChanged();
      offStream();
    };
  }, [thread.id, reload]);

  // The numbers follow the chat: they are asked again whenever the messages reload, a reply ends, or the model or window changes.
  // biome-ignore lint/correctness/useExhaustiveDependencies: version, settings.model and settings.contextTokens only trigger the reload
  useEffect(() => {
    if (busy) return;
    let current = true;
    api.chat
      .contextUsage(thread.id)
      .then((value) => current && setUsage(value))
      .catch(() => current && setUsage(null));
    return () => {
      current = false;
    };
  }, [thread.id, version, busy, settings.model, settings.contextTokens, settings.unlimitedReplyReserve, settings.ignoreCharacterLimits, settings.imageAttachMode, settings.imageAttachTokens]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: scroll on new content
  useEffect(() => {
    const element = scroller.current;
    if (element && stickToBottom.current) element.scrollTop = element.scrollHeight;
  }, [messages.length, stream?.text]);

  // After the effect above, so the jump is not undone by following the newest message.
  useEffect(() => {
    if (jumpTo === null || !messages.some((message) => message.id === jumpTo)) return;
    const element = scroller.current?.querySelector(`[data-message-id="${jumpTo}"]`);
    if (!element) return;
    stickToBottom.current = false;
    element.scrollIntoView({ block: 'center' });
    element.classList.add('found');
    setTimeout(() => element.classList.remove('found'), 2500);
    onJumped();
  }, [jumpTo, messages, onJumped]);

  const run = async (action: () => Promise<void>): Promise<boolean> => {
    setBusy(true);
    let ok = true;
    try {
      await action();
    } catch (error) {
      ok = false;
      onNotice(errorText(error));
    } finally {
      setBusy(false);
      setStream(null);
      void reload();
    }
    return ok;
  };

  const shownThread = useMemo(() => withLibraryPersona(thread, settings, (id) => characters.get(id)), [thread, settings, characters]);
  const userName = userNameFor(shownThread, character, settings.userName);
  const characterName = character?.name ?? 'Character';
  const systemName = thread.systemCharacter?.name?.trim() || character?.systemCharacter?.name?.trim() || 'Narrator';
  const { avatarShape, avatarScale } = settings.appearance;
  const lookOf = (avatar: { size?: unknown; shape?: string } | undefined) => ({
    avatarScale: (Number(avatar?.size) > 0 ? Number(avatar?.size) : 1) * avatarScale,
    avatarShape: avatarShape || avatar?.shape,
  });
  const speakerFor = (message: Message): Speaker => {
    if (message.characterId === -1) {
      const avatar = shownThread.userCharacter?.avatar?.url ? shownThread.userCharacter.avatar : (character?.userCharacter?.avatar ?? {});
      return { name: userName, avatarUrl: avatar.url ?? '', ...lookOf(avatar), kind: 'user' };
    }
    if (message.characterId === -2) return { name: message.name || systemName, avatarUrl: '', kind: 'narrator' };
    const speaker = characters.get(message.characterId) ?? character;
    return {
      name: message.name || speaker?.name || 'Character',
      avatarUrl: speaker?.avatar?.url ?? '',
      ...lookOf(speaker?.avatar),
      wrapperStyle: speaker?.messageWrapperStyle,
      kind: 'ai',
    };
  };

  const checkpoints = useMemo(() => checkpointsOf(thread).filter((item) => messages.some((message) => message.id === item.messageId)), [thread, messages]);
  const branchFrom = (messageId: number) => void api.threads.branch(thread.id, messageId).then(onBranched, (error) => onNotice(errorText(error)));

  const shortcuts = useMemo(() => thread.shortcutButtons ?? [], [thread.shortcutButtons]);
  const group = useMemo(() => readGroup(thread), [thread]);
  const lastId = messages.at(-1)?.id;
  const quickReplies = useMemo(() => quickRepliesFor(settings.quickReplies ?? [], [thread.characterId, ...memberIds(thread)]), [settings.quickReplies, thread]);
  const status = imageStatus(messages, busy && stream ? { messageId: stream.messageId, text: stream.text } : null);

  const video = backgroundVideoUrl(character?.scene?.background);

  return (
    <div className="chat">
      <div className="chat-head">
        <div>
          <div className="chat-title">{thread.name}</div>
          <div className="hint">
            {characterName}
            {settings.model ? ` - ${settings.model}` : usage?.model ? ` - ${usage.model} (loaded in the server)` : ' - no model chosen or loaded'}
          </div>
          <ContextMeter usage={usage} />
          <AmbientMusic music={character?.scene?.music} />
          <ProfileSwitch settings={settings} onSaved={onSettings} onError={onNotice} />
          {checkpoints.length > 0 && (
            <select
              className="profile-switch"
              title="Start a new chat from a checkpoint"
              value=""
              disabled={busy}
              onChange={(event) => event.target.value && branchFrom(Number(event.target.value))}
            >
              <option value="">Checkpoints...</option>
              {checkpoints.map((item) => (
                <option key={item.messageId} value={item.messageId}>
                  Branch from: {item.name}
                </option>
              ))}
            </select>
          )}
        </div>
        <div className="chat-head-buttons">
          <button
            type="button"
            title="Save this chat as a JSON file that make replay can run against other models"
            onClick={() =>
              void api.threads
                .exportReplay(thread.id)
                .then((file) => file && onNotice(`Replay saved to ${file}`))
                .catch((error) => onNotice(errorText(error)))
            }
          >
            Export replay
          </button>
          <button
            type="button"
            title="Save this chat as plain text, Markdown or a SillyTavern .jsonl file"
            onClick={() =>
              void api.threads
                .exportChat(thread.id)
                .then((file) => file && onNotice(`Chat saved to ${file}`))
                .catch((error) => onNotice(errorText(error)))
            }
          >
            Export chat
          </button>
          <button type="button" title="Write this chat again with other models and compare them" onClick={() => setReplaying(true)}>
            Replay
          </button>
          <button type="button" title="Your name and story, reminders and more characters for this chat" onClick={() => setOptions(true)}>
            Options
          </button>
          <button type="button" onClick={() => setPanel((open) => !open)}>
            {panel ? 'Hide panel' : 'Panel'}
          </button>
        </div>
      </div>
      <div className="chat-body">
        <div className="chat-main">
          <div className="messages-frame">
            {video && <video key={video} className="scene-video" src={video} autoPlay loop muted playsInline aria-hidden="true" />}
            <div
              className="messages"
              style={backgroundImageStyle(character?.scene?.background)}
              ref={scroller}
              onScroll={(event) => {
                const element = event.currentTarget;
                stickToBottom.current = element.scrollHeight - element.scrollTop - element.clientHeight < 80;
              }}
            >
              {messages.length === 0 && <div className="empty hint">No messages yet. Write one below, or press Send to let {characterName} start.</div>}
              {messages.map((message) => (
                <MessageItem
                  key={message.id}
                  message={message}
                  text={stream?.messageId === message.id ? (stream.shown ?? stream.text) : (message.shown ?? message.message)}
                  liveReasoning={stream?.messageId === message.id ? stream.reasoning : ''}
                  liveTools={stream?.messageId === message.id ? stream.toolCalls : undefined}
                  speaker={speakerFor(message)}
                  characterName={characterName}
                  userName={userName}
                  isLast={message.id === lastId}
                  busy={busy}
                  streaming={busy && stream?.messageId === message.id}
                  liveRate={stream?.messageId === message.id ? stream.tokensPerSecond : null}
                  onEdit={(id, text) => void api.messages.edit(id, text).catch((error) => onNotice(errorText(error)))}
                  onDelete={(id) => void api.messages.delete(id).catch((error) => onNotice(errorText(error)))}
                  onRetry={(mode) => void run(() => api.chat.regenerate(thread.id, mode))}
                  onContinue={() => void run(() => api.chat.continueMessage(thread.id))}
                  onSwipe={(id, direction) => void api.messages.swipe(id, direction)}
                  checkpoint={checkpoints.find((item) => item.messageId === message.id)?.name}
                  onBranch={branchFrom}
                  onCheckpoint={(id, name) => void api.threads.setCheckpoint(thread.id, id, name).catch((error) => onNotice(errorText(error)))}
                  onShowContext={setContextFor}
                  onGenerateImage={(id, prompt) => api.images.generate(id, prompt).catch((error) => onNotice(errorText(error)))}
                  onKeepImage={(id, prompt, kept) => void api.images.keep(id, prompt, kept).catch((error) => onNotice(errorText(error)))}
                  onRemoveImage={(id, prompt) => void api.images.remove(id, prompt).catch((error) => onNotice(errorText(error)))}
                  onSaveImage={(id, prompt) => void api.images.save(id, prompt).catch((error) => onNotice(errorText(error)))}
                  onAttachment={(id, index, action) => void api.messages.attachment(id, index, action).catch((error) => onNotice(errorText(error)))}
                />
              ))}
            </div>
          </div>
          {status && (
            <div className="status-line" role="status">
              <span className="spinner" />
              {status}
            </div>
          )}
          <Composer
            threadId={thread.id}
            shortcuts={shortcuts}
            quickReplies={quickReplies}
            hotkeys={settings.hotkeys ?? {}}
            onContinue={() => void run(() => api.chat.continueMessage(thread.id))}
            onRetry={() => void run(() => api.chat.regenerate(thread.id, 'retry'))}
            characterName={characterName}
            userName={userName}
            placeholder={character?.messageInputPlaceholder}
            busy={busy}
            imageMaxSide={thread.withoutUser === true && thread.withoutCharacter === true ? undefined : limitOr(settings.imageAttachMaxSide, CORE_LIMIT_DEFAULTS.imageAttachMaxSide, CORE_LIMIT_FIELDS[2])}
            onNotice={onNotice}
            onSend={(text, images) =>
              run(async () => {
                const shown = (await api.chat.send(thread.id, text, images)).join('\n');
                // A long result, such as /help, would not fit the notice.
                if (shown.includes('\n') || shown.length > 200) setCommandOutput(shown);
                else if (shown) onNotice(shown);
              })
            }
            onStop={() => void api.chat.stop(thread.id)}
            onAuto={group.order !== 'manual' && group.turns > 0 && memberIds(thread).length > 1 ? () => void run(() => api.chat.autoRun(thread.id)) : undefined}
            onSaveShortcuts={(list) => api.threads.setShortcuts(thread.id, list)}
          />
        </div>
        <Slot name="chat.side" props={{ threadId: thread.id, refreshKey: version }} />
        {options && <ChatOptionsDialog thread={thread} character={character} characters={characters} onClose={() => setOptions(false)} onNotice={onNotice} />}
        {commandOutput && (
          <Dialog title="Command result" onClose={() => setCommandOutput('')} wide>
            <pre className="command-output">{commandOutput}</pre>
          </Dialog>
        )}
        {replaying && <ReplayDialog thread={thread} settings={settings} onClose={() => setReplaying(false)} onNotice={onNotice} />}
        {contextFor && <ContextDialog message={contextFor} messages={messages} nameOf={(message) => speakerFor(message).name} onClose={() => setContextFor(null)} />}
        {panel && (
          <aside className="chat-panel">
            <Slot name="thread.panel" props={{ threadId: thread.id, refreshKey: version }} />
          </aside>
        )}
      </div>
    </div>
  );
}
