import { useEffect, useState } from 'react';
import { revealItemInDir } from '@tauri-apps/plugin-opener';
import { collectDiagnostics, ISSUES_URL, loadAppInfo, type AppInfo } from '../appInfo';
import { dbUrlFor } from '../appMode';
import { getDb } from '../db';
import { reportError } from '../errorReporting';
import { useT } from '../i18n';
import { describeError } from '../i18n/errors';
import type { Db } from '../services/db';
import { diagnosticsFileName, formatSummary, readDbFacts } from '../services/DiagnosticsService';
import { ErrorState } from '../components/ui/states';
import { UpdatePanel } from '../components/UpdatePanel';
import type { CheckOutcome, UpdaterHost } from '../services/UpdateService';
import { PageHeader } from '../shell/PageHeader';
import '../styles/tools.css';
import '../styles/onboarding.css';

/** The host calls the About screen makes; tests pass their own. */
export interface AboutHost {
  loadInfo: () => Promise<AppInfo>;
  openDb: () => Promise<Db>;
  revealDir: (path: string) => Promise<void>;
  collect: (dbUrl: string, summary: string, fileName: string) => Promise<string | null>;
  copy: (text: string) => Promise<void>;
  now: () => Date;
  /** The update card (S-23); the default is `tauri-plugin-updater` and the start-up check. */
  updates?: { host: UpdaterHost; startup: () => Promise<CheckOutcome> };
}

const DEFAULT_HOST: AboutHost = {
  loadInfo: loadAppInfo,
  openDb: getDb,
  revealDir: (path) => revealItemInDir(path),
  collect: collectDiagnostics,
  copy: (text) => navigator.clipboard.writeText(text),
  now: () => new Date(),
};

type Busy = 'collect' | 'report' | 'reveal' | null;

/**
 * «О программе» (PROJ-0021/08): the version and commit a tester reports, where the database, the
 * automatic copies and the logs are, the diagnostics ZIP and the way to report a problem.
 */
