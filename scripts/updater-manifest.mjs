#!/usr/bin/env node
// latest.json for tauri-plugin-updater from the signed bundles of a release (PROJ-0021/09, ADR-0016).
//
//   node scripts/updater-manifest.mjs --dir <assets> --version X.Y.Z --base-url <url> \
//        [--notes-file notes.md] [--pub-date ISO] [--out latest.json] [--only darwin-aarch64-app]
//
// Every `<file>.sig` in --dir is checked against `<file>` with the public key of
// src-tauri/tauri.conf.json (`plugins.updater.pubkey`) before it goes into the manifest: a bundle
// signed with another key, or changed after signing, stops the release instead of reaching the
// testers as an update they cannot install. Each platform must have its signed bundle.
//
// The release workflow (`publish` job) runs it once over all assets of the draft, so the three
// parallel builds never race on one latest.json.
import { createHash, createPublicKey, verify } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Manifest keys per platform and the bundle each one takes. `<os>-<arch>-<installer>` is read
 * first by tauri-plugin-updater 2.x (the bundle type is baked into the binary), `<os>-<arch>` is
 * the fallback. Windows updates NSIS installs with the NSIS installer and MSI installs with the
 * MSI; the offline NSIS installer carries no updater artifacts (tauri.windows-offline.conf.json).
 */
export const PLATFORMS = [
  { keys: ['darwin-aarch64-app', 'darwin-aarch64'], matches: (name) => /_darwin_aarch64\.app\.tar\.gz$/.test(name) },
  {
    keys: ['windows-x86_64-nsis', 'windows-x86_64'],
    matches: (name) => /_windows_x64-setup\.exe$/.test(name) && !name.includes('-offline'),
  },
  { keys: ['windows-x86_64-msi'], matches: (name) => /_windows_x64(_[a-z]{2}-[A-Z]{2})?\.msi$/.test(name) },
];

const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');

function ed25519Key(raw) {
  return createPublicKey({ key: Buffer.concat([ED25519_SPKI_PREFIX, raw]), format: 'der', type: 'spki' });
}

/** `plugins.updater.pubkey`: base64 of the minisign public key file. */
export function decodePublicKey(pubkeyB64) {
  const lines = Buffer.from(pubkeyB64, 'base64').toString('utf8').trim().split('\n');
  const raw = Buffer.from(lines[1] ?? '', 'base64');
  if (raw.length !== 42 || raw.subarray(0, 2).toString() !== 'Ed') throw new Error('not a minisign Ed25519 public key');
  return { keyId: raw.subarray(2, 10), key: raw.subarray(10) };
}

/**
 * Verifies a Tauri `.sig` (base64 of a minisign signature file) over `data`. Returns the trusted
 * comment; throws when the key id, the signature or the trusted comment does not verify.
 */
export function verifySignature(pubkeyB64, sigB64, data) {
  const { keyId, key } = decodePublicKey(pubkeyB64);
  const lines = Buffer.from(sigB64.trim(), 'base64').toString('utf8').trim().split('\n');
  const sig = Buffer.from(lines[1] ?? '', 'base64');
  const comment = (lines[2] ?? '').replace(/^trusted comment: /, '');
  const global = Buffer.from(lines[3] ?? '', 'base64');
  if (sig.length !== 74) throw new Error('not a minisign signature');
  const alg = sig.subarray(0, 2).toString();
  if (!sig.subarray(2, 10).equals(keyId)) throw new Error('signed with another key');
  const signed = alg === 'ED' ? createHash('blake2b512').update(data).digest() : alg === 'Ed' ? data : null;
  if (!signed) throw new Error(`unknown signature algorithm ${alg}`);
  const pk = ed25519Key(key);
  if (!verify(null, signed, pk, sig.subarray(10))) throw new Error('signature does not match the file');
  if (!verify(null, Buffer.concat([sig.subarray(10), Buffer.from(comment, 'utf8')]), pk, global)) {
    throw new Error('trusted comment does not verify');
  }
  return comment;
}

/**
 * `assets`: `{ name, signature }` of every signed bundle. Returns the latest.json object; throws
 * when a platform has no signed bundle or more than one. `only` (the first key of a platform)
 * limits the manifest to that platform — `scripts/updater-e2e.sh` builds one bundle.
 */
export function buildManifest({ version, notes, pubDate, baseUrl, assets, only }) {
  const platforms = {};
  const wanted = PLATFORMS.filter((p) => !only || p.keys[0] === only);
  if (wanted.length === 0) throw new Error(`unknown platform ${only}`);
  for (const platform of wanted) {
    const found = assets.filter((a) => platform.matches(a.name));
    if (found.length !== 1) {
      throw new Error(`${platform.keys[0]}: expected one signed bundle, found ${found.map((a) => a.name).join(', ') || 'none'}`);
    }
    const [asset] = found;
    for (const key of platform.keys) {
      platforms[key] = { signature: asset.signature, url: `${baseUrl.replace(/\/$/, '')}/${encodeURIComponent(asset.name)}` };
    }
  }
  return { version, notes, pub_date: pubDate, platforms };
}

/** Reads `dir`, verifies every `.sig` against its bundle with `pubkey`, returns the signed assets. */
export function signedAssets(dir, pubkey) {
  const names = readdirSync(dir);
  return names
    .filter((n) => n.endsWith('.sig'))
    .map((sigName) => {
      const name = sigName.slice(0, -'.sig'.length);
      if (!names.includes(name)) throw new Error(`${sigName}: the bundle ${name} is missing`);
      const signature = readFileSync(join(dir, sigName), 'utf8').trim();
      try {
        verifySignature(pubkey, signature, readFileSync(join(dir, name)));
      } catch (e) {
        throw new Error(`${name}: ${e.message}`);
      }
      return { name, signature };
    });
}

function arg(args, name, fallback) {
  const i = args.indexOf(`--${name}`);
  if (i >= 0 && args[i + 1] !== undefined) return args[i + 1];
  if (fallback !== undefined) return fallback;
  throw new Error(`--${name} is required`);
}

function main(args) {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const conf = JSON.parse(readFileSync(join(root, 'src-tauri/tauri.conf.json'), 'utf8'));
  const pubkey = arg(args, 'pubkey', conf.plugins?.updater?.pubkey);
  const notesFile = arg(args, 'notes-file', '');
  const manifest = buildManifest({
    version: arg(args, 'version'),
    notes: notesFile ? readFileSync(notesFile, 'utf8').trim() : '',
    pubDate: arg(args, 'pub-date', new Date().toISOString().replace(/\.\d{3}Z$/, 'Z')),
    baseUrl: arg(args, 'base-url'),
    assets: signedAssets(arg(args, 'dir'), pubkey),
    only: arg(args, 'only', '') || undefined,
  });
  const text = `${JSON.stringify(manifest, null, 2)}\n`;
  const out = arg(args, 'out', '');
  if (out) writeFileSync(out, text);
  else process.stdout.write(text);
  for (const [key, entry] of Object.entries(manifest.platforms)) console.error(`${key}: ${entry.url}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    main(process.argv.slice(2));
  } catch (e) {
    console.error(`updater-manifest: ${e.message}`);
    process.exit(1);
  }
}
