import { formatTons } from '../../calc/round';
import { useT, type StringKey } from '../../i18n';
import type { OperationView } from '../../services/OperationService';
import { formatDate } from '../../shell/format';

/**
 * Shiftings that can be reversed now (ADR-0007, PROJ-0021/13): no later discharge or shifting moved
 * cargo of either of their holds. The journal is in the order the operations happened.
 */
export function reversibleShiftings(operations: readonly OperationView[]): Set<string> {
  const touched = new Set<number>();
  const out = new Set<string>();
  for (let i = operations.length - 1; i >= 0; i--) {
    const op = operations[i]!;
    if (op.type === 'loading') continue;
    const holds = [op.source_hold_no, op.target_hold_no].filter((n): n is number => n !== null);
    if (op.type === 'shifting' && holds.every((n) => !touched.has(n))) out.add(op.id);
    for (const n of holds) touched.add(n);
  }
  return out;
}

/** FR-04: every operation of the voyage — loading, discharge, shifting — in the order it happened. */
export function OperationsJournal({
  operations,
  onReverse,
}: {
  operations: readonly OperationView[];
  /** Storno of a shifting; absent when the session may not correct the voyage. */
  onReverse?: (op: OperationView) => void;
}) {
  const t = useT();
  const holds = (op: OperationView) =>
    op.source_hold_no !== null && op.target_hold_no !== null
      ? `№${op.source_hold_no} → №${op.target_hold_no}`
      : `№${op.source_hold_no ?? op.target_hold_no ?? '—'}`;
  const reversible = onReverse ? reversibleShiftings(operations) : new Set<string>();
  return (
    <section className="table-card layers-ops" data-testid="operations-journal" aria-labelledby="ops-journal-title">
      <h2 className="card-title" id="ops-journal-title">
        {t('opsj.title')}
      </h2>
      {operations.length === 0 ? (
        <p className="muted">{t('opsj.empty')}</p>
      ) : (
        <table className="data-table">
          <thead>
            <tr>
              <th>{t('opsj.col.date')}</th>
              <th>{t('opsj.col.type')}</th>
              <th>{t('opsj.col.holds')}</th>
              <th className="num">{t('opsj.col.tons')}</th>
              <th>{t('opsj.col.sources')}</th>
              {onReverse && <th />}
            </tr>
          </thead>
          <tbody>
            {operations.map((op) => (
              <tr key={op.id} data-testid={`operation-${op.type}`}>
                <td className="mono">
                  {formatDate(op.event_date)}
                  {op.time_from ? ` ${op.time_from}${op.time_to ? `–${op.time_to}` : ''}` : ''}
                </td>
                <td>{t(`opsj.type.${op.type}` as StringKey)}</td>
                <td className="mono">{holds(op)}</td>
                <td className="num">{formatTons(op.tons)}</td>
                <td className="muted">{op.source_vessels.join(', ') || '—'}</td>
                {onReverse && (
                  <td className="refs-row-actions">
                    {reversible.has(op.id) && (
                      <button
                        type="button"
                        className="btn btn-sm btn-quiet"
                        onClick={() => onReverse(op)}
                        aria-label={t('opsj.storno_aria', { from: op.source_hold_no ?? '—', to: op.target_hold_no ?? '—' })}
                        data-testid={`operation-storno-${op.id}`}
                      >
                        {t('opsj.storno')}
                      </button>
                    )}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
