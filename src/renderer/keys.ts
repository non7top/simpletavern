export type ComposerAction = 'send' | 'impersonate';

interface KeyInfo {
  key: string;
  shiftKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  isComposing?: boolean;
}

export const otherAction = (action: ComposerAction): ComposerAction => (action === 'send' ? 'impersonate' : 'send');

// Shift+Enter is left alone so the textarea inserts a newline.
export function actionForKey(event: KeyInfo, defaultAction: ComposerAction): ComposerAction | null {
  if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return null;
  return event.ctrlKey || event.metaKey ? otherAction(defaultAction) : defaultAction;
}
