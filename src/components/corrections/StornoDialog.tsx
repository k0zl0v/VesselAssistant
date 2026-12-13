import { useState, type ReactNode } from 'react';
import { useT } from '../../i18n';
import { describeError } from '../../i18n/errors';
import { Dialog } from '../ui/Dialog';
import { ReasonField } from './ReasonField';

interface Props {
  title: string;
  /** What the storno does, in numbers. */
  children: ReactNode;
  onConfirm: (reason: string) => Promise<void>;
  onClose: () => void;
  testId: string;
}

/** Storno of a lot or a discharge: the consequence, a mandatory reason, then the reversal. */
export function StornoDialog({ title, children, onConfirm, onClose, testId }: Props) {
  const t = useT();
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit(): Promise<void> {
    if (!reason.trim()) {
      setMissing(true);
      setError(t('error.correction.reason_required'));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onConfirm(reason.trim());
      onClose();
    } catch (e) {
      setError(describeError(e));
      setBusy(false);
    }
  }

  return (
    <Dialog title={title} onClose={onClose} testId={testId}>
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <div className="dialog-body">
          <div className="banner banner-warning correction-consequence" data-testid={`${testId}-text`}>
            {children}
          </div>
          <div className="form-grid">
            <ReasonField value={reason} onChange={setReason} invalid={missing} testId={`${testId}-reason`} />
          </div>
          {error && (
            <p className="field-error" role="alert" data-testid={`${testId}-error`}>
              {error}
            </p>
          )}
        </div>
        <div className="dialog-footer">
          <button type="button" className="btn" onClick={onClose} disabled={busy} data-testid={`${testId}-cancel`}>
            {t('corr.cancel')}
          </button>
          <button type="submit" className="btn btn-danger" disabled={busy} data-testid={`${testId}-confirm`}>
            {t('corr.storno.confirm')}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
