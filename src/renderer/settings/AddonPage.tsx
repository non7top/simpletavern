import type { AddonInfo } from '../../shared/types';
import LimitsSection, { type LimitValues } from '../LimitsSection';
import { hasSlot, Slot } from '../slots';
import type { AddonLimits } from './addonLimits';

interface Props {
  addon: AddonInfo;
  limits?: AddonLimits;
  values: LimitValues;
  onChange: (key: string, value: string) => void;
}

// The settings of one addon: what it wrote itself, then its numbers.
export default function AddonPage({ addon, limits, values, onChange }: Props) {
  return (
    <>
      <span className="hint">{addon.description}</span>
      {hasSlot('settings.section', addon.id) && <Slot name="settings.section" addonId={addon.id} props={{}} />}
      {limits && <LimitsSection title="Limits" fields={limits.fields} values={values} onChange={onChange} />}
    </>
  );
}

// Whether the addon has anything to show on its own page.
export const hasAddonPage = (addon: AddonInfo, limits: AddonLimits | undefined): boolean => addon.enabled && addon.available && (limits !== undefined || hasSlot('settings.section', addon.id));
