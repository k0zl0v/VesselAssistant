#!/usr/bin/env node
// Which signing a release build does, decided from the secrets that exist (PROJ-0021/09, ADR-0016).
//
//   node scripts/ci-signing.mjs <macos|windows> [--release]
//
// Runs in .github/workflows/release.yml before tauri-action. The secrets come in as environment
// variables of the step; an absent GitHub secret is an empty string. The script
//   - exports to $GITHUB_ENV only the variables of a complete set, so tauri-action never sees an
//     empty APPLE_CERTIFICATE (Tauri would try to import it) — no secrets, no variable, the build
//     stays unsigned exactly as before;
//   - writes the App Store Connect key (.p8) and the Windows signCommand config under $RUNNER_TEMP;
//   - prints to $GITHUB_OUTPUT `signed`, `notarized` and `args` (extra `--config` files for tauri build);
//   - fails on a half-filled set: a typo in a secret name must not ship an unsigned build silently.
// It never prints a secret value.
import { randomBytes } from 'node:crypto';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** Developer ID Application certificate (.p12 in base64), its password and the identity name. */
export const MAC_SIGNING = ['APPLE_CERTIFICATE', 'APPLE_CERTIFICATE_PASSWORD', 'APPLE_SIGNING_IDENTITY'];
/** App Store Connect API key for notarytool: issuer id, key id and the .p8 file content. */
export const MAC_NOTARY = ['APPLE_API_ISSUER', 'APPLE_API_KEY', 'APPLE_API_KEY_P8'];
/** SSL.com eSigner (cloud key of an IV/OV code signing certificate), CodeSignTool credentials. */
export const WIN_SIGNING = ['ES_USERNAME', 'ES_PASSWORD', 'ES_CREDENTIAL_ID', 'ES_TOTP_SECRET'];
/** The updater key of tauri-plugin-updater: without it a release has no update packages. */
export const UPDATER_KEY = 'TAURI_SIGNING_PRIVATE_KEY';

/** `/` on every OS: the test runs on the Windows runner too, and Windows accepts mixed separators. */
const join = (...parts) => parts.join('/');

const present = (env, name) => typeof env[name] === 'string' && env[name].trim() !== '';

/** `false` — none of the set is present; `true` — all of it; throws when only some are. */
function completeSet(env, names, what) {
  const have = names.filter((n) => present(env, n));
  if (have.length === 0) return false;
  if (have.length === names.length) return true;
  const missing = names.filter((n) => !have.includes(n));
  throw new Error(`${what}: ${have.join(', ')} set but ${missing.join(', ')} missing — set all of them or none`);
}

/**
 * The plan for one build. `env` — the step environment, `tempDir` — $RUNNER_TEMP,
 * `workspace` — $GITHUB_WORKSPACE, `release` — a tag or dry-run build that must carry update packages.
 */
export function planSigning({ platform, env, tempDir, workspace, release }) {
  const plan = { signed: false, notarized: false, exportEnv: {}, files: [], configs: [], notes: [] };

  if (!present(env, UPDATER_KEY)) {
    if (release) throw new Error(`${UPDATER_KEY} is not set: a release must carry signed update packages (docs/DISTRIBUTION.md)`);
    const path = join(tempDir, 'tauri.no-updater.conf.json');
    plan.files.push({ path, content: `${JSON.stringify({ bundle: { createUpdaterArtifacts: false } })}\n` });
    plan.configs.push(path);
    plan.notes.push('no updater key: manual build without update packages');
  }

  if (platform === 'macos') {
    const sign = completeSet(env, MAC_SIGNING, 'macOS signing');
    const notary = completeSet(env, MAC_NOTARY, 'macOS notarisation');
    if (notary && !sign) throw new Error('macOS notarisation: the APPLE_API_* key is set but no Developer ID certificate');
    if (sign) {
      plan.signed = true;
      for (const n of MAC_SIGNING) plan.exportEnv[n] = env[n];
    }
    if (notary) {
      plan.notarized = true;
      const p8 = join(tempDir, `AuthKey_${env.APPLE_API_KEY.trim()}.p8`);
      plan.files.push({ path: p8, content: `${env.APPLE_API_KEY_P8.trim()}\n` });
      plan.exportEnv.APPLE_API_ISSUER = env.APPLE_API_ISSUER;
      plan.exportEnv.APPLE_API_KEY = env.APPLE_API_KEY;
      plan.exportEnv.APPLE_API_KEY_PATH = p8;
    }
    if (sign && !notary) plan.notes.push('signed but not notarised: Gatekeeper still blocks a downloaded app');
    if (!sign) plan.notes.push('no APPLE_* secrets: unsigned build');
    return plan;
  }

  if (platform === 'windows') {
    if (completeSet(env, WIN_SIGNING, 'Windows signing')) {
      plan.signed = true;
      for (const n of WIN_SIGNING) plan.exportEnv[n] = env[n];
      const path = join(tempDir, 'tauri.windows-sign.conf.json');
      const script = join(workspace, 'scripts', 'sign-windows.ps1');
      const conf = {
        bundle: { windows: { signCommand: { cmd: 'pwsh', args: ['-NoProfile', '-NonInteractive', '-File', script, '%1'] } } },
      };
      plan.files.push({ path, content: `${JSON.stringify(conf, null, 2)}\n` });
      plan.configs.push(path);
    } else {
      plan.notes.push('no ES_* secrets: unsigned build');
    }
    return plan;
  }

  throw new Error(`unknown platform ${platform}`);
}

/** `NAME<<DELIM … DELIM` blocks for $GITHUB_ENV: safe for any value, multi-line included. */
export function githubEnvBlock(vars) {
  return Object.entries(vars)
    .map(([name, value]) => {
      const delim = `EOF_${randomBytes(8).toString('hex')}`;
      return `${name}<<${delim}\n${value}\n${delim}\n`;
    })
    .join('');
}

function main(argv) {
  const platform = argv[0];
  const release = argv.includes('--release');
  const env = process.env;
  const tempDir = env.RUNNER_TEMP ?? '.';
  const plan = planSigning({ platform, env, tempDir, workspace: env.GITHUB_WORKSPACE ?? process.cwd(), release });
  mkdirSync(tempDir, { recursive: true });
  for (const f of plan.files) writeFileSync(f.path, f.content, { mode: 0o600 });
  if (env.GITHUB_ENV) appendFileSync(env.GITHUB_ENV, githubEnvBlock(plan.exportEnv));
  const args = plan.configs.map((c) => `--config ${c}`).join(' ');
  if (env.GITHUB_OUTPUT) {
    appendFileSync(env.GITHUB_OUTPUT, `signed=${plan.signed}\nnotarized=${plan.notarized}\nargs=${args}\n`);
  }
  console.log(`${platform}: signed=${plan.signed} notarized=${plan.notarized} exported=${Object.keys(plan.exportEnv).join(',') || '-'}`);
  for (const note of plan.notes) console.log(`note: ${note}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    main(process.argv.slice(2));
  } catch (e) {
    console.error(`::error::ci-signing: ${e.message}`);
    process.exit(1);
  }
}
