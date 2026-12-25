# platform/offline-and-durability Specification

## Purpose

Working without a network, and what the data is worth after a crash.

## Requirements

### Requirement: No network is needed

Creating a voyage, input, calculations, documents, import, backup and restore MUST work without a network
connection. The only network request is the check for updates.

Sources: FR-13

#### Scenario: No remote address in the shell

- **GIVEN** the content security policy of the build
- **WHEN** it is read
- **THEN** it names no remote origin
- **TEST** `src/__tests__/security-config.test.ts` › `names no remote origin`

#### Scenario: Fonts of the PDF

- **GIVEN** a computer without a network
- **WHEN** a PDF is made
- **THEN** its font comes from the application
- **TEST** `src/services/__tests__/pdf-csp.test.ts` › `the font is the embedded local IBM Plex`

#### Scenario: Checking for updates without a network

- **GIVEN** no connection
- **WHEN** the application starts
- **THEN** nothing is shown and work goes on
- **TEST** `src/components/__tests__/Updates.test.tsx` › `S-25: given the start-up check ends`

### Requirement: A change of several rows is one transaction

A change that touches several rows MUST be written in one transaction on one connection. When a statement fails, no
part of it MUST remain.

Sources: NFR-5, ADR-0002

#### Scenario: A failing statement

- **GIVEN** a batch with a statement that breaks a constraint
- **WHEN** it runs
- **THEN** nothing of it is stored
- **TEST** `src-tauri/tests/batch.rs` › `fk_failure_rolls_back_whole_batch`

#### Scenario: On the real host

- **GIVEN** the installed application on Windows
- **WHEN** a failing batch runs on its connection pool
- **THEN** nothing of it is stored
- **TEST** `e2e-smoke/specs/smoke.spec.ts` › `step 4: execute_batch on the real pool`

### Requirement: A crash loses no finished work

After a power loss or a killed process the database MUST open undamaged and hold every transaction that finished
before.

Sources: NFR-5

#### Scenario: The process is killed

- **GIVEN** a transaction that has finished
- **WHEN** the process is killed and the application starts again
- **THEN** the database passes its integrity check and has the transaction
- **GAP** no test kills the process or cuts the write; only rollback inside a living process is tested

### Requirement: Ten thousand operations in two seconds

The recalculation of a voyage with 10 000 events and 1000 lots MUST take at most 2 seconds on the reference ship PC.

Sources: NFR-11

#### Scenario: A large voyage

- **GIVEN** a voyage with 1000 lots and 9000 discharges
- **WHEN** it is recalculated
- **THEN** it takes at most 2 seconds
- **GAP** no test measures it and nothing was measured on the reference PC (Windows x86_64, 4 cores, 8 GB); one manual run on 25.12.2026 (Apple silicon, SQLite in memory, `CalculationService.calculate` alone) took 6–10 ms
