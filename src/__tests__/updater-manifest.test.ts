import { createHash, generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildManifest, decodePublicKey, signedAssets, verifySignature } from '../../scripts/updater-manifest.mjs';

// latest.json of a release (S-25, ADR-0016): every bundle is checked against the public key of
// tauri.conf.json before it is announced, every platform needs one signed bundle.
const root = new URL('../../', import.meta.url);
const conf = JSON.parse(readFileSync(new URL('src-tauri/tauri.conf.json', root), 'utf8')) as {
  plugins: { updater: { pubkey: string } };
};
const PROJECT_KEY = conf.plugins.updater.pubkey;
const fixture = (f: string) => readFileSync(new URL(`src/__tests__/fixtures/updater/${f}`, root));

/** A minisign key pair in the encoding of the Tauri CLI (base64 of the key file text). */
function keyPair(keyIdHex = '0102030405060708') {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const raw = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32);
  const keyId = Buffer.from(keyIdHex, 'hex');
  const pubText = `untrusted comment: minisign public key: ${keyIdHex.toUpperCase()}\n${Buffer.concat([Buffer.from('Ed'), keyId, raw]).toString('base64')}\n`;
  return { pubkey: Buffer.from(pubText).toString('base64'), privateKey, keyId };
}

function signFile(pair: { privateKey: KeyObject; keyId: Buffer }, data: Buffer, comment = 'timestamp:1\tfile:x', alg: 'ED' | 'Ed' = 'ED') {
  const message = alg === 'ED' ? createHash('blake2b512').update(data).digest() : data;
  const sig = sign(null, message, pair.privateKey);
  const global = sign(null, Buffer.concat([sig, Buffer.from(comment)]), pair.privateKey);
  const text = [
    'untrusted comment: signature from tauri secret key',
    Buffer.concat([Buffer.from(alg), pair.keyId, sig]).toString('base64'),
    `trusted comment: ${comment}`,
    global.toString('base64'),
  ].join('\n');
  return Buffer.from(`${text}\n`).toString('base64');
}

describe('updater signatures', () => {
  it('given the probe signed by `tauri signer sign` with the project key, when verified with the pubkey of tauri.conf.json, then it verifies', () => {
    const comment = verifySignature(PROJECT_KEY, fixture('probe.txt.sig').toString('utf8'), fixture('probe.txt'));
    expect(comment).toMatch(/^timestamp:\d+\tfile:probe\.txt$/);
    // minisign stores the key id little-endian; the comment of the key file prints it big-endian.
    expect(Buffer.from(decodePublicKey(PROJECT_KEY).keyId).reverse().toString('hex').toUpperCase()).toBe('D44EFA72AA062047');
  });

  it('given a changed file, when verified, then it is refused', () => {
    expect(() => verifySignature(PROJECT_KEY, fixture('probe.txt.sig').toString('utf8'), Buffer.from('hellO\n'))).toThrow(
      'signature does not match the file',
    );
  });

  it('given a bundle signed with another key, when verified with the project key, then it is refused by key id', () => {
    const other = keyPair();
    expect(() => verifySignature(PROJECT_KEY, signFile(other, Buffer.from('x')), Buffer.from('x'))).toThrow('signed with another key');
  });

  it('given the same key id but another secret, when verified, then the signature does not match', () => {
    const real = keyPair('aabbccddeeff0011');
    const forged = { ...keyPair('aabbccddeeff0011'), keyId: real.keyId };
    expect(() => verifySignature(real.pubkey, signFile(forged, Buffer.from('x')), Buffer.from('x'))).toThrow(
      'signature does not match the file',
    );
  });

  it('given a trusted comment changed after signing, when verified, then it is refused', () => {
    const pair = keyPair();
    const sigText = Buffer.from(signFile(pair, Buffer.from('x'), 'version:0.3.0'), 'base64').toString('utf8');
    const tampered = Buffer.from(sigText.replace('version:0.3.0', 'version:9.9.9')).toString('base64');
    expect(() => verifySignature(pair.pubkey, tampered, Buffer.from('x'))).toThrow('trusted comment does not verify');
  });

  it('given a legacy non-prehashed signature, when verified, then it verifies too; an unknown algorithm is refused', () => {
    const pair = keyPair();
    expect(verifySignature(pair.pubkey, signFile(pair, Buffer.from('abc'), 'c', 'Ed'), Buffer.from('abc'))).toBe('c');
    const text = Buffer.from(signFile(pair, Buffer.from('abc')), 'base64').toString('utf8').split('\n');
    const raw = Buffer.from(text[1]!, 'base64');
    raw.write('XX', 0);
    text[1] = raw.toString('base64');
    expect(() => verifySignature(pair.pubkey, Buffer.from(text.join('\n')).toString('base64'), Buffer.from('abc'))).toThrow(
      'unknown signature algorithm XX',
    );
  });

  it('given something that is not a minisign key or signature, when decoded, then it is refused', () => {
    expect(() => decodePublicKey(Buffer.from('untrusted comment: x\nAAAA\n').toString('base64'))).toThrow('not a minisign Ed25519 public key');
    expect(() => verifySignature(PROJECT_KEY, Buffer.from('a\nAAAA\n').toString('base64'), Buffer.from('x'))).toThrow(
      'not a minisign signature',
    );
  });
});

