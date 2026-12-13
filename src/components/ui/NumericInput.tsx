import type { InputHTMLAttributes } from 'react';
import { formatDecimalInput } from '../../calc/input';

type NativeProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'value' | 'onChange' | 'inputMode' | 'step' | 'min' | 'max'>;

interface Props extends NativeProps {
  value: string;
  onChange: (value: string) => void;
  /** Rewrites a readable number to this many decimals when the field loses focus (`1200,5` → `1200.500`). */
  decimals?: number;
  /** Whole numbers (a hold number, a count): the numeric keypad, no decimal separator. */
  integer?: boolean;
}

/**
 * The one field for tonnage, weights, volumes, SF and coefficients (PROJ-0021/04). A text field,
 * not `type="number"`: a decimal comma and a pasted `4 082.000` read as numbers
 * (`parseDecimal`), and the mouse wheel or a touchpad over the focused field never changes the
 * value — `type="number"` does both wrong in WebView2.
 */
export function NumericInput({ value, onChange, decimals, integer, className, onBlur, ...rest }: Props) {
  return (
    <input
      {...rest}
      type="text"
      inputMode={integer ? 'numeric' : 'decimal'}
      autoComplete="off"
      spellCheck={false}
      className={`input num${className ? ` ${className}` : ''}`}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      onBlur={(e) => {
        if (decimals !== undefined) {
          const formatted = formatDecimalInput(value, decimals);
          if (formatted !== value) onChange(formatted);
        }
        onBlur?.(e);
      }}
    />
  );
}
