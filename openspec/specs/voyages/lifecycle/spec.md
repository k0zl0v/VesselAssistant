# voyages/lifecycle Specification

## Purpose

How a voyage of the main vessel is created, copied and closed, and what stays forbidden once it is closed.

## Requirements

### Requirement: A voyage is created open for any vessel

The system MUST create a voyage in status `open` for a vessel of the reference data, with a voyage number and
optional loading and discharging ports. The vessel name MUST come from the reference data everywhere it is shown; no
screen, document or sheet name carries a fixed vessel name.

Sources: FR-01, FR-16, AT-09, S-3

#### Scenario: New voyage for a new vessel

- **GIVEN** the vessel NORD STAR has just been added to the reference data
- **WHEN** the operator creates a voyage for it
- **THEN** the voyage is open, its Load Plan opens and the page header reads NORD STAR
- **TEST** `src/components/__tests__/NewVoyageDialog.test.tsx` › `S-3: creates an open voyage for NORD STAR`
- **TEST** `src/services/__tests__/voyage.test.ts` › `creates a voyage and reads it back`

#### Scenario: The same voyage number for the same vessel

- **GIVEN** a vessel with a voyage number already used
- **WHEN** a second voyage with that number is created
- **THEN** it is refused and the first voyage stays
- **TEST** `src/services/__tests__/voyage.test.ts` › `rejects duplicate (vessel_id, voyage_no)`

### Requirement: A copy is a template, not a second record of the cargo

Copying a voyage MUST create a new open voyage with the same vessel, ports and hold parameters. It MUST NOT copy
lots, operations, SOF events or dates, and it MUST NOT change the source voyage, open or closed.

Sources: FR-01

#### Scenario: Copy of a voyage

- **GIVEN** a voyage with hold parameters, lots and operations
- **WHEN** it is copied under a new number
- **THEN** the copy has the vessel, the ports and the hold parameters, and nothing else
- **TEST** `src/services/__tests__/voyage.test.ts` › `creates an open voyage with the same vessel and ports and no dates`
- **TEST** `src/services/__tests__/voyage.test.ts` › `copies hold_cargo_parameters with new ids and nothing else`

#### Scenario: Copy of a closed voyage

- **GIVEN** a closed voyage
- **WHEN** it is copied
- **THEN** the copy is open and the source stays closed and unchanged
- **TEST** `src/services/__tests__/voyage.test.ts` › `copies a closed voyage and leaves the source untouched`

#### Scenario: A copy that fails in the middle

- **GIVEN** a statement of the copy fails
- **WHEN** the copy runs
- **THEN** neither the voyage nor its hold parameters remain
- **TEST** `src/services/__tests__/voyage.test.ts` › `copy() itself is atomic`

### Requirement: Closing asks first and takes a snapshot first

Closing a voyage MUST require an explicit confirmation, and MUST take an automatic backup while the voyage is still
open. If the backup fails, the voyage MUST stay open.

Sources: FR-01, FR-14, S-13

#### Scenario: The operator cancels

- **GIVEN** an open voyage
- **WHEN** the operator presses close and then cancels
- **THEN** the voyage is open and no snapshot was written
- **TEST** `e2e/specs/s-13-close-voyage.spec.ts` › `S-13: closing asks first, snapshots, audits`

#### Scenario: The operator confirms

- **GIVEN** an open voyage
- **WHEN** the closing is confirmed
- **THEN** the snapshot of the open voyage exists, the status is `closed` and the audit log has the status change
- **TEST** `e2e/specs/s-13-close-voyage.spec.ts` › `S-13: closing asks first, snapshots, audits`
- **TEST** `src/services/__tests__/voyage.test.ts` › `close() snapshots close_voyage while the voyage is still open`

#### Scenario: The snapshot cannot be written

- **GIVEN** a backup folder that refuses the write
- **WHEN** the closing is confirmed
- **THEN** the closing is refused and the voyage stays open
- **TEST** `src/services/__tests__/voyage.test.ts` › `a throwing hook rejects close() and leaves the voyage open`

### Requirement: A closed voyage is read-only and never reopens

On a closed voyage every service that changes lots, operations, OGV data, SOF events or hold parameters MUST refuse
the change, whatever screen or call it came from. No role MUST be able to set the status back to `open`. Viewing and
export stay available.

Sources: FR-01, S-13

#### Scenario: A direct service call on a closed voyage

- **GIVEN** a closed voyage and an operator session
- **WHEN** a lot, a discharge, a SOF event or hold parameters are written past the user interface
- **THEN** each call is refused with `voyage.closed` and the database is unchanged
- **TEST** `src/services/__tests__/voyage-guard.test.ts` › `voyage.closed, dump unchanged`
- **TEST** `src/services/__tests__/corrections.test.ts` › `S-13: on a closed voyage the hold parameters are refused for an operator`

#### Scenario: Reopening

- **GIVEN** a closed voyage
- **WHEN** an operator or a supervisor sets its status to `open`
- **THEN** the change is refused and nothing changes
- **TEST** `src/services/__tests__/voyage-guard.test.ts` › `S-13: the status of a closed voyage cannot go back to open`
- **TEST** `src-tauri/tests/migrations.rs` › `closed_voyage_cannot_be_reopened`

#### Scenario: Export after closing

- **GIVEN** a closed voyage
- **WHEN** its documents are exported
- **THEN** the export succeeds and is recorded as a revision
- **TEST** `src/services/__tests__/document-revisions.test.ts` › `a closed voyage still records its exports`

### Requirement: A voyage shows its dates

The Load Plan screen MUST show the arrival, NOR, berthing, start and end of loading and of discharging, and departure,
derived from the SOF journal by the rules of the Time Sheet. A date that is not known yet MUST be shown as not filled in.

Sources: FR-01

#### Scenario: The control journal

- **GIVEN** the control voyage with its SOF journal of 19 April to 1 May 2026
- **WHEN** the voyage is opened
- **THEN** it shows «berthed» 01.05 04:00 and «loading commenced» 19.04 14:25, and a milestone without an event as not filled in
- **TEST** `src/components/__tests__/VoyageDates.test.tsx` › `given the control journal`
- **TEST** `src/components/__tests__/VoyageDates.test.tsx` › `given a journal without a milestone`
