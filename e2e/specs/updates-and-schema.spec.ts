import { ru } from '../../src/i18n/ru';
import { expect, test } from '../fixtures';

// PROJ-0021/09 over the built bundle and the IPC bridge: the update card of «О программе» (S-23)
// and the refusal of a database written by a newer build (S-22).

test('S-23: given no internet, when the operator checks for updates on About, then a calm message shows and work goes on', async ({ page, host, login }) => {
  host.updateCheck = { error: 'error sending request for url (https://github.com/k0zl0v/VesselAssistant/releases/latest/download/latest.json)' };
  await login('Анна Смирнова');
  await expect(page.getByTestId('update-notice')).toHaveCount(0);

  await page.getByTestId('nav-about').click();
  await page.getByTestId('update-check').click();

  await expect(page.getByTestId('update-status')).toHaveText(ru['updates.offline']);
  await expect(page.getByTestId('update-panel').getByRole('alert')).toHaveCount(0);
  await expect(page.getByTestId('update-check')).toBeEnabled();
});

test('S-23: given version 0.3.1 published, when the app starts, then the notice names it and «Подробнее» opens About with the notes', async ({ page, host, login }) => {
  host.updateCheck = { version: '0.3.1', currentVersion: '0.3.0', body: 'Исправлен экспорт SOF.', date: '2027-01-10T09:00:00Z' };
  await login('Анна Смирнова');

  const notice = page.getByTestId('update-notice');
  await expect(notice).toHaveText(/Доступна версия VesselAssistant 0\.3\.1\./);
  await notice.getByTestId('update-notice-open').click();

  await expect(page.getByTestId('update-available')).toContainText('Доступна версия 0.3.1 (установлена 0.3.0).');
  await expect(page.getByTestId('update-notes')).toHaveText('Исправлен экспорт SOF.');
  expect(host.calls.filter((c) => c === 'plugin:updater|check')).toHaveLength(1);
});

test('S-22: given a database written by a newer build, when the app starts, then the refusal replaces the sign-in and nothing is loaded', async ({ page, host }) => {
  host.schemaCheck = { state: 'newer', applied: 18, known: 17 };
  await page.goto('/');

  await expect(page.getByRole('heading', { name: ru['session.schema_newer.title'] })).toBeVisible();
  await expect(page.getByTestId('schema-newer')).toContainText('схема 18');
  await expect(page.getByLabel(ru['session.name'])).toHaveCount(0);
  expect(host.calls).not.toContain('plugin:sql|load');
});
