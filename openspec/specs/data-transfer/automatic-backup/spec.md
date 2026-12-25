# data-transfer/automatic-backup Specification

## Purpose

Copies the application makes on its own, before an irreversible step and on a timer.

## Requirements

### Requirement: A copy before every irreversible step

The system MUST take a copy before closing a voyage, importing a workbook, importing a voyage file and restoring.
When the copy cannot be written the step MUST NOT run, and the operator MUST see an error.

Sources: FR-14, S-10, S-11, S-13

#### Scenario: The triggers

- **GIVEN** the services that change data as a whole
- **WHEN** each runs
- **THEN** each takes its copy, named after the step
- **TEST** `src/services/__tests__/auto-backup.test.ts` › `the triggers are exactly the ones a service fires`

#### Scenario: No room for the copy

- **GIVEN** a folder that refuses the write
- **WHEN** a copy is taken
- **THEN** the step fails with `backup.failed`
- **TEST** `src/services/__tests__/auto-backup.test.ts` › `a failing store surfaces as AppError backup.failed`

### Requirement: A copy every 30 minutes of changes

While the application runs it MUST take a copy every 30 minutes if data changed since the last one. A failure MUST
be logged and MUST NOT interrupt work.

Sources: FR-14

#### Scenario: Changes since the last copy

- **GIVEN** a change after the last copy
- **WHEN** the timer fires twice
- **THEN** exactly one copy is written
- **TEST** `src/services/__tests__/auto-backup.test.ts` › `the timer snapshots exactly once after a mutation`

#### Scenario: The timer copy fails

- **GIVEN** a store that fails
- **WHEN** the timer fires
- **THEN** the error is reported and nothing is thrown
- **TEST** `src/services/__tests__/auto-backup.test.ts` › `a timer failure goes to onError`

### Requirement: Rotation spares the copies that matter

The system MUST keep the 10 newest timer copies and remove older ones. Copies taken before an irreversible step and
copies made by hand MUST NOT be removed by the rotation.

Sources: FR-14

#### Scenario: Eleven timer copies

- **GIVEN** 11 timer copies and copies of a closing and a restore
- **WHEN** the rotation runs
- **THEN** the oldest timer copy is gone and the others stay
- **TEST** `src/services/__tests__/auto-backup.test.ts` › `snapshots and removes the oldest`
- **TEST** `src/services/__tests__/auto-backup.test.ts` › `close, import and restore snapshots stay outside`
