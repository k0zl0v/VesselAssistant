# platform/install-and-update Specification

## Purpose

Installing the application and bringing it up to date.

## Requirements

### Requirement: Windows x64 and macOS arm64 from one source

The application MUST build and run on Windows x64 and on macOS arm64.

Sources: NFR-2

#### Scenario: Windows

- **GIVEN** a Windows build with its real host
- **WHEN** the smoke run starts it
- **THEN** the window opens, the migrations have run and an operator signs in
- **TEST** `e2e-smoke/specs/smoke.spec.ts` › `step 1: the window opens`
- **TEST** `e2e-smoke/specs/smoke.spec.ts` › `step 8: an operator signs in`

#### Scenario: macOS

- **GIVEN** a macOS build with its real host
- **WHEN** it is started
- **THEN** the window opens and an operator signs in
- **GAP** CI has no smoke run on macOS; the host is checked by hand

### Requirement: One installer, no administrator rights

The application MUST install from one installer without setting up a server. It SHOULD install into the folder of
the user without administrator rights.

Sources: NFR-3

#### Scenario: A user without administrator rights

- **GIVEN** a Windows account without administrator rights
- **WHEN** the NSIS installer runs
- **THEN** the application is installed for that user
- **GAP** `tauri.conf.json` sets the NSIS mode `currentUser`, but no run under such an account is recorded

### Requirement: An update is offered, never forced

The application MUST tell the operator about a new version, show its notes and install it only on request. Without a
connection it MUST say calmly that work goes on.

Sources: NFR-4, S-25, ADR-0016

#### Scenario: A new version

- **GIVEN** version 0.3.0 installed and 0.3.1 published
- **WHEN** the application starts and the operator opens the update
- **THEN** the notice names 0.3.1, the notes are shown and the installation reports its progress
- **TEST** `e2e/specs/updates-and-schema.spec.ts` › `S-25: given version 0.3.1 published`
- **TEST** `src/components/__tests__/Updates.test.tsx` › `S-25: given version 0.3.1 published over 0.3.0`

#### Scenario: No connection

- **GIVEN** no network
- **WHEN** the operator checks for updates
- **THEN** a calm message is shown and no error
- **TEST** `e2e/specs/updates-and-schema.spec.ts` › `S-25: given no internet`

#### Scenario: Installing with the real host

- **GIVEN** a published update
- **WHEN** it is installed on macOS and on Windows
- **THEN** the new version runs after the restart
- **GAP** macOS is checked by hand with `scripts/updater-e2e.sh`, outside CI; Windows was never checked

### Requirement: Only a package signed by the project is installed

A package whose signature does not match the key of the project MUST be refused, and the installed version MUST
stay.

Sources: NFR-4, S-25, ADR-0016

#### Scenario: A foreign signature

- **GIVEN** a package signed with another key
- **WHEN** it is checked or installed
- **THEN** it is refused and the application does not restart
- **TEST** `src/__tests__/updater-manifest.test.ts` › `given a bundle signed with another key`
- **TEST** `src/__tests__/updater-config.test.ts` › `trusts the minisign public key of the project`
- **TEST** `src/services/__tests__/update-service.test.ts` › `given a signature that does not verify`
