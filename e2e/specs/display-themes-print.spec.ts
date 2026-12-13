import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { seedKavkazDemo } from '../../src/seedDemo';
import { expect, loginOn, test } from '../fixtures';

/**
 * Night-watch readability (UX review item 14): day / night / contrast theme
 * and the 100 / 115 / 130 % UI scale from the rail and the zoom hotkeys,
 * kept across a restart of the window; print of Load Plan, SOF and OGV.
 *
 * `VA_EVIDENCE_DIR=<dir>` also writes screenshots and PDFs of every state there.
 */

const EVIDENCE = process.env.VA_EVIDENCE_DIR;
const SCREENS = ['load-plan', 'sof', 'ogv'] as const;

async function evidence(page: Page, name: string): Promise<void> {
  if (!EVIDENCE) return;
  mkdirSync(EVIDENCE, { recursive: true });
  await page.screenshot({ path: join(EVIDENCE, `${name}.png`), fullPage: true });
}

function html(page: Page) {
  return page.locator('html');
}

async function bodyColours(page: Page): Promise<{ color: string; background: string; zoom: string }> {
  return page.evaluate(() => {
    const body = getComputedStyle(document.body);
    return { color: body.color, background: body.backgroundColor, zoom: getComputedStyle(document.documentElement).zoom };
  });
}

/** Relative luminance of an `rgb(r, g, b)` computed colour. */
function luminanceOf(rgb: string): number {
  const [r, g, b] = (rgb.match(/\d+(\.\d+)?/g) ?? []).slice(0, 3).map(Number).map((c) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
});

test('theme and UI scale switch from the rail and the zoom hotkeys and survive a restart', async ({ page, db, login }) => {
  await seedKavkazDemo(db);
  await login('Иван Петров');

  await expect(html(page)).toHaveAttribute('data-theme', 'day');
  await expect(html(page)).toHaveAttribute('data-scale', '100');
  const day = await bodyColours(page);
  expect(luminanceOf(day.background)).toBeGreaterThan(0.8);
  for (const screen of SCREENS) {
    await page.getByTestId(`nav-${screen}`).click();
    await evidence(page, `theme-day-${screen}`);
  }

  await page.getByTestId('display-theme-night').click();
  await expect(html(page)).toHaveAttribute('data-theme', 'night');
  await expect(page.getByTestId('display-theme-night')).toHaveAttribute('aria-pressed', 'true');
  const night = await bodyColours(page);
  expect(luminanceOf(night.background), 'night ground is dark').toBeLessThan(0.01);
  expect(luminanceOf(night.color), 'night ink is light').toBeGreaterThan(0.5);
  for (const screen of SCREENS) {
    await page.getByTestId(`nav-${screen}`).click();
    await evidence(page, `theme-night-${screen}`);
  }

  await page.getByTestId('display-theme-contrast').click();
  await expect(html(page)).toHaveAttribute('data-theme', 'contrast');
  expect((await bodyColours(page)).color).toBe('rgb(0, 0, 0)');
  for (const screen of SCREENS) {
    await page.getByTestId(`nav-${screen}`).click();
    await evidence(page, `theme-contrast-${screen}`);
  }

  await page.getByTestId('nav-load-plan').click();
  await page.keyboard.press('Control+Equal');
  await expect(html(page)).toHaveAttribute('data-scale', '115');
  await expect(page.getByTestId('display-scale-value')).toHaveText('115 %');
  await page.getByTestId('display-scale-up').click();
  await expect(html(page)).toHaveAttribute('data-scale', '130');
  await expect(page.getByTestId('display-scale-up')).toBeDisabled();
  expect((await bodyColours(page)).zoom).toBe('1.3');
  // The window does not scroll as a whole under zoom: the shell still fits the viewport.
  expect(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight + 1)).toBe(true);
  await evidence(page, 'scale-130-load-plan');

  await page.keyboard.press('Control+Minus');
  await expect(html(page)).toHaveAttribute('data-scale', '115');

  // A restart of the window: the WebView reloads the bundle from scratch.
  await page.reload();
  await expect(html(page)).toHaveAttribute('data-theme', 'contrast');
  await expect(html(page)).toHaveAttribute('data-scale', '115');
  await loginOn(page, 'Иван Петров');
  await expect(page.getByTestId('display-theme-contrast')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('display-scale-value')).toHaveText('115 %');

  await page.keyboard.press('Control+Digit0');
  await expect(html(page)).toHaveAttribute('data-scale', '100');
  await page.getByTestId('display-theme-day').click();
  await expect(html(page)).toHaveAttribute('data-theme', 'day');
});

test('print: Load Plan, SOF and OGV drop the rail and the controls and print in the day palette at 100 %', async ({
  page,
  db,
  login,
}) => {
  await seedKavkazDemo(db);
  await login('Иван Петров');
  await page.getByTestId('display-theme-night').click();
  await page.getByTestId('display-scale-up').click();
  await expect(html(page)).toHaveAttribute('data-scale', '115');

  for (const screen of SCREENS) {
    await page.getByTestId(`nav-${screen}`).click();
    await expect(page.getByTestId('page-print')).toBeVisible();

    await page.emulateMedia({ media: 'print' });
    await expect(page.locator('.rail')).toBeHidden();
    await expect(page.getByTestId('page-print')).toBeHidden();
    await expect(page.locator('.page-title')).toBeVisible();
    const printed = await bodyColours(page);
    expect(printed.zoom, `${screen}: print ignores the UI scale`).toBe('1');
    expect(printed.color, `${screen}: print takes the day ink`).toBe('rgb(13, 22, 32)');
    expect(luminanceOf(printed.background), `${screen}: print is on white`).toBeGreaterThan(0.95);
    await evidence(page, `print-${screen}`);
    if (EVIDENCE) await page.pdf({ path: join(EVIDENCE, `print-${screen}.pdf`), format: 'A4', landscape: true, printBackground: true });

    await page.emulateMedia({ media: 'screen' });
    await expect(page.locator('.rail')).toBeVisible();
  }
});
