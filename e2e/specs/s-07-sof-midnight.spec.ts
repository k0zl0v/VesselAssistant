import ExcelJS from 'exceljs';
import type { Page } from '@playwright/test';
import { ru } from '../../src/i18n/ru';
import { expect, test } from '../fixtures';
import { seedOpenVoyage } from '../seeds';

/** Opens «Добавить событие», fills the interval and submits; the dialog stays open on a form error. */
async function addEvent(page: Page, date: string, from: string, to: string): Promise<void> {
  if ((await page.getByTestId('sof-form-date').count()) === 0) await page.getByTestId('sof-add').click();
  await page.getByTestId('sof-form-category').selectOption('loading_commenced');
  await page.getByTestId('sof-form-date').fill(date);
  await page.getByTestId('sof-form-from').fill(from);
  await page.getByTestId('sof-form-to').fill(to);
  await page.getByTestId('sof-form-submit').click();
}

async function logRows(page: Page): Promise<string[][]> {
  return page.getByTestId('sof-row').evaluateAll((rows) =>
    rows.map((r) =>
      ['sof-row-date', 'sof-row-from', 'sof-row-to'].map(
        (id) => r.querySelector(`[data-testid="${id}"]`)?.textContent ?? '',
      ),
    ),
  );
}

test('S-7: SOF events across midnight are entered through the form fields, ordered, checked and exported', async ({
  page,
  host,
  db,
  login,
}) => {
  const seeded = await seedOpenVoyage(db);
  await login('Иван Петров');
  await page.getByTestId('nav-sof').click();
  await expect(page.getByTestId('sof-empty')).toBeVisible();

  await page.getByTestId('sof-add').click();
  await page.getByTestId('sof-form-category').selectOption('loading_commenced');
  await expect(page.getByTestId('sof-form-description')).toHaveValue('Loading operations commenced');
  // PROJ-0021/04 fast entry: times without a colon, «Сохранить и следующее» keeps the dialog and
  // starts the next event where this one ended — 24:00 becomes 00:00 of the next day.
  await page.getByTestId('sof-form-date').fill('2026-05-01');
  await page.getByTestId('sof-form-from').fill('2200');
  await page.getByTestId('sof-form-to').fill('2400');
  await page.getByTestId('sof-form-submit-next').click();
  await expect(page.getByTestId('sof-row')).toHaveCount(1);
  await expect(page.getByTestId('sof-form-date')).toHaveValue('2026-05-02');
  await expect(page.getByTestId('sof-form-from')).toHaveValue('00:00');
  await expect(page.getByTestId('sof-form-to')).toHaveValue('');
  await page.getByTestId('sof-form-category').selectOption('loading_commenced');
  await page.getByTestId('sof-form-to').fill('0400');
  await page.getByTestId('sof-form-submit').click();
  await expect(page.getByTestId('sof-row')).toHaveCount(2);
  await expect(page.getByTestId('sof-row').first().getByTestId('sof-row-description')).toHaveText(
    'Loading operations commenced',
  );
  await expect(page.getByTestId('sof-overlap-warning')).toHaveCount(0);

  await addEvent(page, '2026-05-01', '23:00', '24:30');
  await expect(page.getByTestId('sof-form-error')).toBeVisible();
  await expect(page.getByTestId('sof-row')).toHaveCount(2);
  await page.getByTestId('sof-form-cancel').click();

  await addEvent(page, '2026-05-01', '23:00', '23:30');
  await expect(page.getByTestId('sof-row')).toHaveCount(3);
  await expect(page.getByTestId('sof-form-error')).toHaveCount(0);
  await expect(page.getByTestId('sof-overlap-warning')).toContainText('22:00–24:00');
  await expect(page.getByTestId('sof-overlap-warning')).toContainText('23:00–23:30');
  expect(await logRows(page)).toEqual([
    ['01.05.2026', '22:00', '24:00'],
    ['01.05.2026', '23:00', '23:30'],
    ['02.05.2026', '00:00', '04:00'],
  ]);
  await expect(page.getByTestId('sof-row').nth(0)).toHaveClass(/overlap/);
  await expect(page.getByTestId('sof-row').nth(1)).toHaveClass(/overlap/);
  await expect(page.getByTestId('sof-row').nth(2)).not.toHaveClass(/overlap/);

  const overlappingRow = page.getByTestId('sof-row').nth(1);
  // Delete is confirmed inline under the row (no window.confirm): cancel keeps it, confirm removes it.
  await overlappingRow.getByTestId('sof-row-delete').click();
  await page.getByTestId('sof-row-delete-cancel').click();
  await expect(page.getByTestId('sof-row')).toHaveCount(3);

  await overlappingRow.getByTestId('sof-row-delete').click();
  await page.getByTestId('sof-row-delete-confirm').click();
  await expect(page.getByTestId('sof-row')).toHaveCount(2);
  expect(await logRows(page)).toEqual([
    ['01.05.2026', '22:00', '24:00'],
    ['02.05.2026', '00:00', '04:00'],
  ]);
  await expect(page.getByTestId('sof-overlap-warning')).toHaveCount(0);

  expect(
    await db.select(
      `SELECT event_date, time_from, time_to, category FROM sof_events WHERE voyage_id = ? ORDER BY event_date, time_from`,
      [seeded.voyageId],
    ),
  ).toEqual([
    { event_date: '2026-05-01', time_from: '22:00', time_to: '24:00', category: 'loading_commenced' },
    { event_date: '2026-05-02', time_from: '00:00', time_to: '04:00', category: 'loading_commenced' },
  ]);

  const exportPath = '/exports/s-07.xlsx';
  host.dialogs.enqueue('save', exportPath);
  await page.getByTestId('nav-load-plan').click();
  await page.getByRole('button', { name: ru['export.button'] }).click();
  await expect.poll(() => host.fs.files.has(exportPath)).toBe(true);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(Buffer.from(host.fs.files.get(exportPath)!));
  const sof = wb.getWorksheet('SOF')!;
  // The journal sits under the Standard Time Sheet header; its rows run from the column header to the first blank row.
  const exported: string[][] = [];
  let header = 0;
  sof.eachRow((row, n) => {
    if (!header && row.getCell(1).value === ru['doc.sof.col.date']) header = n;
  });
  expect(header).toBeGreaterThan(1);
  for (let n = header + 1; sof.getRow(n).getCell(1).value; n++) {
    exported.push([1, 2, 3].map((c) => String(sof.getRow(n).getCell(c).value)));
  }
  expect(exported).toEqual([
    ['2026-05-01', '22:00', '24:00'],
    ['2026-05-02', '00:00', '04:00'],
  ]);
});
