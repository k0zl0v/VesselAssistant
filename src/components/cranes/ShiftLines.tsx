import { useState } from 'react';
import { formatTons } from '../../calc/round';
import { getDb } from '../../db';
import { useT } from '../../i18n';
import { CraneShiftService, type CraneShiftRecord } from '../../services/CraneShiftService';
import type { Crane } from '../../services/ReferenceService';
import { formatDate } from '../../shell/format';
import { StornoDialog } from '../corrections/StornoDialog';
import { formatK, MODE_META } from './modes';

interface Props {
  records: CraneShiftRecord[];
  cranes: Crane[];
  /** The voyage is open and the role writes, or a supervisor/admin on a closed voyage (`canCorrect`). */
  canCorrect: boolean;
  /** Re-reads the crane sheet after a storno. */
  onChanged: () => Promise<void>;
}

/** The shift lines one by one, each with its storno with a reason (ADR-0007, UX H-6). */
export function ShiftLines({ records, cranes, canCorrect, onChanged }: Props) {
  const t = useT();
  const [reversing, setReversing] = useState<CraneShiftRecord | null>(null);
  const craneName = (id: string) => cranes.find((c) => c.id === id)?.name ?? '—';
  if (records.length === 0) return null;

  return (
    <section className="table-card cranes-lines" data-testid="cranes-lines" aria-labelledby="cranes-lines-title">
      <h2 className="card-title" id="cranes-lines-title">
        {t('cranes.lines.title')}
      </h2>
      <table className="data-table">
        <thead>
          <tr>
            <th>{t('cranes.lines.col.date')}</th>
            <th>{t('cranes.lines.col.mode')}</th>
            <th>{t('cranes.lines.col.crane')}</th>
            <th className="num">{t('cranes.lines.col.scale')}</th>
            <th className="num">k</th>
            <th className="num">{t('cranes.lines.col.corrected')}</th>
            {canCorrect && <th className="col-action" />}
          </tr>
        </thead>
        <tbody>
          {records.map((r) => (
            <tr key={r.id} data-testid={`cranes-line-row-${r.id}`}>
              <td className="mono">{formatDate(r.shift_date)}</td>
              <td>{t(MODE_META[r.mode].label)}</td>
              <td>{craneName(r.crane_id)}</td>
              <td className="num">{formatTons(r.scale_tons)}</td>
              <td className="num mono">{formatK(r.coefficient)}</td>
              <td className="num">{formatTons(r.corrected_tons)}</td>
              {canCorrect && (
                <td>
                  <button
                    type="button"
                    className="btn btn-sm btn-quiet"
                    aria-label={t('corr.shift_line.storno_aria', { crane: craneName(r.crane_id), tons: formatTons(r.scale_tons) })}
                    onClick={() => setReversing(r)}
                    data-testid={`cranes-line-storno-${r.id}`}
                  >
                    {t('corr.op.storno')}
                  </button>
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
      {reversing && (
        <StornoDialog
          title={t('corr.shift_line_storno.title', { crane: craneName(reversing.crane_id), date: formatDate(reversing.shift_date) })}
          onConfirm={async (reason) => {
            await new CraneShiftService(await getDb()).reverseShiftRecord(reversing.id, { reason });
            await onChanged();
          }}
          onClose={() => setReversing(null)}
          testId="shift-line-storno-dialog"
        >
          {t('corr.shift_line_storno.text', {
            tons: formatTons(reversing.scale_tons),
            corrected: formatTons(reversing.corrected_tons),
            date: formatDate(reversing.shift_date),
          })}
        </StornoDialog>
      )}
    </section>
  );
}
