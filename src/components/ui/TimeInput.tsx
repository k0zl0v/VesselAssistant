import type { InputHTMLAttributes } from 'react';
import { clockTime, parseTimeInput } from '../../calc/input';
import { useT } from '../../i18n';
import '../../styles/input.css';

type NativeProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'value' | 'onChange' | 'inputMode'>;

interface Props extends NativeProps {
  value: string;
  onChange: (value: string) => void;
  /** Shows the «now» button that writes the current local time; the label names the field for a screen reader. */
  withNow?: boolean;
  fieldLabel?: string;
  /** Injectable clock for tests. */
  now?: () => Date;
}

/**
 * Time of a SOF event or an operation as typed on watch (PROJ-0021/04): `0830`, `830`, `8.30`
 * and `8:30` become `08:30` when the field loses focus (`parseTimeInput`); `24:00` is kept.
 * A text field, not `type="time"`: the native control has no `24:00` and differs per WebView.
 */
export function TimeInput({ value, onChange, withNow, fieldLabel = '', now = () => new Date(), className, onBlur, ...rest }: Props) {
  const t = useT();
  const input = (
    <input
      {...rest}
      type="text"
      inputMode="numeric"
      autoComplete="off"
      spellCheck={false}
      className={`input time mono${className ? ` ${className}` : ''}`}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      onBlur={(e) => {
        const parsed = parseTimeInput(value);
        if (typeof parsed === 'string' && parsed !== 'invalid' && parsed !== value) onChange(parsed);
        onBlur?.(e);
      }}
    />
  );
  if (!withNow) return input;
  const testId = (rest as { 'data-testid'?: string })['data-testid'];
  return (
    <div className="time-input">
      {input}
      <button
        type="button"
        className="btn btn-sm btn-quiet time-input-now"
        onClick={() => onChange(clockTime(now()))}
        aria-label={t('input.time.now_aria', { field: fieldLabel })}
        data-testid={testId ? `${testId}-now` : undefined}
      >
        {t('input.time.now')}
      </button>
    </div>
  );
}
