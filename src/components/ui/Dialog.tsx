import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { useT } from '../../i18n';
import '../../styles/input.css';
import { ConfirmPanel } from './ConfirmPanel';
import { Icon } from './Icon';

interface Props {
  title: ReactNode;
  subtitle?: ReactNode;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
  testId?: string;
  /**
   * Whether closing would lose typed data. Omitted → the dialog tracks it itself: any `input` or
   * `change` event inside makes it dirty. A form that resets itself after a save passes it.
   */
  dirty?: boolean;
}

const FORM_FIELDS = 'input, select, textarea';

/**
 * Modal dialog: focus moves inside on open and returns to the opener on close, Tab stays within
 * the dialog. Esc and × close it, but a form with typed data asks first (PROJ-0021/04: on a
 * rolling ship one slip must not lose a filled form). A click on the backdrop closes only a dialog
 * without input fields; a form is never closed by a click beside it.
 */
export function Dialog({ title, subtitle, onClose, children, footer, wide, testId, dirty }: Props) {
  const t = useT();
  const titleId = useId();
  const ref = useRef<HTMLDivElement>(null);
  const [touched, setTouched] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const isDirty = dirty ?? touched;

  function requestClose(): void {
    if (isDirty) setConfirming(true);
    else onClose();
  }
  const requestCloseRef = useRef(requestClose);
  requestCloseRef.current = requestClose;
  const confirmingRef = useRef(confirming);
  confirmingRef.current = confirming;

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    const root = ref.current;
    // A child with React autoFocus has already taken focus during commit; keep it.
    if (!root?.contains(document.activeElement)) {
      const first = root?.querySelector<HTMLElement>('input, select, textarea, button:not(.dialog-close)');
      (first ?? root)?.focus();
    }

    function onKey(e: KeyboardEvent): void {
      if (e.key === 'Escape') {
        e.stopPropagation();
        // Esc on the question means «keep editing», never a second step towards losing the data.
        if (confirmingRef.current) setConfirming(false);
        else requestCloseRef.current();
        return;
      }
      if (e.key !== 'Tab' || !root) return;
      const items = Array.from(
        root.querySelectorAll<HTMLElement>('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'),
      ).filter((el) => !el.hasAttribute('disabled'));
      if (items.length === 0) return;
      const firstEl = items[0]!;
      const lastEl = items[items.length - 1]!;
      if (e.shiftKey && document.activeElement === firstEl) {
        e.preventDefault();
        lastEl.focus();
      } else if (!e.shiftKey && document.activeElement === lastEl) {
        e.preventDefault();
        firstEl.focus();
      }
    }
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      opener?.focus?.();
    };
  }, []);

  return (
    <div
      className="dialog-backdrop"
      onMouseDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (!ref.current?.querySelector(FORM_FIELDS)) onClose();
      }}
    >
      <div
        ref={ref}
        className={`dialog${wide ? ' wide' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        data-testid={testId}
        onInput={() => setTouched(true)}
        onChange={() => setTouched(true)}
      >
        <div className="dialog-header">
          <div>
            <h2 className="dialog-title" id={titleId}>
              {title}
            </h2>
            {subtitle && <div className="dialog-subtitle">{subtitle}</div>}
          </div>
          <button
            type="button"
            className="btn btn-icon btn-quiet dialog-close"
            onClick={requestClose}
            aria-label={t('ui.dialog.close')}
          >
            <Icon name="close" size={16} />
          </button>
        </div>
        {confirming && (
          <div className="dialog-discard">
            <ConfirmPanel
              confirmLabel={t('ui.dialog.discard.confirm')}
              cancelLabel={t('ui.dialog.discard.cancel')}
              onConfirm={onClose}
              onCancel={() => setConfirming(false)}
              tone="danger"
              testId="dialog-discard"
            >
              {t('ui.dialog.discard.text')}
            </ConfirmPanel>
          </div>
        )}
        {children}
        {footer && <div className="dialog-footer">{footer}</div>}
      </div>
    </div>
  );
}
