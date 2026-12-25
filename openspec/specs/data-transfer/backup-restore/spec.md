# data-transfer/backup-restore Specification

## Purpose

Copies of the whole database: made by hand, made automatically, and restored on this or another computer.

## Requirements

### Requirement: A restore replaces the database

The operator MUST be able to save a copy of the database to a folder and restore it on the same or another computer.
A restore MUST first take an automatic backup of the data it replaces and MUST be one transaction.

Sources: FR-13, FR-14, S-11

#### Scenario: A new computer

- **GIVEN** a copy made on computer A and a computer B with data of its own
- **WHEN** the copy is restored on B
- **THEN** every table but the audit log equals A, and the former data of B is in the automatic backup
- **TEST** `src/services/__tests__/backup.test.ts` › `S-11: the restore replaces a database with data of its own`
- **TEST** `src/components/__tests__/ToolsPanels.test.tsx` › `S-11: restoring the backup of another database`

#### Scenario: The restore fails in the middle

- **GIVEN** a copy whose last statement fails
- **WHEN** it is restored
- **THEN** the database is as it was
- **TEST** `src/services/__tests__/backup.test.ts` › `a failure on the last statement leaves the target exactly as before`

### Requirement: The audit log survives a restore

A restore MUST NOT erase or rewrite the audit log of the computer. The log MUST keep its own rows, record the
removal of the replaced data and carry the log of the copy after them.

Sources: FR-10, FR-14, S-11, ADR-0006

#### Scenario: Two histories

- **GIVEN** computer B with an audit log
- **WHEN** a copy of A is restored
- **THEN** the log of B holds its own rows, the removal and then the log of A
- **TEST** `src/services/__tests__/backup.test.ts` › `S-11: after the restore B keeps its own audit history`

### Requirement: A damaged file changes nothing

A file that is damaged or is no copy of the database MUST be refused before the confirmation, with no backup taken
and no change made.

Sources: FR-14, S-11

#### Scenario: A file cut in the middle

- **GIVEN** a truncated copy
- **WHEN** it is picked
- **THEN** it is refused and the database is unchanged
- **TEST** `src/components/__tests__/ToolsPanels.test.tsx` › `is refused before any confirmation; no auto-copy`
- **TEST** `src/services/__tests__/backup.test.ts` › `is rejected — no auto-copy is taken`

#### Scenario: An older format

- **GIVEN** a copy of an earlier schema version
- **WHEN** it is restored
- **THEN** its data is carried over to the current schema
- **TEST** `src/services/__tests__/backup.test.ts` › `importFromJson accepts a schema_version 1 snapshot`
- **TEST** `src/services/__tests__/backup-behaviour.test.ts` › `given a snapshot that misses a whole table or a column`
