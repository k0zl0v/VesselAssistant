import { useState } from 'react';
import { open, save } from '@tauri-apps/plugin-dialog';
import { readTextFile, writeTextFile } from '@tauri-apps/plugin-fs';
import { getAutoBackup } from '../autoBackup';
import { getDb } from '../db';
import { useT } from '../i18n';
import { describeError } from '../i18n/errors';
import { BackupService } from '../services/BackupService';
import { useVoyage } from '../shell/VoyageContext';
import { fileName, summarizeVoyageFile, type VoyageFileSummary } from './tools/backupFile';
import { ConfirmPanel } from './ui/ConfirmPanel';
import { Icon } from './ui/Icon';
import { ErrorState } from './ui/states';
import '../styles/tools.css';

interface Picked {
  path: string;
  json: string;
  summary: VoyageFileSummary;
}

type Outcome = { kind: 'saved'; path: string } | { kind: 'imported'; voyageNo: string };

const technical = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const safeName = (s: string): string => s.replace(/[^\p{L}\p{N}._-]+/gu, '_');

/**
 * FR-15, S-10: the selected voyage to one file, and a voyage file into this database next to the
 * voyages it already has. A file of a voyage the database already has is refused whole (owner default).
 */
export function ProjectFilePanel() {
  const t = useT();
  const { data, reload, isViewer } = useVoyage();
  const [busy, setBusy] = useState<'export' | 'pick' | 'import' | null>(null);
  const [picked, setPicked] = useState<Picked | null>(null);
  const [failure, setFailure] = useState<{ title: string; message: string; details?: string } | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);

  function start(next: typeof busy): void {
    setBusy(next);
    setFailure(null);
    setOutcome(null);
  }

  async function handleExport(): Promise<void> {
    if (!data) return;
    start('export');
    try {
      const path = await save({
        title: t('tools.project.dialog.save_title'),
        defaultPath: `voyage-${safeName(data.vessel?.name ?? 'vessel')}-${safeName(data.voyage.voyage_no)}.json`,
        filters: [{ name: 'JSON', extensions: ['json'] }],
      });
      if (!path) return;
      const json = await new BackupService(await getDb(), await getAutoBackup()).exportVoyageToJson(data.voyage.id);
      await writeTextFile(path, json);
      setOutcome({ kind: 'saved', path });
    } catch (e) {
      setFailure({ title: t('tools.project.error.export'), message: describeError(e), details: technical(e) });
    } finally {
      setBusy(null);
    }
  }

  async function handlePick(): Promise<void> {
    start('pick');
    setPicked(null);
    try {
      const path = await open({
        title: t('tools.project.dialog.open_title'),
        multiple: false,
        directory: false,
        filters: [{ name: 'JSON', extensions: ['json'] }],
      });
      if (!path || typeof path !== 'string') return;
      let json: string;
      try {
        json = await readTextFile(path);
      } catch (e) {
        setFailure({ title: t('tools.project.error.import'), message: t('tools.project.error.read'), details: technical(e) });
        return;
      }
      const summary = summarizeVoyageFile(json);
      if (!summary) {
        setFailure({ title: t('tools.project.error.import'), message: t('error.project.invalid') });
        return;
      }
      setPicked({ path, json, summary });
    } catch (e) {
      setFailure({ title: t('tools.project.error.import'), message: describeError(e), details: technical(e) });
    } finally {
      setBusy(null);
    }
  }

  async function handleImport(): Promise<void> {
    if (!picked) return;
    start('import');
    try {
      const { voyage_id } = await new BackupService(await getDb(), await getAutoBackup()).importVoyageFromJson(picked.json);
      setOutcome({ kind: 'imported', voyageNo: picked.summary.voyageNo });
      setPicked(null);
      await reload(voyage_id);
    } catch (e) {
      setFailure({ title: t('tools.project.error.import'), message: `${describeError(e)} ${t('tools.project.error.hint')}`, details: technical(e) });
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="card tools-card" data-testid="project-panel" aria-labelledby="project-title">
      <header className="card-header">
        <h2 className="card-title" id="project-title">
          {t('tools.project.title')}
        </h2>
        <span className="card-subtitle">{t('tools.project.subtitle')}</span>
      </header>
      <div className="card-body tools-card-body">
        <p className="tools-text">{t('tools.project.text')}</p>
        <div className="tools-actions">
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => void handleExport()}
            disabled={busy !== null || !data}
            data-testid="project-export"
          >
            <Icon name="export" size={14} />
            {busy === 'export'
              ? t('tools.project.exporting')
              : data
                ? t('tools.project.export', { voyage_no: data.voyage.voyage_no })
                : t('tools.project.export_none')}
          </button>
          {!isViewer && (
            <button
              type="button"
              className="btn"
              onClick={() => void handlePick()}
              disabled={busy !== null || picked !== null}
              data-testid="project-import"
            >
              <Icon name="import" size={14} />
              {busy === 'pick' ? t('tools.project.reading') : t('tools.project.import')}
            </button>
          )}
        </div>

        {picked && (
          <ConfirmPanel
            tone="warning"
            confirmLabel={busy === 'import' ? t('tools.project.importing') : t('tools.project.confirm.submit')}
            cancelLabel={t('tools.project.confirm.cancel')}
            onConfirm={() => void handleImport()}
            onCancel={() => setPicked(null)}
            busy={busy === 'import'}
            testId="project-confirm"
          >
            <strong className="tools-confirm-title" title={picked.path}>
              {t('tools.project.confirm.title', { voyage_no: picked.summary.voyageNo, vessel: picked.summary.vessel, file: fileName(picked.path) })}
            </strong>
            <span className="tools-confirm-line">
              {t('tools.project.confirm.summary', {
                lots: picked.summary.lots,
                operations: picked.summary.operations,
                events: picked.summary.events,
              })}
            </span>
          </ConfirmPanel>
        )}

        {outcome?.kind === 'saved' && (
          <div className="banner banner-positive tools-banner" role="status" data-testid="project-saved">
            <Icon name="check" size={14} />
            <span>{t('tools.project.saved')}</span>
            <span className="mono tools-path">{outcome.path}</span>
          </div>
        )}
        {outcome?.kind === 'imported' && (
          <div className="banner banner-positive tools-banner" role="status" data-testid="project-imported">
            <Icon name="check" size={14} />
            <span>{t('tools.project.imported', { voyage_no: outcome.voyageNo })}</span>
          </div>
        )}
        {failure && <ErrorState title={failure.title} message={failure.message} details={failure.details} testId="project-error" />}
      </div>
    </section>
  );
}
