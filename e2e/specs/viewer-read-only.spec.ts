import { ru } from '../../src/i18n/ru';
import { CargoLotService } from '../../src/services/CargoLotService';
import { expect, g, test, totalsValue } from '../fixtures';
import { seedNordStarDischarged } from '../seeds';

/** Input controls of the voyage screens, by rail key. */
const INPUT: Record<string, string[]> = {
  'load-plan': ['hold-action-add-lot', 'hold-action-discharge', 'voyage-close', 'voyage-copy'],
  layers: ['layers-add-lot', 'layers-discharge'],
  ogv: ['ogv-action-discharge', 'ogv-register'],
  cranes: ['cranes-record', 'cranes-empty-record'],
  sof: ['sof-add', 'sof-empty-add', 'sof-sheet-edit'],
};

test('NFR-10: a viewer reads and exports the voyage; input is hidden and the service refuses it', async ({
  page,
  host,
  db,
  login,
}) => {
  const seeded = await seedNordStarDischarged(db);
  const data = () =>
    db.select(
      `SELECT (SELECT COUNT(*) FROM voyages) AS voyages, (SELECT COUNT(*) FROM vessels) AS vessels,
              (SELECT COUNT(*) FROM cargoes) AS cargoes, (SELECT COUNT(*) FROM cargo_lots) AS lots,
              (SELECT COUNT(*) FROM operations) AS ops, (SELECT COUNT(*) FROM sof_events) AS sof,
              (SELECT SUM(remaining_tons) FROM cargo_layers) AS aboard`,
    );
  const before = await data();
  await login('Гость', 'viewer');

  await expect(totalsValue(page, 'on-board')).toHaveText(g('23 683.955'));
  for (const [nav, ids] of Object.entries(INPUT)) {
    await page.getByTestId(`nav-${nav}`).click();
    await expect(page.getByTestId('viewer-note')).toHaveText(ru['shell.viewer_note']);
    await expect(page.getByTestId('voyage-closed-note')).toHaveCount(0);
    for (const id of ids) await expect(page.getByTestId(id), `${nav} / ${id}`).toHaveCount(0);
  }

  // Export stays available to every role.
  const exportPath = '/exports/viewer.xlsx';
  host.dialogs.enqueue('save', exportPath);
  await page.getByTestId('nav-load-plan').click();
  await page.getByTestId('export-button').click();
  await expect.poll(() => host.fs.files.has(exportPath)).toBe(true);

  // Screens outside a voyage keep their forms; the service answers with the role refusal.
  await page.getByTestId('voyage-new').click();
  await page.getByTestId('voyage-new-no').fill('VIEWER-1');
  await page.getByTestId('voyage-new-submit').click();
  await expect(page.getByTestId('voyage-new-error')).toHaveText(ru['error.role.read_only']);
  await page.getByTestId('voyage-new-dialog').getByRole('button', { name: ru['voyage.form.cancel'] }).click();

  await page.getByTestId('nav-reference').click();
  await page.getByTestId('refs-tab-cargoes').click();
  await page.getByTestId('refs-cargoes-add').click();
  await page.getByTestId('refs-nc-name').fill('VIEWER CARGO');
  await page.getByTestId('refs-cargo-dialog-submit').click();
  await expect(page.getByTestId('refs-cargo-dialog-error')).toHaveText(ru['error.role.read_only']);

  // Bypassing the UI changes nothing either.
  await expect(
    new CargoLotService(db).add({
      voyage_id: seeded.voyageId,
      hold_id: seeded.holdIdByNo.get(1)!,
      cargo_id: seeded.cargoIdByName.get('SFM')!,
      source_vessel: 'BYPASS',
      sf: 1.44,
      planned_tons: 10,
      loaded_tons: 10,
    }),
  ).rejects.toMatchObject({ code: 'role.read_only' });
  expect(await data()).toEqual(before);
});
