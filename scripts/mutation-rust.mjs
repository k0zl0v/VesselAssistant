#!/usr/bin/env node
// npm run test:mutation:rust — cargo-mutants on src-tauri, then the floor of scripts/mutation-gate.mjs.
//
//   npm run test:mutation:rust                     every mutant (src-tauri/.cargo/mutants.toml excludes the Tauri glue)
//   npm run test:mutation:rust -- --base <ref>     only mutants on lines of src-tauri/src changed since <ref>
//                                                  (cargo mutants --in-diff); a change under src-tauri/tests,
//                                                  or no usable base, runs every mutant
//
// --in-place: tests/batch.rs includes a fixture outside src-tauri (src/services/__tests__/fixtures),
// so a copied tree does not build. In place, cargo-mutants edits src-tauri/src and restores each
// file after its mutant — do not edit src-tauri/src while it runs. Untracked .rs files are not in
// the diff: commit (or `git add -N`) a new module first.
// cargo-mutants exits 2 when a mutant is missed and 3 on a timeout; the floor, not that code, decides.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';

const args = process.argv.slice(2);
const baseArg = args.indexOf('--base');
const out = 'reports/rust-mutants';
const outcomes = `${out}/mutants.out/outcomes.json`;
const git = (...a) => execFileSync('git', a, { encoding: 'utf8' });
mkdirSync(out, { recursive: true });
rmSync(`${out}/mutants.out`, { recursive: true, force: true }); // never gate a stale report

const cargoArgs = ['mutants', '--dir', 'src-tauri', '--in-place', '--output', out, '--no-shuffle'];
const base = baseArg >= 0 ? args[baseArg + 1] : undefined;
if (base && !/^0+$/.test(base)) {
  const tests = git('diff', '--name-only', base, '--', 'src-tauri/tests').trim();
  if (tests !== '') {
    console.log('mutation:rust — src-tauri/tests changed: every mutant');
  } else {
    // Plain unified diff whatever the local git config: no colour, no external tool, a/ b/ prefixes.
    const diff = git('diff', '--no-color', '--no-ext-diff', '--src-prefix=a/', '--dst-prefix=b/',
      '--relative=src-tauri', base, '--', 'src-tauri/src');
    if (diff.trim() === '') {
      console.log(`mutation:rust — src-tauri unchanged since ${base.slice(0, 12)}`);
      process.exit(0);
    }
    writeFileSync(`${out}/changed.diff`, diff);
    cargoArgs.push('--in-diff', `${out}/changed.diff`);
  }
} else if (baseArg >= 0) {
  console.log('mutation:rust — no base commit (new branch): every mutant');
}

const r = spawnSync('cargo', cargoArgs, { stdio: 'inherit' });
if (![0, 2, 3].includes(r.status ?? 1)) {
  console.error(`mutation:rust — cargo mutants failed (exit ${r.status}); see ${out}/mutants.out/log`);
  process.exit(r.status ?? 1);
}
if (!existsSync(outcomes)) {
  console.log('mutation:rust — the diff holds no mutant (comments, imports, test code)');
  process.exit(r.status ?? 0);
}
const gate = spawnSync('node', ['scripts/mutation-gate.mjs', outcomes], { stdio: 'inherit' });
process.exit(gate.status ?? 1);
