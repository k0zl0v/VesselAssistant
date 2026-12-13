import { useEffect, useState } from 'react';
import { useT } from '../i18n';
import { reportError } from '../errorReporting';
import {
  checkForUpdate,
  installUpdate,
  progressPercent,
  type CheckOutcome,
  type DownloadProgress,
  type PendingUpdate,
  type UpdaterHost,
  type UpdateProblem,
} from '../services/UpdateService';
import { startupUpdateCheck, tauriUpdater } from '../updater';
import { ErrorState } from './ui/states';

type PanelState =
  | { kind: 'idle' }
  | { kind: 'checking' }
  | { kind: 'up_to_date' }
  | { kind: 'available'; update: PendingUpdate }
  | { kind: 'installing'; update: PendingUpdate; progress: DownloadProgress; done: boolean }
  | { kind: UpdateProblem; details: string };

const CALM: Record<Exclude<UpdateProblem, 'failed'>, 'updates.offline' | 'updates.unavailable'> = {
  offline: 'updates.offline',
  unavailable: 'updates.unavailable',
};

interface Props {
  host?: UpdaterHost;
  /** Outcome of the start-up check of this launch: an update it found shows without a new request. */
  startup?: () => Promise<CheckOutcome>;
}

/** «Обновления» on the About screen (S-25, ADR-0016). */
/** Stable default: a new arrow per render would re-run the start-up effect on every render. */
const STARTUP = (): Promise<CheckOutcome> => startupUpdateCheck();

export function UpdatePanel({ host = tauriUpdater, startup = STARTUP }: Props) {
  const t = useT();
  const [state, setState] = useState<PanelState>({ kind: 'idle' });

  useEffect(() => {
    let cancelled = false;
    void startup().then((o) => {
      if (!cancelled && o.kind === 'available') setState((s) => (s.kind === 'idle' ? o : s));
    });
    return () => {
      cancelled = true;
    };
  }, [startup]);

  async function check(): Promise<void> {
    setState({ kind: 'checking' });
    const outcome = await checkForUpdate(host);
    if (outcome.kind === 'failed') void reportError('update-check', outcome.details);
    setState(outcome);
  }

  async function install(update: PendingUpdate): Promise<void> {
    setState({ kind: 'installing', update, progress: { downloaded: 0, total: null }, done: false });
    const outcome = await installUpdate(host, update, (progress) =>
      setState({ kind: 'installing', update, progress, done: false }),
    );
    if (outcome.kind === 'installed') {
      setState((s) => (s.kind === 'installing' ? { ...s, done: true } : s));
      return;
    }
    if (outcome.kind === 'failed') void reportError('update-install', outcome.details);
    setState(outcome);
  }

  const busy = state.kind === 'checking' || state.kind === 'installing';
  const shown = state.kind === 'available' || state.kind === 'installing' ? state.update : null;

  return (
    <section className="card tools-card" aria-labelledby="about-updates-title" data-testid="update-panel">
      <header className="card-header">
        <h2 className="card-title" id="about-updates-title">
          {t('updates.title')}
        </h2>
      </header>
      <div className="card-body tools-card-body">
        <p className="tools-text">{t('updates.text')}</p>
        <div className="tools-actions">
          <button type="button" className="btn" disabled={busy} onClick={() => void check()} data-testid="update-check">
            {state.kind === 'checking' ? t('updates.checking') : t('updates.check')}
          </button>
        </div>
        {state.kind === 'up_to_date' && (
          <p className="tools-text" role="status" data-testid="update-status">
            {t('updates.up_to_date')}
          </p>
        )}
        {(state.kind === 'offline' || state.kind === 'unavailable') && (
          <p className="tools-muted" role="status" data-testid="update-status">
            {t(CALM[state.kind])}
          </p>
        )}
        {state.kind === 'failed' && <ErrorState title={t('updates.title')} message={t('updates.failed')} details={state.details} />}
        {shown && (
          <div className="update-available" data-testid="update-available">
            <p className="tools-text">{t('updates.available', { version: shown.version, current: shown.currentVersion })}</p>
            {shown.notes && (
              <details open>
                <summary>{t('updates.notes')}</summary>
                <p className="update-notes" data-testid="update-notes">
                  {shown.notes}
                </p>
              </details>
            )}
            <p className="tools-muted">{t('updates.install_hint')}</p>
            <div className="tools-actions">
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy}
                onClick={() => void install(shown)}
                data-testid="update-install"
              >
                {t('updates.install')}
              </button>
            </div>
            {state.kind === 'installing' && <InstallProgress progress={state.progress} done={state.done} />}
          </div>
        )}
      </div>
    </section>
  );
}

function InstallProgress({ progress, done }: { progress: DownloadProgress; done: boolean }) {
  const t = useT();
  const percent = progressPercent(progress);
  const text = done
    ? t('updates.installing')
    : percent === null
      ? t('updates.downloading_size', { mb: (progress.downloaded / 1_000_000).toFixed(1) })
      : t('updates.downloading', { percent });
  return (
    <div className="update-progress" role="status" data-testid="update-progress">
      <progress max={100} value={done ? 100 : (percent ?? undefined)} />
      <span>{text}</span>
    </div>
  );
}
