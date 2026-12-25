import { configDefaults, defineConfig, mergeConfig } from 'vitest/config';
import base from './vitest.config';

/**
 * Vitest under Stryker (stryker.config.mjs). The same suite minus the tests that read the source
 * text instead of running it: in the Stryker sandbox every mutated file is instrumented, so a scan
 * of its text (bare `Error`, import casing) fails on the instrumentation, not on a mutant.
 * All of them still run in `npm test`.
 */
export default mergeConfig(
  base,
  defineConfig({
    test: {
      exclude: [
        ...configDefaults.exclude,
        'src/__tests__/error-contract.test.ts',
        'src/__tests__/platform-portability.test.ts',
        'src/__tests__/openspec-traceability.test.ts',
      ],
    },
  }),
);
