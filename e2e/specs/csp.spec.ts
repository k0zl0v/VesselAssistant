import { ru } from '../../src/i18n/ru';
import { expect, test } from '../fixtures';

// The bundle runs under the CSP of src-tauri/tauri.conf.json (served by vite preview, see
// vite.config.ts); the same check against the real Tauri host is step 6 of the Windows smoke.
test('the UI renders under the Tauri CSP and an injected inline script is refused', async ({ page, pageErrors }) => {
  const response = await page.goto('/');
  expect(response?.headers()['content-security-policy']).toContain("script-src 'self'");
  await expect(page.getByRole('heading', { name: ru['session.title'] })).toBeVisible();

  const outcome = await page.evaluate(
    () =>
      new Promise<{ ran: boolean; violated: string | null }>((resolve) => {
        let violated: string | null = null;
        document.addEventListener('securitypolicyviolation', (e) => {
          violated = e.effectiveDirective;
        });
        const s = document.createElement('script');
        s.textContent = 'window.__cspInlineRan = true;';
        document.body.appendChild(s);
        setTimeout(() => {
          const ran = (window as unknown as { __cspInlineRan?: boolean }).__cspInlineRan === true;
          resolve({ ran, violated });
        }, 200);
      }),
  );
  expect(outcome).toEqual({ ran: false, violated: 'script-src-elem' });

  // The fixture turns every CSP console error into a failure; this one is the expected one.
  const csp = pageErrors.filter((e) => e.message.includes('Content Security Policy'));
  expect(csp).toHaveLength(1);
  pageErrors.splice(pageErrors.indexOf(csp[0]), 1);
});
