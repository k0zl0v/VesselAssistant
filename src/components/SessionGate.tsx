import { useEffect, useState, type ReactNode } from 'react';
import { getDb } from '../db';
import { useT } from '../i18n';
import { Icon } from './ui/Icon';
import { describeError } from '../i18n/errors';
import { reportError } from '../errorReporting';
import type { Db } from '../services/db';
import { SessionService, type OperatorRole, type OperatorSession } from '../services/SessionService';
import { ShiftHandoverService, type HandoverSummary } from '../services/ShiftHandoverService';
import { formatSessionStamp, ShiftHandover } from './ShiftHandover';
import '../styles/input.css';

const ROLES: readonly OperatorRole[] = ['operator', 'supervisor', 'admin', 'viewer'];

interface Props {
  children: ReactNode;
  /** Called once, after `start()` has written the `app_session` row. */
  onStarted?: (session: OperatorSession) => void;
  openDb?: () => Promise<Db>;
}

/**
 * FR-10: the operator names themselves and their role at every launch; `children` render only after
 * that. The name is never pre-filled (H-31: the relief pressed «Start» and signed as the previous
 * officer): the last sign-in is shown and the recent names are one click away. After sign-in the
 * handover summary lists what the other operators changed since this one last worked.
 */
export function SessionGate({ children, onStarted, openDb = getDb }: Props) {
  const t = useT();
  const [session, setSession] = useState<OperatorSession | null>(null);
  const [ready, setReady] = useState(false);
  const [name, setName] = useState('');
  const [role, setRole] = useState<OperatorRole>('operator');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [last, setLast] = useState<OperatorSession | null>(null);
  const [recent, setRecent] = useState<string[]>([]);
  const [handover, setHandover] = useState<HandoverSummary | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const handoverService = new ShiftHandoverService(await openDb());
        const previous = await handoverService.lastSession();
        const names = await handoverService.recentOperators(previous);
        if (cancelled) return;
        setLast(previous);
        setRecent(names);
      } catch (e) {
        if (!cancelled) setError(describeError(e));
      } finally {
        if (!cancelled) setReady(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [openDb]);

  if (session) {
    return (
      <>
        {children}
        {handover && handover.total > 0 && <ShiftHandover summary={handover} onDismiss={() => setHandover(null)} />}
      </>
    );
  }
  if (!ready) return <p className="session-gate-loading">{t('app.loading')}</p>;

  return (
    <main className="session-gate">
      <div className="session-gate-brand">
        <span className="rail-logo">
          <Icon name="ship" />
        </span>
        <span>{t('shell.brand')}</span>
      </div>
      <h2>{t('session.title')}</h2>
      {last && (
        <p className="session-gate-last" data-testid="session-last-login">
          {t('session.last_login', {
            name: last.operator_name,
            role: t(`session.role.${last.operator_role}`),
            time: formatSessionStamp(last.started_at),
          })}
        </p>
      )}
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          const operator_name = name.trim();
          if (!operator_name) {
            setError(t('session.name_required'));
            return;
          }
          setBusy(true);
          setError(null);
          try {
            const db = await openDb();
            const started = await new SessionService(db).start({ operator_name, operator_role: role });
            try {
              setHandover(await new ShiftHandoverService(db).summaryFor(operator_name, last));
            } catch (handoverError) {
              // The summary is a convenience; a failed read must not keep the operator out.
              void reportError('shift-handover', handoverError);
            }
            setSession(started);
            onStarted?.(started);
          } catch (err) {
            setError(describeError(err));
          } finally {
            setBusy(false);
          }
        }}
      >
        <label className="field">
          <span className="field-label">{t('session.name')}</span>
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} autoFocus disabled={busy} />
        </label>
        {recent.length > 0 && (
          <div className="field">
            <span className="field-label" id="session-recent-label">
              {t('session.recent')}
            </span>
            <div className="session-gate-recent" role="group" aria-labelledby="session-recent-label">
              {recent.map((n) => (
                <button
                  key={n}
                  type="button"
                  className="quick-chip"
                  aria-pressed={name.trim() === n}
                  onClick={() => setName(n)}
                  disabled={busy}
                  data-testid={`session-recent-${n}`}
                >
                  {n}
                </button>
              ))}
            </div>
          </div>
        )}
        <label className="field">
          <span className="field-label">{t('session.role')}</span>
          <select
            className="input"
            value={role}
            onChange={(e) => setRole(e.target.value as OperatorRole)}
            disabled={busy}
          >
            {ROLES.map((r) => (
              <option key={r} value={r}>
                {t(`session.role.${r}`)}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" className="btn btn-primary btn-lg" disabled={busy}>
          {t('session.start')}
        </button>
      </form>
      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
    </main>
  );
}
