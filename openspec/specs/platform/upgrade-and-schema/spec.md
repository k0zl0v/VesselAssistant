# platform/upgrade-and-schema Specification

## Purpose

Moving an existing database to a new version of the application, and refusing to move it back.

## Requirements

### Requirement: An upgrade keeps the data

On start the application MUST migrate a database of an earlier version without losing data or audit history, and
MUST save a copy of the file before it migrates.

Sources: NFR-4, ADR-0008

#### Scenario: From v0.1.0

- **GIVEN** a database of v0.1.0 with data
- **WHEN** the current version opens it
- **THEN** the data and the audit log are intact and a copy of the old file exists
- **TEST** `src-tauri/tests/upgrade.rs` › `a_v0_1_0_database_upgrades_with_its_data_and_audit_log_intact`
- **TEST** `src-tauri/tests/upgrade.rs` › `the_snapshot_of_a_v0_1_0_database_is_the_database_as_it_was`

#### Scenario: Nothing to migrate

- **GIVEN** a new or a current database
- **WHEN** the application starts
- **THEN** no copy is made
- **TEST** `src-tauri/tests/upgrade.rs` › `no_snapshot_on_first_launch_nor_on_a_current_database`

#### Scenario: The old application folder

- **GIVEN** an installation under the former identifier
- **WHEN** the new version starts for the first time
- **THEN** the database, copies and logs are copied and the old folder is untouched
- **TEST** `src-tauri/tests/legacy.rs` › `given_an_old_install_when_the_new_build_starts`
- **TEST** `src-tauri/tests/legacy_nested.rs` › `given_backups_in_nested_folders`

### Requirement: An older version does not open a newer database

When the database was written by a newer schema the application MUST show both schema numbers instead of the
sign-in, and MUST NOT change a byte of the file.

Sources: NFR-4, S-24, ADR-0017

#### Scenario: A newer database

- **GIVEN** a database of schema 18 and a build that knows 17
- **WHEN** the build starts
- **THEN** the refusal names both, no sign-in is offered and the file is unchanged
- **TEST** `src-tauri/tests/schema_guard.rs` › `given_a_database_written_by_a_newer_app`
- **TEST** `src/services/__tests__/schema-guard.test.ts` › `S-24: given a database at schema 18`
- **TEST** `src/services/__tests__/db-tauri-schema.test.ts` › `S-24: given a database written by a newer build`
- **TEST** `e2e/specs/updates-and-schema.spec.ts` › `S-24: given a database written by a newer build`
