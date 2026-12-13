import { formatTons } from '../../calc/round';
import { useT, type StringKey } from '../../i18n';
import type { OperationView } from '../../services/OperationService';
import { formatDate } from '../../shell/format';

/** FR-04: every operation of the voyage — loading, discharge, shifting — in the order it happened. */
export function OperationsJournal({ operations }: { operations: readonly OperationView[] }) {
  const t = useT();
  const holds = (op: OperationView) =>
    op.source_hold_no !== null && op.target_hold_no !== null
      ? `№${op.source_hold_no} → №${op.target_hold_no}`
      : `№${op.source_hold_no ?? op.target_hold_no ?? '—'}`;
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
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
