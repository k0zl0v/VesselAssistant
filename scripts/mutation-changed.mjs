#!/usr/bin/env node
// npm run test:mutation:changed — Stryker on the source files changed against a base, then the
// per-module gate (scripts/mutation-gate.mjs) on that report.
//
//   npm run test:mutation:changed                       base = merge-base with origin/main;
//                                                       committed, staged, unstaged and untracked files
//   npm run test:mutation:changed -- --base <ref>       another base (CI: the commit before the push)
//
// Mutated: the changed files that stryker.config.mjs `mutate` selects, plus every mutated file of
// a module (src/calc, src/services) whose tests changed — a weakened test is caught too. Nothing
// to mutate → exit 0. No usable base (all-zero `before` of a new branch) → every file.
// Incremental: reports/stryker-incremental.json is reused, so unchanged mutants are not rerun.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { matchesGlob } from 'node:path';
import config from '../stryker.config.mjs';

const args = process.argv.slice(2);
const baseArg = args.indexOf('--base');
const git = (...a) => execFileSync('git', a, { encoding: 'utf8' }).trim();
const run = (cmd, a) => {
  const r = spawnSync(cmd, a, { stdio: 'inherit', shell: process.platform === 'win32' });
  if (r.status !== 0) process.exit(r.status ?? 1);
};
const gate = () => run('node', ['scripts/mutation-gate.mjs', 'reports/mutation/mutation.json']);

let base = baseArg >= 0 ? args[baseArg + 1] : process.env.MUTATION_BASE;
if (base && /^0+$/.test(base)) {
  console.log('mutation:changed — no base commit (new branch): every file');
  run('npx', ['stryker', 'run']);
  gate();
  process.exit(0);
}
if (!base) base = git('merge-base', 'HEAD', 'origin/main');

const changed = [
  ...git('diff', '--name-only', '--diff-filter=d', base).split('\n'),
  ...git('ls-files', '--others', '--exclude-standard').split('\n'),
].filter(Boolean);

const include = config.mutate.filter((p) => !p.startsWith('!'));
const exclude = config.mutate.filter((p) => p.startsWith('!')).map((p) => p.slice(1));
const mutated = (f) => include.some((p) => matchesGlob(f, p)) && !exclude.some((p) => matchesGlob(f, p));
const MODULES = ['src/calc/', 'src/services/'];
const isTest = (f) => /\/__tests__\//.test(f) || /\.test\.tsx?$/.test(f);

const files = new Set(changed.filter((f) => existsSync(f) && mutated(f)));
for (const module of MODULES.filter((m) => changed.some((f) => f.startsWith(m) && isTest(f)))) {
  for (const f of git('ls-files', module).split('\n')) if (mutated(f)) files.add(f);
}

if (files.size === 0) {
  console.log(`mutation:changed — no mutated source file or module test changed against ${base.slice(0, 12)}`);
  process.exit(0);
}
const list = [...files].sort();
console.log(`mutation:changed — ${list.length} file(s) against ${base.slice(0, 12)}:\n  ${list.join('\n  ')}`);
run('npx', ['stryker', 'run', '--mutate', list.join(',')]);
gate();
