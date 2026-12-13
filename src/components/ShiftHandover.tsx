import { useT, type StringKey } from '../i18n';
import type { HandoverSummary } from '../services/ShiftHandoverService';
import { Icon } from './ui/Icon';

/** SQLite UTC `2026-12-13 04:00:12` → local `13.12 07:00` on the ship PC's clock. */
export function formatSessionStamp(utc: string): string {
  const d = new Date(`${utc.replace(' ', 'T')}Z`);
  if (Number.isNaN(d.getTime())) return utc;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getDate())}.${pad(d.getMonth() + 1)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

interface Props {
  summary: HandoverSummary;
  onDismiss: () => void;
}

/**
 * «Сводка вахты» after sign-in (PROJ-0021/04, Research/06 I-10): what the other operators
 * changed since this one last worked, by operator and table. Not modal — the work starts at once.
 */
export function ShiftHandover({ summary, onDismiss }: Props) {
  const t = useT();
  const byUser = new Map<string, HandoverSummary['groups']>();
  for (const g of summary.groups) byUser.set(g.user_id, [...(byUser.get(g.user_id) ?? []), g]);
  const title = t('session.handover.title', { time: summary.since ? formatSessionStamp(summary.since) : '—' });
  return (
    <aside className="shift-handover" role="status" aria-label={title} data-testid="shift-handover">
      <div className="shift-handover-head">
        <Icon name="clock" size={14} />
        <span className="shift-handover-title">{title}</span>
        <button
          type="button"
          className="btn btn-icon btn-quiet"
          onClick={onDismiss}
          aria-label={t('session.handover.dismiss')}
          data-testid="shift-handover-dismiss"
        >
          <Icon name="close" size={14} />
        </button>
      </div>
      {[...byUser].map(([user, groups]) => (
        <div key={user} className="shift-handover-user">
          <div className="shift-handover-name">
            {t('session.handover.by', { name: user, count: groups.reduce((s, g) => s + g.count, 0) })}
          </div>
          <ul>
            {groups.map((g) => (
              <li key={`${g.entity_type}-${g.action}`}>
                {t('session.handover.row', {
                  entity: t(`audit.entity.${g.entity_type}` as StringKey),
                  action: t(`session.handover.action.${g.action}`),
                  count: g.count,
                })}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </aside>
  );
}
