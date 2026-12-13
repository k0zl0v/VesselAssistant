#!/usr/bin/env node
// npm run test:mutation:changed — Stryker on the source files changed against a base, then the
// per-module gate (scripts/mutation-gate.mjs) on that report.
//
//   npm run test:mutation:changed                       base = merge-base with origin/main;
//                                                       committed, staged, unstaged and untracked files
//   npm run test:mutation:changed -- --base <ref>       another base (CI: the commit before the push)
//
// Only files that stryker.config.mjs `mutate` selects are mutated; none changed → exit 0.
// Incremental: reports/stryker-incremental.json is reused, so unchanged mutants are not rerun.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { matchesGlob } from 'node:path';
import config from '../stryker.config.mjs';

const args = process.argv.slice(2);
const baseArg = args.indexOf('--base');
const git = (...a) => execFileSync('git', a, { encoding: 'utf8' }).trim();

let base = baseArg >= 0 ? args[baseArg + 1] : process.env.MUTATION_BASE;
if (!base || /^0+$/.test(base)) base = git('merge-base', 'HEAD', 'origin/main');

const changed = new Set(
  [
    ...git('diff', '--name-only', '--diff-filter=d', base).split('\n'),
    ...git('ls-files', '--others', '--exclude-standard').split('\n'),
  ].filter(Boolean),
);

const include = config.mutate.filter((p) => !p.startsWith('!'));
const exclude = config.mutate.filter((p) => p.startsWith('!')).map((p) => p.slice(1));
const files = [...changed]
  .filter((f) => existsSync(f))
  .filter((f) => include.some((p) => matchesGlob(f, p)) && !exclude.some((p) => matchesGlob(f, p)))
  .sort();

if (files.length === 0) {
  console.log(`mutation:changed — no mutated source file changed against ${base.slice(0, 12)}`);
  process.exit(0);
}
console.log(`mutation:changed — ${files.length} file(s) against ${base.slice(0, 12)}:\n  ${files.join('\n  ')}`);

const run = (cmd, a) => {
  const r = spawnSync(cmd, a, { stdio: 'inherit', shell: process.platform === 'win32' });
  if (r.status !== 0) process.exit(r.status ?? 1);
};
run('npx', ['stryker', 'run', '--mutate', files.join(',')]);
run('node', ['scripts/mutation-gate.mjs', 'reports/mutation/mutation.json']);
