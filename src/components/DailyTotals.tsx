import type { DailyTotal } from '../calc/dailyTotals';
import { formatTons, roundTo3 } from '../calc/round';
import { useT } from '../i18n';
import { formatDate } from '../shell/format';

const tonsOrDash = (tons: number): string => (tons === 0 ? '—' : formatTons(tons));
const signed = (tons: number): string => `${roundTo3(tons) > 0 ? '+' : ''}${formatTons(tons)}`;

/** Loaded, discharged and the change aboard for every day with operations (FR-05). */
export function DailyTotals({ days }: { days: readonly DailyTotal[] }) {
  const t = useT();
  if (days.length === 0) return null;
  return (
    <section className="daily-totals" aria-labelledby="daily-totals-title" data-testid="daily-totals">
      <h2 id="daily-totals-title" className="ship-profile-title">
        {t('daily.title')}
      </h2>
      <div className="table-card">
        <table className="data-table">
          <thead>
            <tr>
              <th>{t('daily.col.date')}</th>
              <th className="num">{t('daily.col.loaded')}</th>
              <th className="num">{t('daily.col.discharged')}</th>
              <th className="num">{t('daily.col.net')}</th>
            </tr>
          </thead>
          <tbody>
            {days.map((d) => (
              <tr key={d.date} data-testid={`daily-${d.date}`}>
                <td className="mono">{formatDate(d.date)}</td>
                <td className="num">{tonsOrDash(d.loaded_tons)}</td>
                <td className="num">{tonsOrDash(d.discharged_tons)}</td>
                <td className="num">{signed(d.net_tons)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
