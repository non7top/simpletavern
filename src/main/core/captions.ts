import { attachmentsOf, withAttachments } from '../../shared/attachments';
import type { Message } from '../../shared/types';
import { chatOnce, type LlmConfig, stripThinking } from './llm';
import type { Store } from './store';

export const CAPTION_PROMPT = 'Describe this image in one short paragraph: who or what is in it, what is happening, the setting, and any readable text. Reply with only the description.';

interface Options {
  model: string;
  maxTokens: number;
  reasoningEffort?: 'none';
  signal?: AbortSignal;
}

// Captions every image the next prompt would include and that has none yet.
export async function captionImages(store: Store, messages: Message[], config: LlmConfig, options: Options, fetchImpl?: typeof fetch): Promise<void> {
  for (const message of messages) {
    if (message.hiddenFrom?.includes('ai')) continue;
    for (const attachment of attachmentsOf(message.customData)) {
      if (attachment.hidden || attachment.caption) continue;
      let caption: string;
      try {
        // The text-completion endpoint cannot take images, so captions always use the chat endpoint.
        const reply = await chatOnce(
          { ...config, mode: 'chat' },
          { ...options, temperature: 0.2, messages: [{ role: 'user', content: CAPTION_PROMPT, images: [attachment.dataUrl] }] },
          fetchImpl,
        );
        caption = stripThinking(reply);
        if (!caption) throw new Error('the model sent an empty reply');
      } catch (error) {
        if (options.signal?.aborted) throw error;
        throw new Error(`Captioning an image with ${options.model} failed: ${error instanceof Error ? error.message : String(error)}`);
      }
      // Read again: the message may have changed while the model was writing.
      const saved = store.getMessage(message.id);
      if (!saved) continue;
      saved.customData = withAttachments(saved.customData, attachmentsOf(saved.customData).map((item) => (item.dataUrl === attachment.dataUrl ? { ...item, caption } : item)));
      store.saveMessage(saved);
    }
  }
}
