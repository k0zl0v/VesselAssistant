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
  // A static mutant (module-level code) has no per-test coverage and would rerun the whole suite;
  // it is left out of the score instead (Stryker reports it as "Ignored").
  ignoreStatic: true,
  incremental: true,
  incrementalFile: 'reports/stryker-incremental.json',
  ignorePatterns: ['src-tauri/target', 'reports', 'test-results', 'playwright-report', 'dist', '.claude'],
  reporters: ['clear-text', 'progress', 'html', 'json'],
  htmlReporter: { fileName: 'reports/mutation/mutation.html' },
  jsonReporter: { fileName: 'reports/mutation/mutation.json' },
  clearTextReporter: { allowColor: false, logTests: false, reportScoreTable: true },
  thresholds: { high: 90, low: 80, break: 70 },
  timeoutMS: 20000,
  tempDirName: '.stryker-tmp',
  cleanTempDir: 'always',
};
