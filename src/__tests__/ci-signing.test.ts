import { describe, expect, it } from 'vitest';
import { githubEnvBlock, planSigning } from '../../scripts/ci-signing.mjs';

// Conditional code signing of release.yml (PROJ-0021/09, ADR-0016): without the secrets the build
// is the unsigned build of v0.2.0; a complete set signs; half a set stops the build.
const TEMP = '/runner/temp';
const WS = '/work/VesselAssistant';
const UPDATER = { TAURI_SIGNING_PRIVATE_KEY: 'key', TAURI_SIGNING_PRIVATE_KEY_PASSWORD: 'pw' };
const APPLE = { APPLE_CERTIFICATE: 'cGEx', APPLE_CERTIFICATE_PASSWORD: 'p12pw', APPLE_SIGNING_IDENTITY: 'Developer ID Application: A (TEAM1)' };
const NOTARY = { APPLE_API_ISSUER: 'issuer-uuid', APPLE_API_KEY: 'ABC123', APPLE_API_KEY_P8: '-----BEGIN PRIVATE KEY-----\nMIG\n-----END PRIVATE KEY-----' };
const ESIGNER = { ES_USERNAME: 'u', ES_PASSWORD: 'p', ES_CREDENTIAL_ID: 'c', ES_TOTP_SECRET: 't' };
const plan = (platform: string, env: Record<string, string>, release = true) =>
  planSigning({ platform, env, tempDir: TEMP, workspace: WS, release });

describe('release signing plan', () => {
  it('given no signing secrets (absent secrets are empty strings), when planned, then the build is unsigned and nothing is exported or added', () => {
    const empty = { ...UPDATER, APPLE_CERTIFICATE: '', APPLE_CERTIFICATE_PASSWORD: '', APPLE_SIGNING_IDENTITY: '', ES_USERNAME: ' ' };
    for (const platform of ['macos', 'windows']) {
      expect(plan(platform, empty)).toMatchObject({ signed: false, notarized: false, exportEnv: {}, files: [], configs: [] });
    }
  });

  it('given the three Developer ID secrets and the App Store Connect key, when planned for macOS, then tauri gets the identity and the .p8 path', () => {
    const p = plan('macos', { ...UPDATER, ...APPLE, ...NOTARY });
    expect(p.signed).toBe(true);
    expect(p.notarized).toBe(true);
    expect(p.exportEnv).toEqual({
      ...APPLE,
      APPLE_API_ISSUER: 'issuer-uuid',
      APPLE_API_KEY: 'ABC123',
      APPLE_API_KEY_PATH: '/runner/temp/AuthKey_ABC123.p8',
    });
    expect(p.files).toEqual([{ path: '/runner/temp/AuthKey_ABC123.p8', content: `${NOTARY.APPLE_API_KEY_P8}\n` }]);
    expect(p.configs).toEqual([]);
  });

  it('given the certificate without the notarisation key, when planned, then it signs and says Gatekeeper still blocks', () => {
    const p = plan('macos', { ...UPDATER, ...APPLE });
    expect(p).toMatchObject({ signed: true, notarized: false });
    expect(p.notes.join()).toContain('not notarised');
    expect(p.exportEnv).toEqual(APPLE);
  });

  it.each([
    [{ APPLE_CERTIFICATE: 'x' }, 'macOS signing: APPLE_CERTIFICATE set but APPLE_CERTIFICATE_PASSWORD, APPLE_SIGNING_IDENTITY missing'],
    [{ ...APPLE, APPLE_API_ISSUER: 'i' }, 'macOS notarisation: APPLE_API_ISSUER set but APPLE_API_KEY, APPLE_API_KEY_P8 missing'],
    [NOTARY, 'macOS notarisation: the APPLE_API_* key is set but no Developer ID certificate'],
  ])('given a half-filled macOS set %o, when planned, then the build stops with the names', (env, message) => {
    expect(() => plan('macos', { ...UPDATER, ...env })).toThrow(message);
  });

  it('given the four eSigner secrets, when planned for Windows, then a signCommand config calls scripts/sign-windows.ps1 for every file', () => {
    const p = plan('windows', { ...UPDATER, ...ESIGNER });
    expect(p.signed).toBe(true);
    expect(p.exportEnv).toEqual(ESIGNER);
    expect(p.configs).toEqual(['/runner/temp/tauri.windows-sign.conf.json']);
    expect(JSON.parse(p.files[0]!.content)).toEqual({
      bundle: {
        windows: {
          signCommand: {
            cmd: 'pwsh',
            args: ['-NoProfile', '-NonInteractive', '-File', '/work/VesselAssistant/scripts/sign-windows.ps1', '%1'],
          },
        },
      },
    });
  });

  it('given three of the four eSigner secrets, when planned, then the build stops naming the missing one', () => {
    expect(() => plan('windows', { ...UPDATER, ...ESIGNER, ES_TOTP_SECRET: '' })).toThrow(
      'Windows signing: ES_USERNAME, ES_PASSWORD, ES_CREDENTIAL_ID set but ES_TOTP_SECRET missing',
    );
  });

  it('given no updater key, when a release is planned, then it stops; a manual build goes on without update packages', () => {
    expect(() => plan('macos', {})).toThrow('TAURI_SIGNING_PRIVATE_KEY is not set');
    const manual = plan('windows', {}, false);
    expect(manual.configs).toEqual(['/runner/temp/tauri.no-updater.conf.json']);
    expect(JSON.parse(manual.files[0]!.content)).toEqual({ bundle: { createUpdaterArtifacts: false } });
    expect(manual.signed).toBe(false);
  });

  it('given an unknown platform, when planned, then it fails', () => {
    expect(() => plan('linux', UPDATER)).toThrow('unknown platform linux');
  });
});

describe('$GITHUB_ENV blocks', () => {
  it('given a multi-line value, when written, then each variable is a heredoc with its own delimiter', () => {
    const block = githubEnvBlock({ A: 'one', B: 'line 1\nline 2' });
    const m = block.match(/^A<<(EOF_[0-9a-f]{16})\none\n\1\nB<<(EOF_[0-9a-f]{16})\nline 1\nline 2\n\2\n$/);
    expect(m).not.toBeNull();
    expect(m![1]).not.toBe(m![2]);
    expect(githubEnvBlock({})).toBe('');
  });
});
