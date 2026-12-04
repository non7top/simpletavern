import type { LibraryStatus, WriteFailure } from '../shared/types';
import { api, errorText } from './util';

interface Props {
  status: LibraryStatus | null;
  failures: WriteFailure[];
  onNotice: (text: string) => void;
}

export default function Banners({ status, failures, onNotice }: Props) {
  const retry = (id: number) => void api.failures.retry(id).catch((error) => onNotice(errorText(error)));
  const dismiss = (failure: WriteFailure) => {
    if (failure.messageId !== null && !window.confirm('Discard the text that was not saved?')) return;
    void api.failures.dismiss(failure.id);
  };
  if (!status?.readOnly && !status?.warnings.length && !failures.length) return null;
  return (
    <div className="banners" role="alert">
      {status?.readOnly && (
        <div className="banner banner-warn">
          The library is read-only, so changes cannot be saved. Exporting still works. {status.reason ? <span className="hint">{status.reason}</span> : null}
        </div>
      )}
      {status?.warnings.map((warning) => (
        <div key={warning} className="banner banner-warn">
          {warning}
        </div>
      ))}
      {failures.map((failure) => (
        <div key={failure.id} className="banner banner-error">
          <span>
            Not saved: {failure.label}. {failure.reason}
          </span>
          <span className="banner-tools">
            <button type="button" onClick={() => retry(failure.id)}>
              Try again
            </button>
            <button type="button" className="btn-plain" onClick={() => dismiss(failure)}>
              Dismiss
            </button>
          </span>
        </div>
      ))}
    </div>
  );
}
