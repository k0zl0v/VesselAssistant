#!/usr/bin/env node
// npm run test:mutation:rust — cargo-mutants on src-tauri, then the floor of scripts/mutation-gate.mjs.
//
//   npm run test:mutation:rust                     every mutant (src-tauri/.cargo/mutants.toml excludes the Tauri glue)
//   npm run test:mutation:rust -- --base <ref>     only mutants on lines of src-tauri/src changed since <ref> (cargo mutants --in-diff)
//
// --in-place: tests/batch.rs includes a fixture outside src-tauri (src/services/__tests__/fixtures),
// so a copied tree does not build. In place, cargo-mutants edits src-tauri/src and restores each
// file after its mutant — do not edit src-tauri/src while it runs.
// cargo-mutants exits 2 when a mutant is missed and 3 on a timeout; the floor, not that code, decides.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';

const args = process.argv.slice(2);
const baseArg = args.indexOf('--base');
const out = 'reports/rust-mutants';
mkdirSync(out, { recursive: true });

const cargoArgs = ['mutants', '--dir', 'src-tauri', '--in-place', '--output', out, '--no-shuffle'];
if (baseArg >= 0) {
  let base = args[baseArg + 1];
  if (!base || /^0+$/.test(base)) base = 'HEAD~1';
  const diff = execFileSync('git', ['diff', '--relative=src-tauri', base, '--', 'src-tauri/src'], { encoding: 'utf8' });
  if (diff.trim() === '') {
    console.log(`mutation:rust — src-tauri/src unchanged since ${base.slice(0, 12)}`);
    process.exit(0);
  }
  writeFileSync(`${out}/changed.diff`, diff);
  cargoArgs.push('--in-diff', `${out}/changed.diff`);
}

const r = spawnSync('cargo', cargoArgs, { stdio: 'inherit' });
if (![0, 2, 3].includes(r.status ?? 1)) {
  console.error(`mutation:rust — cargo mutants failed (exit ${r.status}); see ${out}/mutants.out/log`);
  process.exit(r.status ?? 1);
}
const gate = spawnSync('node', ['scripts/mutation-gate.mjs', `${out}/mutants.out/outcomes.json`], { stdio: 'inherit' });
process.exit(gate.status ?? 1);
