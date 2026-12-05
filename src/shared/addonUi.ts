import type { ComponentType } from 'react';

export interface SlotProps {
  // Extra controls inside an addon's block in the settings dialog.
  'settings.section': Record<string, never>;
  // A panel beside the chat for the open thread.
  'thread.panel': { threadId: number; refreshKey: number };
  // A dialog opened from the Tools menu; threadId is null when no chat is open.
  'tools.dialog': { threadId: number | null; onClose: () => void };
  // The list under the Lore tab of the sidebar; filter is the text of the search box.
  'sidebar.lore': { filter: string; threadId: number | null };
}

export type SlotName = keyof SlotProps;

export interface UiRegistry {
  slot: <N extends SlotName>(name: N, component: ComponentType<SlotProps[N]>) => void;
}
