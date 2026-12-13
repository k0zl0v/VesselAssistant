import { readFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vitest/config';

/**
 * `vite build` turns `font.woff?inline` into a base64 data URL; Vitest serves the bare path instead.
 * This plugin gives the tests the same data URL, so the PDF tests run the production font path
 * (`src/services/documents/fonts.ts`).
 */
const inlineFonts: Plugin = {
  name: 'inline-fonts-for-tests',
  enforce: 'pre',
  load(id) {
    if (!/\.woff\?inline$/.test(id)) return null;
    const file = id.replace(/\?inline$/, '');
    return `export default ${JSON.stringify(`data:font/woff;base64,${readFileSync(file).toString('base64')}`)};`;
  },
};

export default defineConfig({
  plugins: [inlineFonts],
  test: {
    include: ['src/**/*.test.{ts,tsx}', 'e2e/tauri-bridge/**/*.test.ts'],
    environment: 'node',
    setupFiles: ['src/test-setup.ts'],
    coverage: {
      reporter: ['text', 'html'],
      include: ['src/calc/**/*.ts'],
      exclude: ['src/calc/**/__tests__/**'],
    },
  },
});
