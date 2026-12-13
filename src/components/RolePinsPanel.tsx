import { useCallback, useEffect, useState } from 'react';
import { getDb } from '../db';
import { useT } from '../i18n';
import { describeError } from '../i18n/errors';
import type { Db } from '../services/db';
import { RolePinService, type PinEntry } from '../services/RolePinService';
import { SessionService, type OperatorRole } from '../services/SessionService';
import { Icon } from './ui/Icon';
import '../styles/tools.css';

const PIN_ROLES: readonly OperatorRole[] = ['supervisor', 'admin'];

interface Props {
  openDb?: () => Promise<Db>;
}

/**
 * The administrator sets, resets and removes the PINs of supervisors and administrators (ADR-0012).
 * Rendered for a PIN-verified administrator only; the service refuses everybody else anyway.
 */
export function RolePinsPanel({ openDb = getDb }: Props) {
  const t = useT();
  const [entries, setEntries] = useState<PinEntry[] | null>(null);
  const [name, setName] = useState('');
  const [role, setRole] = useState<OperatorRole>('supervisor');
  const [pin, setPin] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const load = useCallback(async () => {
    const db = await openDb();
    const session = await new SessionService(db).current();
    if (session?.operator_role !== 'admin') return null;
    return new RolePinService(db).list();
  }, [openDb]);

  useEffect(() => {
    let cancelled = false;
    load().then(
      (list) => {
        if (!cancelled) setEntries(list);
      },
      () => {
        // Not a verified administrator: the panel stays hidden.
        if (!cancelled) setEntries(null);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [load]);

  if (entries === null) return null;

  const roleText = (r: OperatorRole) => t(`session.role.${r}`);

  const run = async (action: (pins: RolePinService) => Promise<void>, message: string) => {
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      const pins = new RolePinService(await openDb());
      await action(pins);
      setEntries(await pins.list());
      setDone(message);
      return true;
    } catch (e) {
      setError(describeError(e));
      return false;
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card tools-card" data-testid="role-pins-panel" aria-labelledby="role-pins-title">
      <header className="card-header">
        <h2 className="card-title" id="role-pins-title">
          {t('pins.title')}
        </h2>
        <span className="card-subtitle">{t('pins.subtitle')}</span>
      </header>
      <div className="card-body tools-card-body">
        <p className="tools-text">{t('pins.text')}</p>

        {entries.length === 0 ? (
          <p className="tools-hint">{t('pins.empty')}</p>
        ) : (
          <table className="data-table" data-testid="role-pins-table">
            <thead>
              <tr>
                <th>{t('pins.col.name')}</th>
                <th>{t('pins.col.role')}</th>
                <th>{t('pins.col.updated')}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {entries.map((e) => (
                <tr key={`${e.role}|${e.person_name}`} data-testid={`role-pin-${e.role}-${e.person_name}`}>
                  <td>{e.person_name}</td>
                  <td>{roleText(e.role)}</td>
                  <td className="mono">{e.updated_at}</td>
                  <td>
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={busy}
                      onClick={() =>
                        void run(
                          (p) => p.remove(e.person_name, e.role),
                          t('pins.removed', { name: e.person_name, role: roleText(e.role) }),
                        )
                      }
                    >
                      {t('pins.remove')}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        <form
          className="tools-card-body"
          aria-label={t('pins.form.title')}
          onSubmit={async (e) => {
            e.preventDefault();
            if (pin !== confirm) {
              setDone(null);
              setError(t('session.pin_mismatch'));
              setPin('');
              setConfirm('');
              return;
            }
            const person = name.trim();
            const saved = await run(
              (p) => p.set(person, role, pin),
              t('pins.saved', { name: person, role: roleText(role) }),
            );
            setPin('');
            setConfirm('');
            if (saved) setName('');
          }}
        >
          <strong>{t('pins.form.title')}</strong>
          <label className="field">
            <span className="field-label">{t('pins.form.name')}</span>
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} disabled={busy} />
          </label>
          <label className="field">
            <span className="field-label">{t('pins.form.role')}</span>
            <select
              className="input"
              value={role}
              onChange={(e) => setRole(e.target.value as OperatorRole)}
              disabled={busy}
            >
              {PIN_ROLES.map((r) => (
                <option key={r} value={r}>
                  {roleText(r)}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="field-label">{t('pins.form.pin')}</span>
            <input
              className="input"
              type="password"
              inputMode="numeric"
              autoComplete="off"
              maxLength={8}
              value={pin}
              onChange={(e) => setPin(e.target.value)}
              disabled={busy}
            />
          </label>
          <label className="field">
            <span className="field-label">{t('pins.form.confirm')}</span>
            <input
              className="input"
              type="password"
              inputMode="numeric"
              autoComplete="off"
              maxLength={8}
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              disabled={busy}
            />
          </label>
          <div className="tools-actions">
            <button type="submit" className="btn btn-primary" disabled={busy} data-testid="role-pins-save">
              {t('pins.form.submit')}
            </button>
          </div>
        </form>

        {done && (
          <div className="banner banner-positive tools-banner" role="status" data-testid="role-pins-done">
            <Icon name="check" size={14} />
            <span>{done}</span>
          </div>
        )}
        {error && (
          <p className="field-error" role="alert">
            {error}
          </p>
        )}
      </div>
    </section>
  );
}
