# platform/security Specification

## Purpose

What the web view may run and which files it may reach on the ship computer.

## Requirements

### Requirement: Only bundled code runs

The web view MUST run only the scripts of the bundle; inline scripts, `eval` and remote sources MUST be refused.

Sources: NFR-10, ADR-0004

#### Scenario: An injected script

- **GIVEN** the built application
- **WHEN** an inline script is injected
- **THEN** it does not run
- **TEST** `e2e/specs/csp.spec.ts` › `the UI renders under the Tauri CSP`
- **TEST** `src/__tests__/security-config.test.ts` › `loads scripts only from the bundle`
- **TEST** `e2e-smoke/specs/smoke.spec.ts` › `step 6: the CSP from tauri.conf.json`

### Requirement: Files only where the operator pointed

The web view MUST have access only to its backup folder and to files the operator picked in a dialog.

Sources: NFR-10, ADR-0004

#### Scenario: A path nobody picked

- **GIVEN** the installed application
- **WHEN** the web view reads a file of the user folder
- **THEN** the host refuses it
- **TEST** `e2e-smoke/specs/smoke.spec.ts` › `step 7: the fs scope refuses`
- **TEST** `src/__tests__/security-config.test.ts` › `grants no static fs scope outside`
