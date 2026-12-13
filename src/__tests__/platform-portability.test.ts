import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Differences between a macOS laptop and the CI runners (ubuntu-latest, windows-2022) that a local
// `npm run verify` cannot reproduce by itself. Each check turns one of them into a red test on
// any OS. Background — CLAUDE.md § «Перед push в main».
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

function trackedFiles(): string[] {
  return execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean);
}

describe('platform portability (macOS locally, Linux and Windows in CI)', () => {
  it('every relative import names the file with its exact case (APFS ignores case, ext4 on the CI runner does not)', () => {
    const sources = trackedFiles().filter((f) => /^(src|e2e|e2e-smoke)\/.*\.(ts|tsx)$/.test(f) && existsSync(join(root, f)));
    const spec = /(?:import|export)\s[^'"]*?from\s+['"](\.{1,2}\/[^'"]+)['"]|import\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*\)|vi\.mock\(\s*['"](\.{1,2}\/[^'"]+)['"]/g;
    const exactCase = (abs: string): boolean => {
      // `sep`: on Windows `relative` answers with backslashes.
      const rel = relative(root, abs).split(sep);
      let dir = root;
      for (const part of rel) {
        if (!readdirSync(dir).includes(part)) return false;
        dir = join(dir, part);
      }
      return true;
    };
    const candidates = (base: string): string[] =>
      ['', '.ts', '.tsx', '.js', '.mjs', '/index.ts', '/index.tsx'].map((ext) => base + ext);
    const wrong: string[] = [];
    for (const file of sources) {
      const text = readFileSync(join(root, file), 'utf8');
      for (const m of text.matchAll(spec)) {
        const target = (m[1] ?? m[2] ?? m[3])!.replace(/\?.*$/, '');
        const base = resolve(root, dirname(file), target);
        const hit = candidates(base).find((c) => existsSync(c) && statSync(c).isFile());
        if (!hit) continue; // a virtual or generated module; tsc reports a real missing file
        if (!exactCase(hit)) wrong.push(`${file}: '${target}' differs in case from the file on disk`);
      }
    }
    expect(wrong).toEqual([]);
  });

  it('no platform-specific package in package-lock.json beyond the known optional binaries', () => {
    // npm installs only the os/cpu variant of the machine that runs `npm ci`. A new package of this
    // kind works on the Mac that added it and can be absent or different on the Linux runner, so
    // each family is admitted here by name after it has been seen green in CI.
    const KNOWN = [/^@esbuild\//, /^@rollup\/rollup-/, /^@tauri-apps\/cli-/, /^fsevents$/];
    const lock = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8')) as {
      packages: Record<string, { os?: string[]; cpu?: string[]; optional?: boolean }>;
    };
    const unknown: string[] = [];
    for (const [path, pkg] of Object.entries(lock.packages)) {
      if (!pkg.os && !pkg.cpu) continue;
      const name = path.replace(/^.*node_modules\//, '');
      if (!pkg.optional) unknown.push(`${name}: platform-restricted (${pkg.os ?? pkg.cpu}) but not optional`);
      else if (!KNOWN.some((re) => re.test(name))) unknown.push(`${name}: new platform-specific package (${pkg.os ?? ''} ${pkg.cpu ?? ''})`);
    }
    expect(unknown).toEqual([]);
  });

  it('tracked text files are stored with LF (CRLF in the index reaches Linux verbatim)', () => {
    // `git ls-files --eol` prints "i/<index eol> w/<worktree eol> attr/... <path>".
    const ALLOWED_CRLF = new Set(['src/assets/fonts/OFL-IBM-Plex.txt']); // the upstream licence text as shipped
    const crlf = execFileSync('git', ['ls-files', '--eol'], { cwd: root, encoding: 'utf8' })
      .split('\n')
      .filter((line) => /^i\/(crlf|mixed)\s/.test(line))
      .map((line) => line.split('\t').pop()!)
      .filter((path) => !ALLOWED_CRLF.has(path));
    expect(crlf).toEqual([]);
  });
});
