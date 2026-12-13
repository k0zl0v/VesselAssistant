import { useId, useMemo, useState } from 'react';
import { dischargeFromHold } from '../../calc/discharge';
import { InsufficientCargoError } from '../../calc/errors';
import { formatTons } from '../../calc/round';
import { useT } from '../../i18n';
import { describeError } from '../../i18n/errors';
import type { VoyageHoldCalc } from '../../services/CalculationService';
import type { LayerView } from '../../services/DischargeHistory';
import { isAppError } from '../../services/errors';
import type { ShiftInput } from '../../services/OperationService';
import { parseDecimal } from '../corrections/ReasonField';
import { Dialog } from '../ui/Dialog';

interface Props {
  voyage_id: string;
  holds: readonly VoyageHoldCalc[];
  /** Layers of the voyage, top of each stack first — the LIFO preview. */
  layers: readonly LayerView[];
  /** Deactivated holds (FR-02): cargo can still leave them, none goes into them. */
  inactiveHoldIds?: ReadonlySet<string>;
  initialSourceId?: string;
  defaultDate: string;
  onShift: (input: ShiftInput) => Promise<void>;
  onClose: () => void;
}

/** FR-04: shifting between two holds — LIFO off the source, on top of the target; a dialog with a preview. */
export function ShiftDialog({ voyage_id, holds, layers, inactiveHoldIds, initialSourceId, defaultDate, onShift, onClose }: Props) {
  const t = useT();
  const id = useId();
  const withCargo = holds.filter((h) => h.remain_tons > 0);
  const targets = holds.filter((h) => !inactiveHoldIds?.has(h.hold_id));
  const [sourceId, setSourceId] = useState(initialSourceId ?? withCargo[0]?.hold_id ?? '');
  const [targetId, setTargetId] = useState(targets.find((h) => h.hold_id !== (initialSourceId ?? withCargo[0]?.hold_id))?.hold_id ?? '');
  const [tons, setTons] = useState('');
  const [date, setDate] = useState(defaultDate);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [note, setNote] = useState('');
  const [overloadHold, setOverloadHold] = useState<number | null>(null);
  const [ack, setAck] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const amount = parseDecimal(tons);
  const source = holds.find((h) => h.hold_id === sourceId);
  const preview = useMemo(() => {
    if (!source || !(amount > 0)) return null;
    const stack = layers.filter((l) => l.hold_id === source.hold_id).map((l) => ({ ...l }));
    try {
      return dischargeFromHold('preview', source.hold_id, amount, stack);
    } catch (e) {
      if (e instanceof InsufficientCargoError) return null;
      throw e;
    }
  }, [source, amount, layers]);

  async function submit(): Promise<void> {
    if (!(amount > 0)) {
      setError(t('shift.error.tons'));
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      setError(t('shift.error.date'));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onShift({
        voyage_id,
        source_hold_id: sourceId,
        target_hold_id: targetId,
        tons: amount,
        event_date: date,
        time_from: from.trim() || null,
        time_to: to.trim() || null,
        description: note.trim() || null,
        acknowledge_overload: ack,
      });
      onClose();
    } catch (e) {
      if (isAppError(e) && e.code === 'shift.overload') setOverloadHold(Number(e.params.hold_no));
      setError(describeError(e));
    } finally {
      setBusy(false);
    }
  }

  const option = (h: VoyageHoldCalc) => (
    <option key={h.hold_id} value={h.hold_id}>
      {t('shift.hold_option', { no: h.hold_no, tons: formatTons(h.remain_tons) })}
    </option>
  );

  return (
    <Dialog title={t('shift.title')} subtitle={t('shift.subtitle')} onClose={onClose} testId="shift-dialog">
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <div className="dialog-body">
          <div className="form-grid">
            <div className="field">
              <label className="field-label" htmlFor={`${id}-from-hold`}>{t('shift.from')}</label>
              <select id={`${id}-from-hold`} className="input" value={sourceId} onChange={(e) => setSourceId(e.target.value)} data-testid="shift-source">
                {withCargo.map(option)}
              </select>
            </div>
            <div className="field">
              <label className="field-label" htmlFor={`${id}-to-hold`}>{t('shift.to')}</label>
              <select id={`${id}-to-hold`} className="input" value={targetId} onChange={(e) => setTargetId(e.target.value)} data-testid="shift-target">
                {targets.filter((h) => h.hold_id !== sourceId).map(option)}
              </select>
            </div>
            <div className="field">
              <label className="field-label" htmlFor={`${id}-tons`}>{t('shift.tons')}</label>
              <input id={`${id}-tons`} className="input num" inputMode="decimal" value={tons} onChange={(e) => setTons(e.target.value)} data-testid="shift-tons" />
            </div>
            <div className="field">
              <label className="field-label" htmlFor={`${id}-date`}>{t('shift.date')}</label>
              <input id={`${id}-date`} type="date" className="input mono" value={date} onChange={(e) => setDate(e.target.value)} data-testid="shift-date" />
            </div>
            <div className="field">
              <label className="field-label" htmlFor={`${id}-tf`}>{t('shift.time_from')}</label>
              <input id={`${id}-tf`} className="input time" inputMode="numeric" value={from} onChange={(e) => setFrom(e.target.value)} data-testid="shift-time-from" />
            </div>
            <div className="field">
              <label className="field-label" htmlFor={`${id}-tt`}>{t('shift.time_to')}</label>
              <input id={`${id}-tt`} className="input time" inputMode="numeric" value={to} onChange={(e) => setTo(e.target.value)} data-testid="shift-time-to" />
            </div>
            <div className="field span-2">
              <label className="field-label" htmlFor={`${id}-note`}>{t('shift.note')}</label>
              <input id={`${id}-note`} className="input" value={note} onChange={(e) => setNote(e.target.value)} data-testid="shift-note" />
            </div>
          </div>
          {preview && source && (
            <p className="field-hint" data-testid="shift-preview">
              {t('shift.preview', {
                from: source.hold_no,
                parts: preview.map((a) => `${a.source_vessel} ${formatTons(a.discharged_tons)}`).join(', '),
              })}
            </p>
          )}
          {overloadHold !== null && (
            <label className="field-hint" data-testid="shift-ack">
              <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} data-testid="shift-ack-input" />{' '}
              {t('shift.ack_overload', { no: overloadHold })}
            </label>
          )}
          {error && (
            <p className="field-error" role="alert" data-testid="shift-error">
              {error}
            </p>
          )}
        </div>
        <div className="dialog-footer">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            {t('shift.cancel')}
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy || !sourceId || !targetId} data-testid="shift-submit">
            {t('shift.submit')}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
