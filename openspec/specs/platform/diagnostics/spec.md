# platform/diagnostics Specification

## Purpose

What the developer gets when something breaks on a ship.

## Requirements

### Requirement: Errors reach a log that survives a restart

Unhandled errors of the interface and of the host MUST be written to a local log file with a time stamp. A crash of
the interface MUST show a screen with a reload button.

Sources: NFR-8

#### Scenario: The interface crashes

- **GIVEN** a screen that throws
- **WHEN** it is rendered
- **THEN** the fallback screen is shown and the error is reported
- **TEST** `src/components/__tests__/ErrorBoundary.test.tsx` › `a throwing child`
- **TEST** `src/__tests__/errorReporting.test.ts` › `inside Tauri sends an error-level`

#### Scenario: The log file

- **GIVEN** the installed application on Windows
- **WHEN** an error is logged
- **THEN** it is in the log file the application names
- **TEST** `e2e-smoke/specs/smoke.spec.ts` › `step 5: plugin:log|log writes to the file`

#### Scenario: Log size

- **GIVEN** a log that grows
- **WHEN** a file reaches 5 MB
- **THEN** a new one starts and at most 10 are kept
- **TEST** `src-tauri/tests/diagnostics.rs` › `logs_rotate_at_5_mb_and_keep_at_most_10_files`

### Requirement: Diagnostics in one archive

The «About» screen MUST show the version, the build commit and the data folders, and MUST save an archive with a
summary, the migrations, the integrity check and the logs.

Sources: NFR-8, S-21

#### Scenario: Collecting diagnostics

- **GIVEN** the «About» screen
- **WHEN** the diagnostics are collected
- **THEN** the archive has the summary, the migrations, the integrity check and every log
- **TEST** `src/components/__tests__/DemoBuild.test.tsx` › `S-21: given the About screen, when «Собрать диагностику»`
- **TEST** `src-tauri/tests/diagnostics.rs` › `the_archive_holds_summary_migrations`

#### Scenario: Reporting a problem

- **GIVEN** the «About» screen
- **WHEN** «report a problem» is pressed
- **THEN** the summary is copied and the address of the issue form is shown; without a clipboard the summary stays on screen
- **TEST** `src/components/__tests__/DemoBuild.test.tsx` › `S-21: given the About screen, when «Сообщить о проблеме»`
- **TEST** `src/components/__tests__/DemoBuild.test.tsx` › `S-21: given the clipboard refuses`
