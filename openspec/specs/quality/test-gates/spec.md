# quality/test-gates Specification

## Purpose

What has to hold before a change of the application counts as proven.

## Requirements

### Requirement: Formulas are pure and checked against the control voyage

`src/calc/` MUST NOT read the clock, the database or the network. Every formula MUST be tested against the control
values of the working file within 0.001.

Sources: NFR-15, NFR-12, AT-01

#### Scenario: The control values

- **GIVEN** the control voyage of TZ Appendix C
- **WHEN** the unit tests run
- **THEN** a change of a formula beyond the tolerance fails them
- **TEST** `src/services/__tests__/calculation.test.ts` › `matches per-hold remain`
- **TEST** `src/calc/__tests__/laytime.test.ts` › `gives the weekday independent of the local time zone`

### Requirement: No test is skipped

The build MUST fail when a test of any suite is skipped or did not run.

Sources: ADR-0003

#### Scenario: A skipped test

- **GIVEN** a suite with a skipped test
- **WHEN** `assert-no-skips` reads its report
- **THEN** the build fails
- **GAP** `scripts/assert-no-skips.mjs` runs in every CI job but has no test of its own

### Requirement: Every user scenario has a test and every test of a scenario a row

Each scenario `S-N` of the traceability table MUST have a test titled `S-N:`, and each such test a row.

Sources: ADR-0015

#### Scenario: A scenario without a test

- **GIVEN** the table and the test files
- **WHEN** the gate compares them
- **THEN** a row without a test or a test without a row fails the build
- **TEST** `src/__tests__/scenario-traceability.test.ts` › `given every row S-N of the table`
- **TEST** `src/__tests__/scenario-traceability.test.ts` › `given every test titled`

### Requirement: Requirements, specifications and tests stay connected

The build MUST fail when a spec is outside `<domain>/<capability>/`, its domain is unknown, a requirement names no
known source, a scenario has neither a test nor a stated gap, a cited test does not exist, a source is covered by no
requirement, or the generated matrix is out of date.

Sources: ADR-0019

#### Scenario: The repository

- **GIVEN** the specs, the changes, the source catalogue and the test files
- **WHEN** the gate runs
- **THEN** it finds no problem
- **TEST** `src/__tests__/openspec-traceability.test.ts` › `given the repository, when its specs are traced, then there is no problem`

#### Scenario: A broken spec

- **GIVEN** a spec with each of these faults
- **WHEN** the gate runs
- **THEN** it names the file and the fault
- **TEST** `src/__tests__/openspec-traceability.test.ts` › `given a spec at a wrong depth or of an unknown domain`
- **TEST** `src/__tests__/openspec-traceability.test.ts` › `given a requirement without a known source`
- **TEST** `src/__tests__/openspec-traceability.test.ts` › `given a scenario without a test, or with one that does not exist`
