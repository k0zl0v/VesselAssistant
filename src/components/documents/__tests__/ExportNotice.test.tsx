/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { __resetForTests, setLang } from '../../../i18n';
import { ru } from '../../../i18n/ru';
import { VoyageService } from '../../../services/VoyageService';
import { NOOP_AUTO_BACKUP, openTestDb, seedReferenceData } from '../../../services/__tests__/helpers';
import type { NodeDb } from '../../../services/db-node';

const h = vi.hoisted(() => ({ db: null as unknown, save: vi.fn(), writeFile: vi.fn(), reveal: vi.fn() }));
vi.mock('../../../db', () => ({ getDb: async () => h.db }));
vi.mock('@tauri-apps/plugin-dialog', () => ({ save: h.save }));
vi.mock('@tauri-apps/plugin-fs', () => ({ writeFile: h.writeFile }));
vi.mock('@tauri-apps/plugin-opener', () => ({ revealItemInDir: h.reveal }));

const { ExportButton } = await import('../../ExportButton');
const { AuditExportButton } = await import('../../AuditExportButton');

const PATH = '/exports/Load Plan NORD STAR NS-01.xlsx';

describe('export notice with «Показать в папке» (PROJ-0021/04, Research/06 H-27)', () => {
  let db: NodeDb;
  let voyageId: string;

  beforeEach(async () => {
    db = await openTestDb();
    h.db = db;
    const ref = await seedReferenceData(db, { vesselName: 'NORD STAR', holdNos: [1] });
    voyageId = (await new VoyageService(db, NOOP_AUTO_BACKUP).create({ vessel_id: ref.vesselId, voyage_no: 'NS-01' })).id;
    h.save.mockReset().mockResolvedValue(PATH);
    h.writeFile.mockReset().mockResolvedValue(undefined);
    h.reveal.mockReset().mockResolvedValue(undefined);
    setLang('ru');
  });

  afterEach(() => {
    cleanup();
    __resetForTests();
    db.close();
  });

  it('the Load Plan export names the saved file and its revision and opens its folder', async () => {
    const user = userEvent.setup();
    render(<ExportButton voyage_id={voyageId} voyage_no="NS-01" vessel_name="NORD STAR" />);
    await user.click(screen.getByTestId('export-button'));

    const notice = await screen.findByTestId('export-notice');
    expect(notice.textContent).toContain(ru['export.notice.saved'].replace('{file}', 'Load Plan NORD STAR NS-01.xlsx'));
    expect(notice.textContent).toContain(ru['export.notice.revision'].replace('{revision}', '1'));
    await user.click(screen.getByTestId('export-notice-reveal'));
    expect(h.reveal).toHaveBeenCalledWith(PATH);

    await user.click(screen.getByTestId('export-notice-dismiss'));
    expect(screen.queryByTestId('export-notice')).toBeNull();
    await user.click(screen.getByTestId('export-button'));
    await waitFor(() => expect(screen.getByTestId('export-notice').textContent).toContain('2'));
  });

  it('a cancelled save dialog shows no notice; a failed «show in folder» is said in Russian', async () => {
    const user = userEvent.setup();
    h.save.mockResolvedValueOnce(null);
    render(<AuditExportButton voyage_id={voyageId} voyage_no="NS-01" vessel_name="NORD STAR" />);
    await user.click(screen.getByTestId('audit-export'));
    await waitFor(() => expect(h.save).toHaveBeenCalledOnce());
    expect(screen.queryByTestId('audit-export-notice')).toBeNull();

    h.reveal.mockRejectedValueOnce(new Error('no such dir'));
    await user.click(screen.getByTestId('audit-export'));
    await screen.findByTestId('audit-export-notice');
    await user.click(screen.getByTestId('audit-export-notice-reveal'));
    expect((await screen.findByTestId('audit-export-notice-error')).textContent).toBe(ru['error.unexpected']);
  });
});
