import { CargoLotService } from '../../src/services/CargoLotService';
import { OgvService } from '../../src/services/OgvService';
import { expect, g, test } from '../fixtures';
import { seedS1 } from '../seeds';

test('PROJ-0021/03: a wrong discharge and a wrong lot are reversed from the layers screen with a reason, last discharge first', async ({
  page,
  db,
  login,
}) => {
  const seeded = await seedS1(db);
  const holdId = seeded.holdIdByNo.get(1)!;
  await new CargoLotService(db).add({
    voyage_id: seeded.voyageId,
    hold_id: holdId,
    cargo_id: seeded.cargoIdByName.get('WHEAT')!,
    source_vessel: 'VELES',
    protein_percent: 12.5,
    sf: 1.25,
    planned_tons: 1200,
    loaded_tons: 1200,
  });
  await new OgvService(db).discharge({ voyage_id: seeded.voyageId, hold_id: holdId, tons: 500, event_date: '2026-05-02' });
  await login('Иван Петров');

  await page.getByTestId('nav-layers').click();
  await expect(page.getByTestId('layer-1-2')).toContainText(g('700.000'));

  // VELES is written off: its lot is locked until the discharge is reversed.
  await page.getByTestId('layers-hold-select-1').click();
  await expect(page.getByTestId('hold-lot-2').getByTestId('hold-lot-locked')).toBeVisible();

  await page.getByTestId('layers-op-storno').click();
  const opDialog = page.getByTestId('op-storno-dialog');
  await opDialog.getByTestId('op-storno-dialog-confirm').click();
  await expect(opDialog.getByTestId('op-storno-dialog-error')).toBeVisible();
  await opDialog.getByTestId('op-storno-dialog-reason').fill('выгрузка введена ошибочно');
  await opDialog.getByTestId('op-storno-dialog-confirm').click();
  await expect(opDialog).toHaveCount(0);
  await expect(page.getByTestId('layer-1-2')).toContainText(g('1 200.000'));
  await expect(page.getByTestId('layers-op-storno')).toHaveCount(0);

  await page.getByTestId('hold-lot-2').getByTestId('hold-lot-storno').click();
  const lotDialog = page.getByTestId('lot-storno-dialog');
  await lotDialog.getByTestId('lot-storno-dialog-reason').fill('партия не с этой баржи');
  await lotDialog.getByTestId('lot-storno-dialog-confirm').click();
  await expect(lotDialog).toHaveCount(0);
  await expect(page.getByTestId('layer-1-2')).toHaveCount(0);
  await expect(page.getByTestId('layer-1-1')).toContainText('DIANA MARIA');

  expect(
    await db.select(`SELECT source_vessel, remaining_tons FROM cargo_layers WHERE hold_id = ?`, [holdId]),
  ).toEqual([{ source_vessel: 'DIANA MARIA', remaining_tons: 1600 }]);
  expect(
    await db.select(
      `SELECT entity_type, action, user_id, reason FROM audit_log
        WHERE reason IS NOT NULL AND entity_type IN ('operations', 'cargo_lots') ORDER BY id`,
    ),
  ).toEqual([
    { entity_type: 'operations', action: 'delete', user_id: 'Иван Петров', reason: 'выгрузка введена ошибочно' },
    // The lot leaves with its loading operation (FR-04), both under the reason of the storno.
    { entity_type: 'operations', action: 'delete', user_id: 'Иван Петров', reason: 'партия не с этой баржи' },
    { entity_type: 'cargo_lots', action: 'delete', user_id: 'Иван Петров', reason: 'партия не с этой баржи' },
  ]);
});
