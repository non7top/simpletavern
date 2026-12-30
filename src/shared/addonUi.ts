import type { ComponentType } from 'react';
import type { ListedMessage } from './types';

export interface SlotProps {
  // Extra controls inside an addon's block in the settings dialog.
  'settings.section': Record<string, never>;
  // A panel beside the chat for the open thread.
  'thread.panel': { threadId: number; refreshKey: number };
  // A column beside the messages that is always there; render nothing when there is nothing to show.
  'chat.side': { threadId: number; refreshKey: number };
  // A dialog opened from the Tools menu; threadId is null when no chat is open.
  'tools.dialog': { threadId: number | null; onClose: () => void };
  // The list under the Lore tab of the sidebar; filter is the text of the search box.
  'sidebar.lore': { filter: string; threadId: number | null };
  // Buttons on each message, after the core ones. `text` is the message as shown (macros filled in).
  'message.actions': { message: ListedMessage; text: string };
  // Extra fields in the character dialog. characterId is null until the character is saved.
  'character.fields': { characterId: number | null };
  // Buttons next to the send buttons. insertText adds to the message being written.
  'composer.actions': { threadId: number; insertText: (text: string) => void };
}

export type SlotName = keyof SlotProps;

export interface UiRegistry {
  // Events between components and addon UIs. Main-side events arrive as `<addon id>:<name>`, and 'core:reply' follows every finished reply.
  // Names emitted here are prefixed with the addon id. The core components emit 'ui:...' names (see docs/ADDONS.md).
  events: {
    on: (name: string, listener: (payload: unknown) => void) => () => void;
    emit: (name: string, payload?: unknown) => void;
  };
  // Objects that addon UIs and components offer to each other.
  services: {
    provide: (name: string, implementation: unknown) => void;
    use: <T>(name: string) => T | undefined;
  };
  // Calls a handler of any addon's main side (the addon's own ipc.handle).
  call: (addonId: string, verb: string, args?: unknown) => Promise<unknown>;
  slot: <N extends SlotName>(name: N, component: ComponentType<SlotProps[N]>) => void;
}
