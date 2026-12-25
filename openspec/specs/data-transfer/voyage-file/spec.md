# data-transfer/voyage-file Specification

## Purpose

Taking one voyage from the ship to the office in a single file.

## Requirements

### Requirement: The voyage arrives whole

A voyage MUST be exported with all its data to one file. Importing it on another computer MUST take an automatic
backup first, add the voyage with every field equal, its audit trail included, and keep the data already there.

Sources: FR-15, FR-14, S-10

#### Scenario: From computer A to computer B

- **GIVEN** a voyage with lots, layers, discharges, a shifting and SOF events on A, and other data on B
- **WHEN** the file of A is imported on B
- **THEN** the voyage on B equals the one on A field for field and the data of B stays
- **TEST** `src/services/__tests__/project-file.test.ts` › `S-10: the file holds one voyage`
- **TEST** `src/services/__tests__/project-file.test.ts` › `S-10: lots, layers, allocations, shifting`

#### Scenario: Shared reference data

- **GIVEN** B knows the vessel under another id
- **WHEN** the file is imported
- **THEN** the voyage is linked to the vessel and holds of B without duplicates
- **TEST** `src/services/__tests__/project-file.test.ts` › `FR-15: a vessel B already knows under another id`

### Requirement: A file that does not fit is refused whole

The system MUST refuse the whole file, and leave the database as it was, when a record is invalid, the voyage
already exists there, a hold has another volume or the file is no voyage file.

Sources: FR-15, FR-19, S-10

#### Scenario: Protein 14.0

- **GIVEN** a voyage file with a wheat lot of protein 14.0
- **WHEN** it is imported
- **THEN** it is refused and the database does not change
- **TEST** `src/services/__tests__/project-file.test.ts` › `S-10 rejection: a file with a WHEAT lot`

#### Scenario: The voyage is already there

- **GIVEN** a database with the same vessel and voyage number
- **WHEN** the file is imported
- **THEN** it is refused; nothing is merged or overwritten
- **TEST** `src/services/__tests__/project-file.test.ts` › `FR-15: the same vessel and voyage number`

#### Scenario: A full backup picked by mistake

- **GIVEN** a backup of the whole database
- **WHEN** it is picked as a voyage file
- **THEN** it is refused before anything happens
- **TEST** `src/components/__tests__/ToolsPanels.test.tsx` › `a full database backup picked as a voyage file`
