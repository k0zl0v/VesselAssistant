import '../../styles/corrections.css';
import { useId } from 'react';
import { useT } from '../../i18n';

interface Props {
  value: string;
  onChange: (value: string) => void;
  /** Marked invalid after a submit without a reason. */
  invalid?: boolean;
  testId?: string;
}

/** The mandatory «Причина» of a correction or a storno; the audit triggers store it with the old values. */
export function ReasonField({ value, onChange, invalid, testId = 'correction-reason' }: Props) {
  const t = useT();
  const id = useId();
  return (
    <div className="field span-2 correction-reason">
      <label className="field-label" htmlFor={id}>
        {t('corr.reason.label')}
      </label>
      <textarea
        id={id}
        className="input correction-reason-input"
        rows={2}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={t('corr.reason.placeholder')}
        aria-invalid={invalid || undefined}
        aria-describedby={`${id}-hint`}
        required
        data-testid={testId}
      />
      <p className="field-hint" id={`${id}-hint`}>
        {t('corr.reason.hint')}
      </p>
    </div>
  );
}

/** Decimal input as typed on a ship PC: a comma is a decimal point, spaces are ignored. */
export function parseDecimal(value: string): number {
  const cleaned = value.replace(/[\s ]/g, '').replace(',', '.');
  return cleaned === '' ? Number.NaN : Number(cleaned);
}
