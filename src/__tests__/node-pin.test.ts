import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// One Node major for local runs and CI: better-sqlite3 is a native module compiled for the
// Node ABI that ran `npm ci`, so a different major fails every DB test with
// NODE_MODULE_VERSION mismatch. .nvmrc is the source (CI reads it via node-version-file).
const root = new URL('../../', import.meta.url);
const read = (f: string): string => readFileSync(new URL(f, root), 'utf8');
const pinned = read('.nvmrc').trim();

describe('Node version pin', () => {
  it('.nvmrc names a single major', () => {
    expect(pinned).toMatch(/^\d+$/);
  });

  it('mise.toml and package.json engines agree with .nvmrc', () => {
    expect(read('mise.toml')).toMatch(new RegExp(`^node = "${pinned}"$`, 'm'));
    const engines = (JSON.parse(read('package.json')) as { engines?: { node?: string } }).engines;
    expect(engines?.node).toBe(`>=${pinned} <${Number(pinned) + 1}`);
  });

  it('the running Node is the pinned major (run `npm rebuild better-sqlite3` after switching)', () => {
    expect(process.versions.node.split('.')[0]).toBe(pinned);
  });
});
