import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Static gate on the updater (S-23, ADR-0016): where the app looks for updates, which key it
// trusts, what the webview may call, and that only the online builds carry updater artifacts.
const root = new URL('../../', import.meta.url);
const readJson = <T>(f: string): T => JSON.parse(readFileSync(new URL(f, root), 'utf8')) as T;

interface UpdaterConf {
  pubkey: string;
  endpoints: string[];
  dangerousInsecureTransportProtocol?: boolean;
  windows?: { installMode?: string };
}
const conf = readJson<{ bundle: { createUpdaterArtifacts?: boolean }; plugins?: { updater?: UpdaterConf } }>(
  'src-tauri/tauri.conf.json',
);
const offline = readJson<{ bundle: { createUpdaterArtifacts?: boolean } }>('src-tauri/tauri.windows-offline.conf.json');
const capability = readJson<{ permissions: (string | { identifier: string })[] }>('src-tauri/capabilities/default.json');
const ids = capability.permissions.map((p) => (typeof p === 'string' ? p : p.identifier));

describe('updater configuration (tauri.conf.json plugins.updater)', () => {
  const updater = conf.plugins?.updater;

  it('looks only at latest.json of the latest published GitHub release, over https', () => {
    expect(updater?.endpoints).toEqual(['https://github.com/k0zl0v/VesselAssistant/releases/latest/download/latest.json']);
    expect(updater?.dangerousInsecureTransportProtocol).toBeUndefined();
  });

  it('trusts the minisign public key of the project (key id D44EFA72AA062047), never a private key', () => {
    const text = Buffer.from(updater?.pubkey ?? '', 'base64').toString('utf8');
    expect(text).toMatch(/^untrusted comment: minisign public key: D44EFA72AA062047\nRW[A-Za-z0-9+/=]{54}\n?$/);
    expect(text).not.toMatch(/secret|encrypted/i);
  });

  it('installs on Windows with the passive installer: a progress bar, no questions', () => {
    expect(updater?.windows?.installMode).toBe('passive');
  });

  it('the online builds sign updater artifacts; the offline installer carries none', () => {
    expect(conf.bundle.createUpdaterArtifacts).toBe(true);
    expect(offline.bundle.createUpdaterArtifacts).toBe(false);
  });
});

describe('the update self-test stays out of every CI build', () => {
  it('no workflow builds with the update-selftest feature (scripts/updater-e2e.sh only)', () => {
    for (const wf of ['.github/workflows/release.yml', '.github/workflows/ci.yml']) {
      expect(readFileSync(new URL(wf, root), 'utf8'), wf).not.toContain('update-selftest');
    }
  });
});

describe('updater permissions (capabilities/default.json)', () => {
  it('grant the check and the one-step download-and-install, nothing else of the plugin', () => {
    expect(ids.filter((id) => id.startsWith('updater:')).sort()).toEqual([
      'updater:allow-check',
      'updater:allow-download-and-install',
    ]);
  });
});