export function AboutPage({ host = DEFAULT_HOST }: { host?: AboutHost }) {
  const t = useT();
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [error, setError] = useState<{ message: string; details: string } | null>(null);
  const [busy, setBusy] = useState<Busy>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [report, setReport] = useState<{ summary: string; copied: boolean } | null>(null);

  useEffect(() => {
    let cancelled = false;
    host.loadInfo().then(
      (i) => !cancelled && setInfo(i),
      (e: unknown) => !cancelled && setError({ message: describeError(e), details: String(e) }),
    );
    return () => {
      cancelled = true;
    };
  }, [host]);

  async function summary(i: AppInfo): Promise<string> {
    const facts = await readDbFacts(await host.openDb());
    return formatSummary({
      version: i.version,
      commit: i.commit,
      mode: i.mode,
      os: i.host.os,
      arch: i.host.arch,
      identifier: i.host.identifier,
      dbPath: i.mode === 'demo' ? i.host.demo_db_path : i.host.db_path,
      backupsDir: i.host.backups_dir,
      logsDir: i.host.logs_dir,
      facts,
      at: host.now(),
    });
  }

  async function run(kind: Exclude<Busy, null>, fn: (i: AppInfo) => Promise<void>): Promise<void> {
    if (!info) return;
    setBusy(kind);
    setError(null);
    try {
      await fn(info);
    } catch (e) {
      void reportError(`about-${kind}`, e);
      setError({ message: describeError(e), details: String(e) });
    } finally {
      setBusy(null);
    }
  }

  const dbPath = info ? (info.mode === 'demo' ? info.host.demo_db_path : info.host.db_path) : '';

  return (
    <>
      <PageHeader title={t('nav.about')} meta={t('about.meta')} />
      <div className="page-body">
        <div className="tools-grid">
          <section className="card tools-card" aria-labelledby="about-title" data-testid="about-panel">
            <header className="card-header">
              <h2 className="card-title" id="about-title">
                VesselAssistant
              </h2>
              <span className="card-subtitle">{t('about.license.text')}</span>
            </header>
            <div className="card-body tools-card-body">
              {!info && !error && <p className="tools-muted">{t('about.loading')}</p>}
              {info && (
                <dl className="tools-kv">
                  <div>
                    <dt>{t('about.version')}</dt>
                    <dd className="mono" data-testid="about-version">
                      {info.version}
                    </dd>
                  </div>
                  <div>
                    <dt>{t('about.commit')}</dt>
                    <dd className="mono" data-testid="about-commit">
                      {info.commit ?? t('about.unknown')}
                    </dd>
                  </div>
                  <div>
                    <dt>{t('about.platform')}</dt>
                    <dd className="mono">
                      {info.host.os} {info.host.arch}
                    </dd>
                  </div>
                  <div>
                    <dt>{t('about.mode')}</dt>
                    <dd data-testid="about-mode">{t(info.mode === 'demo' ? 'about.mode.demo' : 'about.mode.work')}</dd>
                  </div>
                  <div>
                    <dt>{t('about.db')}</dt>
                    <dd className="tools-path" data-testid="about-db-path">
                      {dbPath}
                    </dd>
                  </div>
                  <div>
                    <dt>{t('about.backups')}</dt>
                    <dd className="tools-path" data-testid="about-backups-path">
                      {info.host.backups_dir}
                    </dd>
                  </div>
                  <div>
                    <dt>{t('about.logs')}</dt>
                    <dd className="tools-path" data-testid="about-logs-path">
                      {info.host.logs_dir}
                    </dd>
                  </div>
                </dl>
              )}
              <div className="tools-actions">
                <button
                  type="button"
                  className="btn"
                  disabled={!info || busy !== null}
                  onClick={() => void run('reveal', async (i) => host.revealDir(i.host.logs_dir))}
                  data-testid="about-open-logs"
                >
                  {t('about.open_logs')}
                </button>
              </div>
            </div>
          </section>

          <UpdatePanel {...host.updates} />

          <section className="card tools-card" aria-labelledby="about-diag-title">
            <header className="card-header">
              <h2 className="card-title" id="about-diag-title">
                {t('about.collect')}
              </h2>
            </header>
            <div className="card-body tools-card-body">
              <p className="tools-text">{t('about.collect_text')}</p>
              <div className="tools-actions">
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={!info || busy !== null}
                  onClick={() =>
                    void run('collect', async (i) => {
                      const text = await summary(i);
                      const path = await host.collect(dbUrlFor(i.mode), text, diagnosticsFileName(i.version, host.now()));
                      if (path) setSaved(path);
                    })
                  }
                  data-testid="about-collect"
                >
                  {busy === 'collect' ? t('about.collecting') : t('about.collect')}
                </button>
                <button
                  type="button"
                  className="btn"
                  disabled={!info || busy !== null}
                  onClick={() =>
                    void run('report', async (i) => {
                      const text = await summary(i);
                      let copied = true;
                      try {
                        await host.copy(text);
                      } catch (e) {
                        // WebView clipboard may refuse; the summary is shown for a manual copy.
                        copied = false;
                        void reportError('about-copy', e);
                      }
                      setReport({ summary: text, copied });
                    })
                  }
                  data-testid="about-report"
                >
                  {t('about.report')}
                </button>
              </div>
              {saved && (
                <p className="tools-text" data-testid="about-collected">
                  {t('about.collected')} <span className="tools-path">{saved}</span>
                </p>
              )}
              {report && (
                <div className="about-report" data-testid="about-report-result">
                  <p className="tools-text">{t(report.copied ? 'about.report.copied' : 'about.report.copy_failed')}</p>
                  <p className="tools-path" data-testid="about-issues-url">
                    {ISSUES_URL}
                  </p>
                  <textarea
                    className="input mono about-summary"
                    readOnly
                    value={report.summary}
                    rows={report.summary.split('\n').length}
                    onFocus={(e) => e.currentTarget.select()}
                    aria-label={t('about.report')}
                    data-testid="about-summary"
                  />
                  <p className="tools-muted">{t('about.report.no_account')}</p>
                </div>
              )}
              {error && <ErrorState title={t('about.collect')} message={error.message} details={error.details} />}
            </div>
          </section>
        </div>
      </div>
    </>
  );
}