describe('latest.json', () => {
  const BASE = 'https://github.com/k0zl0v/VesselAssistant/releases/download/v0.3.0';
  const assets = [
    { name: 'VesselAssistant_0.3.0_darwin_aarch64.app.tar.gz', signature: 'SIG-MAC' },
    { name: 'VesselAssistant_0.3.0_windows_x64-setup.exe', signature: 'SIG-NSIS' },
    { name: 'VesselAssistant_0.3.0_windows_x64_en-US.msi', signature: 'SIG-MSI' },
  ];

  it('S-25: given the signed bundles of v0.3.0, when the manifest is built, then each platform and installer points at its bundle of the tagged release', () => {
    const manifest = buildManifest({ version: '0.3.0', notes: 'Notes', pubDate: '2027-01-10T09:00:00Z', baseUrl: `${BASE}/`, assets });
    expect(manifest).toEqual({
      version: '0.3.0',
      notes: 'Notes',
      pub_date: '2027-01-10T09:00:00Z',
      platforms: {
        'darwin-aarch64-app': { signature: 'SIG-MAC', url: `${BASE}/VesselAssistant_0.3.0_darwin_aarch64.app.tar.gz` },
        'darwin-aarch64': { signature: 'SIG-MAC', url: `${BASE}/VesselAssistant_0.3.0_darwin_aarch64.app.tar.gz` },
        'windows-x86_64-nsis': { signature: 'SIG-NSIS', url: `${BASE}/VesselAssistant_0.3.0_windows_x64-setup.exe` },
        'windows-x86_64': { signature: 'SIG-NSIS', url: `${BASE}/VesselAssistant_0.3.0_windows_x64-setup.exe` },
        'windows-x86_64-msi': { signature: 'SIG-MSI', url: `${BASE}/VesselAssistant_0.3.0_windows_x64_en-US.msi` },
      },
    });
  });

  it('given a missing platform or two candidates, when the manifest is built, then it fails and names the platform', () => {
    const base = { version: '0.3.0', notes: '', pubDate: 'x', baseUrl: BASE };
    expect(() => buildManifest({ ...base, assets: assets.slice(1) })).toThrow('darwin-aarch64-app: expected one signed bundle, found none');
    expect(() =>
      buildManifest({ ...base, assets: [...assets, { name: 'VesselAssistant_0.3.0_windows_x64-offline-setup.exe', signature: 'x' }] }),
    ).not.toThrow();
    expect(() =>
      buildManifest({ ...base, assets: [...assets, { name: 'Other_0.3.0_windows_x64-setup.exe', signature: 'x' }] }),
    ).toThrow('windows-x86_64-nsis: expected one signed bundle, found VesselAssistant_0.3.0_windows_x64-setup.exe, Other_0.3.0_windows_x64-setup.exe');
  });
});

describe('latest.json of one platform', () => {
  it('given only the macOS bundle and --only darwin-aarch64-app, when built, then the manifest names macOS alone; an unknown platform fails', () => {
    const base = { version: '0.0.2', notes: '', pubDate: 'x', baseUrl: 'http://127.0.0.1:8765' };
    const mac = [{ name: 'VesselAssistant_0.0.2_darwin_aarch64.app.tar.gz', signature: 'S' }];
    expect(Object.keys(buildManifest({ ...base, assets: mac, only: 'darwin-aarch64-app' }).platforms)).toEqual([
      'darwin-aarch64-app',
      'darwin-aarch64',
    ]);
    expect(() => buildManifest({ ...base, assets: mac, only: 'linux-x86_64' })).toThrow('unknown platform linux-x86_64');
  });
});

describe('signedAssets over a release folder', () => {
  let dir = '';
  afterEach(() => dir && rmSync(dir, { recursive: true, force: true }));

  it('given every .sig verifying, when read, then the signed bundles come back; a bad or orphan .sig stops the release', () => {
    dir = mkdtempSync(join(tmpdir(), 'va-manifest-'));
    const pair = keyPair();
    writeFileSync(join(dir, 'a.app.tar.gz'), 'A');
    writeFileSync(join(dir, 'a.app.tar.gz.sig'), signFile(pair, Buffer.from('A')));
    writeFileSync(join(dir, 'SHA256SUMS'), 'x');
    expect(signedAssets(dir, pair.pubkey)).toEqual([{ name: 'a.app.tar.gz', signature: readFileSync(join(dir, 'a.app.tar.gz.sig'), 'utf8').trim() }]);

    writeFileSync(join(dir, 'b.exe'), 'B');
    writeFileSync(join(dir, 'b.exe.sig'), signFile(pair, Buffer.from('not B')));
    expect(() => signedAssets(dir, pair.pubkey)).toThrow('b.exe: signature does not match the file');

    rmSync(join(dir, 'b.exe'));
    expect(() => signedAssets(dir, pair.pubkey)).toThrow('b.exe.sig: the bundle b.exe is missing');
  });
});
