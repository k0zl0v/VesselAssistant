import { useMemo } from 'react';
import { deriveTimeSheetMilestones, type SofLikeEvent, type SofMoment, type TimeSheetMilestone } from '../calc/laytime';
import { useT, type StringKey } from '../i18n';
import { formatDate } from '../shell/format';

/** Milestones of the voyage in the order they happen, named as in the Time Sheet header. */
const DATES: readonly { key: TimeSheetMilestone; label: StringKey }[] = [
  { key: 'arrived', label: 'sof.sheet.field.16' },
  { key: 'nor_tendered', label: 'sof.sheet.field.15' },
  { key: 'nor_accepted', label: 'sof.sheet.field.18' },
  { key: 'berthed', label: 'sof.sheet.field.5' },
  { key: 'loading_commenced', label: 'sof.sheet.field.6' },
  { key: 'loading_completed', label: 'sof.sheet.field.7' },
  { key: 'discharging_commenced', label: 'sof.sheet.field.9' },
  { key: 'discharging_completed', label: 'sof.sheet.field.10' },
  { key: 'sailed', label: 'sof.sheet.field.12' },
];

const momentText = (m: SofMoment): string => `${formatDate(m.date)} ${m.time ?? ''}`.trim();

/** Dates of the voyage (FR-01), read from the SOF journal by the rules of the Time Sheet; never typed twice. */
export function VoyageDates({ events }: { events: readonly SofLikeEvent[] }) {
  const t = useT();
  const moments = useMemo(() => deriveTimeSheetMilestones(events), [events]);
  return (
    <section className="card voyage-dates" aria-labelledby="voyage-dates-title" data-testid="voyage-dates">
      <div className="voyage-dates-head">
        <h2 id="voyage-dates-title" className="ship-profile-title">
          {t('voyage.dates.title')}
        </h2>
        <span className="ship-profile-subtitle">{t('voyage.dates.subtitle')}</span>
      </div>
      <dl className="voyage-dates-list">
        {DATES.map(({ key, label }) => {
          const m = moments[key];
          return (
            <div key={key} data-testid={`voyage-date-${key}`}>
              <dt>{t(label)}</dt>
              <dd className={m ? 'mono' : 'empty'}>{m ? momentText(m) : t('sof.sheet.empty')}</dd>
            </div>
          );
        })}
      </dl>
    </section>
  );
}
