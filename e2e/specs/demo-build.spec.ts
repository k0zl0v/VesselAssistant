import { ru } from '../../src/i18n/ru';
import { expect, test } from '../fixtures';

// PROJ-0021/08: the build a tester installs — first-run wizard on an empty database, the About
// screen and its diagnostics archive, over the built bundle and the IPC bridge.

test('S-20: given a fresh install, when the operator completes the first-run wizard, then vessel, holds, cargo and an open voyage exist', async ({ page, db, login }) => {
  // The fixture marks the wizard done for the other specs; this one starts as a fresh install.
  await page.addInitScript(() => localStorage.removeItem('vessel-assistant.onboarding'));
  await login('Анна Смирнова');

  const wizard = page.getByTestId('first-run-wizard');
  await expect(wizard).toBeVisible();
  await wizard.getByTestId('wizard-vessel-name').fill('MV E2E STORAGE');
  await wizard.getByTestId('wizard-next').click();
  await wizard.getByTestId('wizard-hold-count').fill('2');
  await wizard.getByTestId('wizard-hold-volume-1').fill('7000');
  await wizard.getByTestId('wizard-hold-volume-2').fill('7500,5');
  await wizard.getByTestId('wizard-next').click();
  await wizard.getByTestId('wizard-cargo-name-1').fill('WHEAT');
  await wizard.getByTestId('wizard-cargo-wheat-1').check();
  await wizard.getByTestId('wizard-next').click();
  await wizard.getByTestId('wizard-voyage-no').fill('E2E-1');
  await wizard.getByTestId('wizard-finish').click();

  await expect(wizard).toHaveCount(0);
  await expect(page.getByTestId('voyage-heading')).toHaveText('Рейс E2E-1');
  expect(await db.select(`SELECT hold_no, volume_m3 FROM holds ORDER BY hold_no`)).toEqual([
    { hold_no: 1, volume_m3: 7000 },
    { hold_no: 2, volume_m3: 7500.5 },
  ]);
  expect(await db.select(`SELECT voyage_no, status FROM voyages`)).toEqual([{ voyage_no: 'E2E-1', status: 'open' }]);
});

test('S-21: given the About screen, when diagnostics are collected and the logs folder opened, then the host commands get the working database and the log folder', async ({ page, host, login }) => {
  await login('Анна Смирнова');

  await page.getByTestId('nav-about').click();
  await expect(page.getByTestId('about-db-path')).toHaveText(
    '/e2e/Application Support/io.github.k0zl0v.vesselassistant/vessel_assistant.db',
  );
  await expect(page.getByTestId('about-version')).not.toBeEmpty();

  await page.getByTestId('about-collect').click();
  await expect(page.getByTestId('about-collected')).toContainText('/e2e/diagnostics.zip');
  expect(host.diagnostics).toHaveLength(1);
  const call = host.diagnostics[0]!;
  expect(call.db).toBe('sqlite:vessel_assistant.db');
  expect(String(call.summary)).toContain('Integrity check: ok');
  expect(String(call.fileName)).toMatch(/^vesselassistant-diagnostics-.+\.zip$/);

  await page.getByTestId('about-open-logs').click();
  await expect.poll(() => host.revealed).toEqual(['/e2e/Logs/io.github.k0zl0v.vesselassistant']);
  await expect(page.getByText(ru['app.crashed'])).toHaveCount(0);
});
