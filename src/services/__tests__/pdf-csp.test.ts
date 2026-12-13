import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// The PDF is generated inside the webview under the strict CSP of tauri.conf.json (ADR 0004):
// `script-src 'self'` forbids eval / new Function, `connect-src` is IPC only, no remote font.
// ADR 0009 picks pdf-lib + @pdf-lib/fontkit for that reason; this gate keeps the choice honest.
// fileURLToPath, not `.pathname`: on Windows the pathname is `/D:/…` and joins to `D:\\D:\\…`.
const root = fileURLToPath(new URL('../../../', import.meta.url));

function jsFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return jsFiles(path);
    return /\.(m?js)$/.test(name) ? [path] : [];
  });
}

const DYNAMIC_CODE = /(?<![.\w$])eval\s*\(|new\s+Function\s*\(/;

describe('PDF generation fits the strict CSP (ADR 0009)', () => {
  it.each([
    ['pdf-lib (ES build)', 'node_modules/pdf-lib/es'],
    ['@pdf-lib/fontkit (ES build)', 'node_modules/@pdf-lib/fontkit/dist/fontkit.es.js'],
    ['pako (pdf-lib deflate)', 'node_modules/pako/lib'],
  ])('%s has no eval and no new Function', (_, rel) => {
    const path = join(root, rel);
    const files = statSync(path).isDirectory() ? jsFiles(path) : [path];
    expect(files.length).toBeGreaterThan(0);
    expect(files.filter((f) => DYNAMIC_CODE.test(readFileSync(f, 'utf8'))).map((f) => f.slice(root.length))).toEqual([]);
  });

  it('the font is the embedded local IBM Plex, imported inline — no URL, no fetch', () => {
    const src = readFileSync(join(root, 'src/services/documents/fonts.ts'), 'utf8');
    const imports = [...src.matchAll(/from '([^']+)'/g)].map((m) => m[1]);
    expect(imports).toEqual([
      '../../assets/fonts/IBMPlexSans-Regular.woff?inline',
      '../../assets/fonts/IBMPlexSans-SemiBold.woff?inline',
    ]);
    expect(src).not.toMatch(/fetch\(|https?:\/\//);
    for (const f of ['IBMPlexSans-Regular.woff', 'IBMPlexSans-SemiBold.woff', 'OFL-IBM-Plex.txt']) {
      expect(statSync(join(root, 'src/assets/fonts', f)).size).toBeGreaterThan(1000);
    }
  });
});
