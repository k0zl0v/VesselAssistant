#!/usr/bin/env node
// Per-module mutation score gate over a Stryker JSON report (mutation-testing-report-schema)
// or a cargo-mutants outcomes.json.
//
//   node scripts/mutation-gate.mjs [reports/mutation/mutation.json]
//   node scripts/mutation-gate.mjs reports/rust-mutants/mutants.out/outcomes.json
//
// Score = detected / (detected + undetected). Stryker: detected = killed + timeout, undetected =
// survived + no coverage, as its "% score total"; ignored (static) and compile-error mutants are
// outside the score. cargo-mutants: detected = caught + timeout, undetected = missed; unviable
// (does not compile) is outside the score.
// Every module with at least one file in the report must reach its floor; a module the report
// does not touch (a changed-files run) is not judged. Floors: docs/testing/bdd-tdd-mutation.md.
import { readFileSync, realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

/** Floor per module, in % — the measured score after the hunt of PROJ-0021/14, rounded down to 5. */
export const FLOORS = [
  { module: 'src/calc/', floor: 90 },
  { module: 'src/services/', floor: 90 },
  { module: 'src-tauri/src/', floor: 95 },
];

const DETECTED = new Set(['Killed', 'Timeout']);
const UNDETECTED = new Set(['Survived', 'NoCoverage']);

/** cargo-mutants outcomes.json → the Stryker shape this gate reads. */
function fromCargoMutants(outcomes) {
  const STATUS = { CaughtMutant: 'Killed', MissedMutant: 'Survived', Timeout: 'Timeout', Unviable: 'CompileError' };
  const files = {};
  for (const o of outcomes.outcomes) {
    const mutant = o.scenario?.Mutant;
    if (!mutant) continue; // the unmutated baseline
    const file = `src-tauri/${mutant.file}`;
    (files[file] ??= { mutants: [] }).mutants.push({ status: STATUS[o.summary] ?? o.summary });
  }
  return { files };
}

export function scoreByModule(input) {
  const report = Array.isArray(input.outcomes) ? fromCargoMutants(input) : input;
  const byModule = new Map();
  for (const [file, { mutants }] of Object.entries(report.files)) {
    const rule = FLOORS.find((f) => file.replaceAll('\\', '/').startsWith(f.module));
    if (!rule) continue;
    const m = byModule.get(rule.module) ?? { ...rule, detected: 0, undetected: 0 };
    for (const { status } of mutants) {
      if (DETECTED.has(status)) m.detected++;
      else if (UNDETECTED.has(status)) m.undetected++;
    }
    byModule.set(rule.module, m);
  }
  return [...byModule.values()].map((m) => {
    const total = m.detected + m.undetected;
    return { ...m, total, score: total === 0 ? 100 : (100 * m.detected) / total };
  });
}

// Run as a command (not imported): compare URLs, so a space or a symlink in the path still matches.
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const path = process.argv[2] ?? 'reports/mutation/mutation.json';
  const modules = scoreByModule(JSON.parse(readFileSync(path, 'utf8')));
  let red = false;
  for (const m of modules) {
    const ok = m.score >= m.floor;
    red ||= !ok;
    console.log(
      `${ok ? 'ok  ' : 'FAIL'} ${m.module.padEnd(14)} ${m.score.toFixed(2).padStart(6)} % ` +
        `(${m.detected}/${m.total} detected, floor ${m.floor} %)`,
    );
  }
  if (modules.length === 0) console.log('mutation-gate: no file of a gated module in the report');
  if (red) {
    console.error('mutation-gate: a module is under its floor — kill the survivors (docs/testing/bdd-tdd-mutation.md)');
    process.exit(1);
  }
}
