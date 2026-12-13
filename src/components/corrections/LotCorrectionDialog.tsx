import { useId, useState } from 'react';
import { formatPercent } from '../../calc/round';
import { useT } from '../../i18n';
import { describeError } from '../../i18n/errors';
import type { CorrectionOptions, LotCorrection } from '../../services/CargoLotService';
import type { LayerView } from '../../services/DischargeHistory';
import { isAppError } from '../../services/errors';
import { PROTEIN_ALLOWED } from '../../services/types';
import { Dialog } from '../ui/Dialog';
import { NumericInput } from '../ui/NumericInput';
import { parseDecimal, ReasonField } from './ReasonField';

interface Props {
  lot: LayerView;
  onSubmit: (patch: LotCorrection, opts: CorrectionOptions) => Promise<void>;
  onClose: () => void;
}

const asText = (x: number): string => String(x);

/** «Исправить партию»: tonnage, SF, protein, source and B/L of a lot nothing was discharged from. */
export function LotCorrectionDialog({ lot, onSubmit, onClose }: Props) {
  const t = useT();
  const id = useId();
  const [source, setSource] = useState(lot.source_vessel);
  const [loaded, setLoaded] = useState(asText(lot.loaded_tons));
  const [planned, setPlanned] = useState(asText(lot.planned_tons));
  const [sf, setSf] = useState(asText(lot.sf));
  const [protein, setProtein] = useState<number | null>(lot.protein_percent);
  const [bl, setBl] = useState(lot.bl_no ?? '');
  const [reason, setReason] = useState('');
  const [overload, setOverload] = useState(false);
  const [acknowledged, setAcknowledged] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(): Promise<void> {
    const loadedTons = parseDecimal(loaded);
    const plannedTons = parseDecimal(planned);
    const sfValue = parseDecimal(sf);
    if (!(loadedTons > 0) || !(plannedTons >= 0) || !(sfValue > 0)) {
      setError(t('corr.lot.error.number'));
      return;
    }
    if (!reason.trim()) {
      setError(t('error.correction.reason_required'));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onSubmit(
        {
          source_vessel: source.trim() || lot.source_vessel,
          loaded_tons: loadedTons,
          planned_tons: plannedTons,
          sf: sfValue,
          protein_percent: protein,
          bl_no: bl.trim() || null,
        },
        { reason: reason.trim(), acknowledge_overload: overload && acknowledged },
      );
      onClose();
    } catch (e) {
      if (isAppError(e) && e.code === 'lot.overload') setOverload(true);
      setError(describeError(e));
      setBusy(false);
    }
  }

  const field = (key: string, label: string, value: string, set: (v: string) => void, mono = true) => (
    <div className="field">
      <label className="field-label" htmlFor={`${id}-${key}`}>
        {label}
      </label>
      {mono ? (
        <NumericInput id={`${id}-${key}`} decimals={3} value={value} onChange={set} data-testid={`lot-correct-${key}`} />
      ) : (
        <input
          id={`${id}-${key}`}
          className="input"
          type="text"
          value={value}
          onChange={(e) => set(e.target.value)}
          data-testid={`lot-correct-${key}`}
        />
      )}
    </div>
  );

  return (
    <Dialog
      title={t('corr.lot.title', { no: lot.hold_no, n: lot.load_sequence })}
      subtitle={t('corr.lot.subtitle')}
      onClose={onClose}
      testId="lot-correct-dialog"
    >
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <div className="dialog-body">
          <div className="form-grid">
            {field('source', t('corr.lot.source'), source, setSource, false)}
            {field('bl', t('corr.lot.bl'), bl, setBl, false)}
            {field('loaded', t('corr.lot.loaded'), loaded, setLoaded)}
            {field('planned', t('corr.lot.planned'), planned, setPlanned)}
            {field('sf', t('corr.lot.sf'), sf, setSf)}
            <div className="field">
              <span className="field-label" id={`${id}-protein`}>
                {t('corr.lot.protein')}
              </span>
              <div className="refs-chips" role="group" aria-labelledby={`${id}-protein`}>
                {[null, ...PROTEIN_ALLOWED].map((p) => (
                  <button
                    key={p ?? 'none'}
                    type="button"
                    className="quick-chip mono"
                    aria-pressed={protein === p}
                    onClick={() => setProtein(p)}
                  >
                    {p === null ? t('corr.lot.protein_none') : formatPercent(p)}
                  </button>
                ))}
              </div>
            </div>
            <ReasonField value={reason} onChange={setReason} testId="lot-correct-reason" />
          </div>
          {overload && (
            <label className="correction-ack">
              <input
                type="checkbox"
                checked={acknowledged}
                onChange={(e) => setAcknowledged(e.target.checked)}
                data-testid="lot-correct-ack"
              />
              {t('corr.lot.ack_overload')}
            </label>
          )}
          {error && (
            <p className="field-error" role="alert" data-testid="lot-correct-error">
              {error}
            </p>
          )}
        </div>
        <div className="dialog-footer">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            {t('corr.cancel')}
          </button>
          <button
            type="submit"
            className={`btn ${overload ? 'btn-danger' : 'btn-primary'}`}
            disabled={busy || (overload && !acknowledged)}
            data-testid="lot-correct-submit"
          >
            {t('corr.save')}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
