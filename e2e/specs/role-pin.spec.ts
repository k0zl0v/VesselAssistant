import { ru } from '../../src/i18n/ru';
import { expect, test } from '../fixtures';
import { seedOpenVoyage, seedRolePin } from '../seeds';

/**
 * ADR-0012 through the built app: supervisor and administrator get in only with the right PIN;
 * the first administrator sets the PIN at the first sign-in and sets a supervisor PIN on «Tools».
 */

async function fillGate(page: import('@playwright/test').Page, name: string, role: 'supervisor' | 'admin', pin: string) {
  await page.getByLabel(ru['session.name']).fill(name);
  await page.getByLabel(ru['session.role']).selectOption({ label: ru[`session.role.${role}`] });
  await page.getByTestId('session-pin').fill(pin);
}

test('supervisor: no PIN set, a wrong PIN and an empty PIN keep the gate shut; the right PIN opens it', async ({ page, db }) => {
  await seedOpenVoyage(db);
  await page.goto('/');
  const start = page.getByRole('button', { name: ru['session.start'] });
  const gate = page.getByRole('heading', { name: ru['session.title'] });

  await fillGate(page, 'Иван Петров', 'supervisor', '2468');
  await start.click();
  await expect(page.getByRole('alert')).toContainText('PIN не задан');
  await expect(gate).toBeVisible();

  await seedRolePin(db, 'Иван Петров', 'supervisor', '2468');
  await fillGate(page, 'Иван Петров', 'supervisor', '1111');
  await start.click();
  await expect(page.getByRole('alert')).toHaveText(ru['error.pin.wrong'].replace('{attempts_left}', '4'));
  await expect(page.getByTestId('session-pin')).toHaveValue('');
  await expect(gate).toBeVisible();

  await start.click();
  await expect(page.getByRole('alert')).toHaveText(ru['error.pin.required']);
  expect(await db.select(`SELECT operator_name FROM app_session`)).toEqual([]);

  await page.getByTestId('session-pin').fill('2468');
  await start.click();
  await expect(gate).toHaveCount(0);
  await expect(page.getByTestId('voyage-select')).toBeVisible();
  expect(await db.select(`SELECT operator_name, operator_role FROM app_session`)).toEqual([
    { operator_name: 'Иван Петров', operator_role: 'supervisor' },
  ]);
});

test('the first administrator sets the PIN, then sets a supervisor PIN; after a restart both need their PIN', async ({ page, db }) => {
  await seedOpenVoyage(db);
  await page.goto('/');
  await fillGate(page, 'Капитан', 'admin', '4826');
  await expect(page.getByTestId('session-pin-hint')).toHaveText(ru['session.pin_first_admin']);
  await page.getByLabel(ru['session.pin_confirm']).fill('4826');
  await page.getByRole('button', { name: ru['session.start'] }).click();
  await expect(page.getByRole('heading', { name: ru['session.title'] })).toHaveCount(0);

  await page.getByTestId('nav-tools').click();
  const panel = page.getByTestId('role-pins-panel');
  await expect(panel.getByTestId('role-pin-admin-Капитан')).toBeVisible();
  await panel.getByLabel(ru['pins.form.name']).fill('Петров');
  await panel.getByLabel(ru['pins.form.pin']).fill('1357');
  await panel.getByLabel(ru['pins.form.confirm']).fill('1357');
  await panel.getByTestId('role-pins-save').click();
  await expect(panel.getByTestId('role-pin-supervisor-Петров')).toBeVisible();

  const stored = await db.select<{ person_name: string; role: string; hash: string }>(
    `SELECT person_name, role, hash FROM role_pins ORDER BY role`,
  );
  expect(stored.map((r) => [r.person_name, r.role])).toEqual([
    ['Капитан', 'admin'],
    ['Петров', 'supervisor'],
  ]);
  const audit = JSON.stringify(await db.select(`SELECT * FROM audit_log`));
  for (const r of stored) expect(audit).not.toContain(r.hash);

  // A reload is a new run of the program: the administrator row in app_session proves nothing.
  await page.goto('/');
  await fillGate(page, 'Капитан', 'admin', '0000');
  await expect(page.getByLabel(ru['session.pin_confirm'])).toHaveCount(0);
  await page.getByRole('button', { name: ru['session.start'] }).click();
  await expect(page.getByRole('alert')).toHaveText(ru['error.pin.wrong'].replace('{attempts_left}', '4'));

  await fillGate(page, 'Петров', 'supervisor', '1357');
  await page.getByRole('button', { name: ru['session.start'] }).click();
  await expect(page.getByRole('heading', { name: ru['session.title'] })).toHaveCount(0);
  // The supervisor does not manage PINs.
  await page.getByTestId('nav-tools').click();
  await expect(page.getByTestId('backup-panel')).toBeVisible();
  await expect(page.getByTestId('role-pins-panel')).toHaveCount(0);
});
