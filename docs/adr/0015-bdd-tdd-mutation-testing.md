# 0015. BDD naming, red-first TDD and mutation testing with module floors

- Status: accepted
- Date: 2026-12-13
- Amends: [0003](./0003-test-pyramid-and-ipc-bridge.md) — the pyramid stays; mutation testing is added as a check of its tests, not as a level.

## Контекст

The review of 13.12.2026 (vault Research/05 § «Качество тестов») found defects that green tests let through: the audit log was compared by row count (P0-1), ports in the export were not checked (P1-1). The owner decided to work by BDD and TDD and to run mutation tests. Before this record the repository had scenario traceability (`S-N:` titles) but no gate on it, no rule on the order of test and code, and no measure of whether a test would notice a wrong code. Baseline of 13.12.2026: Stryker 82.27 % for `src/calc`, 69.52 % for `src/services`; cargo-mutants 68/73 for `src-tauri/src`. After the first hunt: 94.85 %, 95.59 %, 73/73; floors 90, 90, 95.

## Решение

- **BDD without a runtime.** Scenarios stay Given/When/Then text in the vault's `Requirements/scenarios.md`; tests stay Vitest and Playwright, titled `S-N: given …, when …, then …`. `src/__tests__/scenario-traceability.test.ts` ties the rows of `docs/testing/scenario-traceability.md` to the `S-N:` titles both ways.
- **TDD red first.** A test is run red before the code or the fix; the command and the failing title go to the task's Result.
- **StrykerJS** (`@stryker-mutator/vitest-runner`, `coverageAnalysis: perTest`, pool `forks`, static mutants counted (`ignoreStatic: false`), incremental file in the CI cache, not in git) on `src/calc/**` and `src/services/**`; **cargo-mutants** in place on `src-tauri`, the Tauri-only glue excluded in `src-tauri/.cargo/mutants.toml`.
- **Floors per module** in `scripts/mutation-gate.mjs` (`FLOORS`): the score measured after the first hunt, rounded down to a multiple of 5; raised when the score grows, lowered only by the owner. `npm run test:mutation*` and the CI jobs `mutation-ts`/`mutation-rust` fail under a floor.
- **CI cost bounded by the diff.** A push to `main` mutates the files (Rust: the lines) it changed, against `github.event.before`; `workflow_dispatch` runs everything. Locally `npm run verify -- mutation` does the same against `origin/main`; it is not a default verify stage.

## Альтернативы

1. **Cucumber (`@cucumber/cucumber`, `playwright-bdd`) with `.feature` files in the repository.** The scenarios already live in the vault with fields Gherkin has no place for (automation level, covered FR/AT); a second copy in `.feature` files would drift, and step definitions add a layer over the existing helpers. Rejected; the traceability gate gives the link without the runtime.
2. **Coverage threshold instead of mutation score.** Line coverage was high while P0-1 passed: a test that runs a line without asserting its effect counts. Rejected.
3. **Mutate everything on every push, including `src/components/**`.** The full run of `calc` + `services` alone is ≈ 20 minutes on 14 cores. Rejected for push; components are left out of the scope, the full run is on demand.
4. **Commit `reports/stryker-incremental.json`.** Several agents push to `main` in parallel; a shared generated file conflicts on every rebase. Rejected; `actions/cache` holds it.
5. **One global break threshold.** A strong `calc` would hide a weak `services`. Rejected; floors per module.

## Последствия

- A change to `src/calc`, `src/services` or `src-tauri/src` that adds untested logic can turn `main` red after the push even with every test green; `npm run verify -- mutation` before the push prevents it.
- Equivalent mutants are recorded with a reason in the task's Result, not suppressed in code.
- `src-tauri/src` mutants run in place: `src-tauri/src` must not be edited while `npm run test:mutation:rust` runs.
- `error-contract.test.ts` and `platform-portability.test.ts` read the source text and do not run under Stryker (`vitest.stryker.config.ts`); they still run in `npm test`.
