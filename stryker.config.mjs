// StrykerJS — mutation testing of the TypeScript business logic (docs/testing/bdd-tdd-mutation.md).
//
//   npm run test:mutation          every file of `mutate` below (incremental: reuses reports/stryker-incremental.json)
//   npm run test:mutation:changed  only the files changed against origin/main (scripts/mutation-changed.mjs)
//
// The per-module gate (calc, services) is scripts/mutation-gate.mjs over reports/mutation/mutation.json;
// thresholds.break below is the floor of the whole run.
/** @type {import('@stryker-mutator/api/core').PartialStrykerOptions} */
export default {
  testRunner: 'vitest',
  // forks, as plain Vitest: a worker thread does not pick up process.env.TZ, and
  // document-print.test.ts sets it per case (formatLocalStamp).
  vitest: { configFile: 'vitest.stryker.config.ts', pool: 'forks' },
  plugins: ['@stryker-mutator/vitest-runner'],
  // perTest: each mutant runs only the tests that cover it (the dry run records the map).
  coverageAnalysis: 'perTest',
  mutate: [
    'src/calc/**/*.ts',
    'src/services/**/*.ts',
    '!src/**/__tests__/**',
    '!src/**/*.test.ts',
    // Thin adapters with no logic of their own, or code that only runs under Tauri.
    '!src/services/db-tauri.ts',
    '!src/services/db-node.ts',
    '!src/services/db.ts',
    '!src/services/types.ts',
    '!src/calc/types.ts',
    '!src/calc/index.ts',
    // The embedded PDF font: base64 tables, no behaviour.
    '!src/services/documents/fonts.ts',
  ],
  // Static mutants (module-level code: constants, regexes, lookup tables) run with the whole suite
  // and a fresh module load. With ignoreStatic: true the vitest runner credited them to the one test
  // that first imported the module, so a constant every test asserts still "survived"
  // (sofCategories.ts 0 % with 76 survivors). Correct counts cost run time, not accuracy.
  ignoreStatic: false,
  incremental: true,
  incrementalFile: 'reports/stryker-incremental.json',
  ignorePatterns: ['src-tauri/target', 'reports', 'test-results', 'playwright-report', 'dist', '.claude'],
  reporters: ['clear-text', 'progress', 'html', 'json'],
  htmlReporter: { fileName: 'reports/mutation/mutation.html' },
  jsonReporter: { fileName: 'reports/mutation/mutation.json' },
  clearTextReporter: { allowColor: false, logTests: false, reportScoreTable: true },
  // The floor of the whole run; the per-module floors are FLOORS in scripts/mutation-gate.mjs.
  thresholds: { high: 95, low: 90, break: 90 },
  timeoutMS: 20000,
  tempDirName: '.stryker-tmp',
  cleanTempDir: 'always',
};
