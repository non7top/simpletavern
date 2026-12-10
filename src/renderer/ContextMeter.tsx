import { describeContext } from '../shared/contextUsage';
import type { ContextUsage } from '../shared/types';

export default function ContextMeter({ usage }: { usage: ContextUsage | null }) {
  if (!usage) return null;
  const view = describeContext(usage);
  return (
    <div className="context-meter" title={view.title}>
      <span className="context-bar">
        <span className={`context-fill ${view.level}`} style={{ width: `${view.fill}%` }} />
      </span>
      <span className="hint">{view.label}</span>
    </div>
  );
}
