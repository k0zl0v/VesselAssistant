import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Static gate on the webview's security surface (ADR 0004). The runtime half — the CSP
// actually blocking an inline script and the fs scope refusing an unpicked path on the
// real Tauri host — lives in e2e-smoke/specs/smoke.spec.ts (Windows CI).
const root = new URL('../../', import.meta.url);
const readJson = <T>(f: string): T => JSON.parse(readFileSync(new URL(f, root), 'utf8')) as T;

type Csp = Record<string, string | string[]>;
type ScopeEntry = { path: string };
type Permission = string | { identifier: string; allow?: ScopeEntry[]; deny?: ScopeEntry[] };

const conf = readJson<{ app: { security: { csp: Csp | string | null } } }>('src-tauri/tauri.conf.json');
const capability = readJson<{ permissions: Permission[] }>('src-tauri/capabilities/default.json');

const ids = capability.permissions.map((p) => (typeof p === 'string' ? p : p.identifier));
const scoped = (id: string): string[] => {
  const p = capability.permissions.find((x) => typeof x !== 'string' && x.identifier === id);
  return p && typeof p !== 'string' ? (p.allow ?? []).map((e) => e.path) : [];
};
const sources = (csp: Csp, directive: string): string[] => {
  const v = csp[directive];
  return v === undefined ? [] : (Array.isArray(v) ? v : v.split(/\s+/)).filter(Boolean);
};

describe('CSP (tauri.conf.json app.security.csp)', () => {
  const csp = conf.app.security.csp;

  it('is set as a directive object, not null', () => {
    expect(csp).not.toBeNull();
    expect(typeof csp).toBe('object');
  });

  it('loads scripts only from the bundle: no inline, no eval, no remote host', () => {
    const c = csp as Csp;
    expect(sources(c, 'default-src')).toEqual(["'self'"]);
    expect(sources(c, 'script-src')).toEqual(["'self'"]);
    expect(sources(c, 'object-src')).toEqual(["'none'"]);
    expect(sources(c, 'base-uri')).toEqual(["'none'"]);
  });

  it('names no remote origin and no wildcard in any directive', () => {
    for (const [directive, value] of Object.entries(csp as Csp)) {
      for (const src of Array.isArray(value) ? value : value.split(/\s+/)) {
        expect(src, directive).not.toMatch(/\*|unsafe-eval|unsafe-inline|^https?:\/\/(?!ipc\.localhost$)/);
      }
    }
  });

  it('lets the webview reach Tauri IPC', () => {
    expect(sources(csp as Csp, 'connect-src')).toEqual(expect.arrayContaining(['ipc:', 'http://ipc.localhost']));
  });
});

describe('capabilities/default.json', () => {
  it('grants no static fs scope outside $APPDATA/backups (user files come through plugin-dialog)', () => {
    for (const p of capability.permissions) {
      if (typeof p === 'string' || !p.identifier.startsWith('fs:')) continue;
      for (const path of (p.allow ?? []).map((e) => e.path)) {
        expect(path, p.identifier).toMatch(/^\$APPDATA\/backups(\/\*\*)?$/);
      }
    }
  });

  it('keeps the commands the dialog-picked files need, without a static scope', () => {
    for (const id of ['fs:allow-write-file', 'fs:allow-read-file', 'fs:allow-write-text-file', 'fs:allow-read-text-file']) {
      expect(ids, id).toContain(id);
    }
    expect(scoped('fs:allow-write-file')).toEqual([]);
    expect(scoped('fs:allow-read-file')).toEqual([]);
  });

  it('opener grants reveal-item-in-dir only', () => {
    expect(ids.filter((id) => id.startsWith('opener:'))).toEqual(['opener:allow-reveal-item-in-dir']);
  });

  it('dialog grants open and save once each, no default set on top', () => {
    expect(ids.filter((id) => id.startsWith('dialog:')).sort()).toEqual(['dialog:allow-open', 'dialog:allow-save']);
  });

  it('lists no permission twice', () => {
    expect(new Set(ids).size).toBe(ids.length);
  });
});
