# platform/first-run-and-demo Specification

## Purpose

The first start on an empty computer, and a demo that never touches real data.

## Requirements

### Requirement: A wizard for an empty database

On an empty database the application MUST offer a wizard for the vessel, holds, cargoes and first voyage, and write
them in one transaction. It MUST be possible to skip it. A viewer MUST be refused.

Sources: FR-02, S-20, ADR-0014

#### Scenario: The wizard

- **GIVEN** a fresh installation
- **WHEN** the operator completes it
- **THEN** the vessel, holds, cargoes and an open voyage exist
- **TEST** `e2e/specs/demo-build.spec.ts` › `S-20: given a fresh install`
- **TEST** `src/services/__tests__/onboarding.test.ts` › `creates the vessel, holds 1..N`

#### Scenario: Skipping

- **GIVEN** the wizard is open
- **WHEN** it is skipped
- **THEN** nothing is written
- **TEST** `src/components/__tests__/DemoBuild.test.tsx` › `S-20: given the wizard is open`

### Requirement: The demo has its own database

The demo voyage MUST open in a separate database with a banner and a way back. It MUST NOT write to the working
database or among its backups.

Sources: S-20, ADR-0014

#### Scenario: Entering the demo

- **GIVEN** a working database
- **WHEN** the demo is opened
- **THEN** the demo database is used and the working one is unchanged
- **TEST** `src/components/__tests__/DemoBuild.test.tsx` › `S-20: given the working database, when the operator asks for the demo data`
- **TEST** `src/services/__tests__/diagnostics.test.ts` › `the demo sandbox has its own database file`
