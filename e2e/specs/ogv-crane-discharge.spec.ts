import { ru } from '../../src/i18n/ru';
import { seedKavkazDemo } from '../../src/seedDemo';
import { expect, g, holdCell, test } from '../fixtures';

test('S-15: discharge into the OGV with a crane — scale weight off the hold, corrected weight on the crane sheet', async ({
  page,
  db,
  login,
}) => {
  const { voyage_id } = await seedKavkazDemo(db);
  const written = () =>
    db.select(
      `SELECT (SELECT COUNT(*) FROM operations) AS ops, (SELECT COUNT(*) FROM ogv_receipts) AS receipts,
              (SELECT COUNT(*) FROM crane_shift_records) AS shift_rows,
              (SELECT SUM(remaining_tons) FROM cargo_layers) AS aboard`,
    );
  const hold3Layers = () =>
    db.select(
      `SELECT y.load_sequence, y.source_vessel, y.remaining_tons
         FROM cargo_layers y JOIN holds h ON h.id = y.hold_id
        WHERE y.voyage_id = ? AND h.hold_no = 3 ORDER BY y.load_sequence DESC`,
      [voyage_id],
    );
  await login('Иван Петров');
  await expect(holdCell(page, 3, 'hold-remain')).toHaveText(g('2 825.000'));
  expect(await hold3Layers()).toEqual([
    { load_sequence: 3, source_vessel: 'VLADIMIR', remaining_tons: 535 },
    { load_sequence: 2, source_vessel: 'ALISA V', remaining_tons: 1287 },
    { load_sequence: 1, source_vessel: 'ALISA V', remaining_tons: 1003 },
  ]);
  const before = await written();

  await page.getByTestId('hold-action-discharge').click();
  const dialog = page.getByTestId('discharge-dialog');
  await dialog.getByTestId('discharge-hold-3').click();
  const ogvHold2 = await dialog.getByTestId('discharge-ogv-hold').locator('option', { hasText: '№2' }).getAttribute('value');
  await dialog.getByTestId('discharge-ogv-hold').selectOption(ogvHold2!);
  await dialog.getByTestId('discharge-crane-select').selectOption({ label: 'CRANE # 1' });
  await dialog.getByTestId('discharge-mode').selectOption('from_own');
  await dialog.getByTestId('discharge-tons').fill('500');
  // 500 / 1.060 (working coefficient of CRANE # 1, «ИЗ СЕБЯ») — shown, not written off.
  await expect(dialog.getByTestId('discharge-coef')).toHaveValue('1.060');
  await expect(dialog.getByTestId('discharge-corrected')).toContainText('471.698');
  // LIFO preview: the 500 t come off the top layer, VLADIMIR, and nothing below it.
  const top = dialog.getByTestId('discharge-preview-row-3');
  await expect(top).toContainText('VLADIMIR');
  await expect(top.getByTestId('discharge-preview-off')).toContainText('500.000');
  await expect(top.getByTestId('discharge-preview-after')).toHaveText('35.000');
  await expect(dialog.locator('[data-testid^="discharge-preview-row-"]')).toHaveCount(1);

  // Refusal: no working coefficient for the mode on the date — nothing can be sent.
  const today = await dialog.getByTestId('discharge-date').inputValue();
  await dialog.getByTestId('discharge-date').fill('2025-10-01');
  await expect(dialog.getByTestId('discharge-crane-error')).toHaveText(
    ru['error.crane.no_coefficient'].replace('{date}', '2025-10-01'),
  );
  await expect(dialog.getByTestId('discharge-submit')).toBeDisabled();
  expect(await written()).toEqual(before);
  await dialog.getByTestId('discharge-date').fill(today);
  await expect(dialog.getByTestId('discharge-coef')).toHaveValue('1.060');

  // Refusal: more than the hold holds — as in S-4, with the crane and the OGV hold chosen.
  await dialog.getByTestId('discharge-tons').fill('2826');
  await expect(dialog.getByTestId('discharge-shortage')).toContainText(
    ru['error.ogv.insufficient_cargo'].replace('{hold_no}', '3').replace('{short_tons}', '1.000'),
  );
  await expect(dialog.getByTestId('discharge-submit')).toBeDisabled();
  expect(await written()).toEqual(before);

  await dialog.getByTestId('discharge-tons').fill('500');
  await dialog.getByTestId('discharge-submit').click();
  await expect(dialog).toHaveCount(0);

  await expect(holdCell(page, 3, 'hold-remain')).toHaveText(g('2 325.000'));
  expect(await hold3Layers()).toEqual([
    { load_sequence: 3, source_vessel: 'VLADIMIR', remaining_tons: 35 },
    { load_sequence: 2, source_vessel: 'ALISA V', remaining_tons: 1287 },
    { load_sequence: 1, source_vessel: 'ALISA V', remaining_tons: 1003 },
  ]);

  const [op] = await db.select<{ id: string; tons: number; crane: string }>(
    `SELECT o.id, o.tons, c.name AS crane FROM operations o JOIN cranes c ON c.id = o.crane_id
      WHERE o.voyage_id = ? AND o.tons = 500`,
    [voyage_id],
  );
  expect(op).toMatchObject({ tons: 500, crane: 'CRANE # 1' });
  const [shift] = await db.select<{ scale_tons: number; coefficient: number; corrected_tons: number; mode: string }>(
    `SELECT scale_tons, coefficient, corrected_tons, mode FROM crane_shift_records WHERE operation_id = ?`,
    [op!.id],
  );
  expect(shift).toMatchObject({ scale_tons: 500, coefficient: 1.06, mode: 'from_own' });
  expect(shift!.corrected_tons).toBeCloseTo(471.698, 3);
  const [receipt] = await db.select<{ hold_no: number; tons: number; source_kind: string }>(
    `SELECT h.hold_no, r.tons, r.source_kind FROM ogv_receipts r JOIN ogv_holds h ON h.id = r.ogv_hold_id
      WHERE r.operation_id = ?`,
    [op!.id],
  );
  expect(receipt).toEqual({ hold_no: 2, tons: 500, source_kind: 'main_hold' });

  await page.getByTestId('nav-ogv').click();
  await expect(page.getByTestId('ogv-hold-2').getByTestId('ogv-hold-loaded')).toHaveText(g('1 677.000'));
});
