import { CORE_LIMIT_FIELDS } from '../../shared/limits';
import type { Settings } from '../../shared/types';
import LimitsSection, { type LimitValues } from '../LimitsSection';

interface Props {
  draft: Settings;
  set: <K extends keyof Settings>(key: K, value: Settings[K]) => void;
  values: LimitValues;
  onChange: (key: string, value: string) => void;
}

export default function LimitsPage({ draft, set, values, onChange }: Props) {
  return (
    <>
      <p className="hint">
        Each character has its own "Max tokens per message" and paragraph limit in its editor, and the description and avatar generators have a max tokens field there. These are the other limits. Thinking tokens count against every token limit. Addons have their own limits on their pages.
      </p>
      <label className="check">
        <input type="checkbox" checked={draft.ignoreCharacterLimits} onChange={(event) => set('ignoreCharacterLimits', event.target.checked)} />
        <span>
          Ignore each character's token and paragraph limits
          <span className="hint block">On: sends no max_tokens and no paragraph rule, so replies end when the model decides. Off: each card's own limits apply. The limits in the cards stay saved either way.</span>
        </span>
      </label>
      <LimitsSection title="Replies and pictures" fields={CORE_LIMIT_FIELDS} values={values} onChange={onChange} />
    </>
  );
}
