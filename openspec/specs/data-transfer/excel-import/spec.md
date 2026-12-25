# data-transfer/excel-import Specification

## Purpose

Moving a voyage out of the old Excel workbook into the application.

## Requirements

### Requirement: All four sheets come in

The import MUST read the load plan, SOF, OGV and CRANE CORR. sheets, take the computed value of a formula cell, and
give a voyage whose totals equal those of the workbook. The load plan sheet MUST be found by its content, not by a
vessel name.

Sources: FR-12, FR-05, S-12

#### Scenario: The control workbook

- **GIVEN** a workbook with the layout of the working file
- **WHEN** it is imported
- **THEN** 23683.955 t are aboard, 2001.000 t discharged and the empty space is 15881.924 t, with no rejected row
- **TEST** `src/services/__tests__/import-sheets.test.ts` › `S-12: on board 23683.955`
- **TEST** `src/services/__tests__/import-sheets.test.ts` › `S-12: the OGV AAI PRELUDE`
- **TEST** `src/services/__tests__/import-sheets.test.ts` › `S-12: the SOF rows of the file`
- **TEST** `src/services/__tests__/import-sheets.test.ts` › `S-12: CRANE CORR.`
- **TEST** `src/services/__tests__/import-sheets-behaviour.test.ts` › `given events under the header, when parsed`

#### Scenario: Cells with formulas

- **GIVEN** input cells that hold formulas
- **WHEN** the file is imported
- **THEN** their computed values are stored
- **TEST** `src/services/__tests__/import.test.ts` › `S-12: cells that carry formulas`

### Requirement: A preview before anything is written

The system MUST show the number of rows per sheet and the problems found, and MUST write only after a confirmation.
It MUST take an automatic backup first, and MUST write nothing when the backup fails.

Sources: FR-12, FR-14, S-12

#### Scenario: The preview

- **GIVEN** a workbook
- **WHEN** it is picked
- **THEN** the preview counts its rows per sheet and nothing is written yet
- **TEST** `src/services/__tests__/import-sheets.test.ts` › `S-12: the preview counts the rows`
- **TEST** `src/components/__tests__/ToolsPanels.test.tsx` › `previews the holds, warns about the row FR-19 rejects`

#### Scenario: The backup fails

- **GIVEN** a backup that cannot be written
- **WHEN** the import is confirmed
- **THEN** it is refused and no row is written
- **TEST** `src/services/__tests__/import.test.ts` › `a throwing hook rejects applyImport`

### Requirement: Bad rows are named, good rows come in

A row that fails validation MUST NOT be imported. It MUST be listed with its sheet, cell and reason, and the other
rows MUST be imported.

Sources: FR-12, FR-19, S-12

#### Scenario: Protein 14.0

- **GIVEN** a workbook with a wheat row of protein 14.0
- **WHEN** it is imported
- **THEN** that row is refused, the log names its sheet, cell and reason, and the rest is imported
- **TEST** `src/services/__tests__/import.test.ts` › `S-12: a WHEAT lot row with protein 14.0`
- **TEST** `src/services/__tests__/import-behaviour.test.ts` › `given rows the SOF, OGV and crane readers refused`

#### Scenario: Figures that do not add up

- **GIVEN** a hold whose OGV discharges differ from its total, or that has no SF or cargo
- **WHEN** the file is imported
- **THEN** the hold is refused with its cell
- **TEST** `src/services/__tests__/import-sheets.test.ts` › `FR-12: a loaded hold with SF 0`

### Requirement: One transaction, bounded input

The import MUST be one transaction. A file over 20 MB, over 100 MB unpacked or over the row limit MUST be refused
before it is read.

Sources: FR-12, NFR-11

#### Scenario: A statement fails

- **GIVEN** a valid workbook and a failing statement
- **WHEN** it is imported
- **THEN** no voyage, lot, layer, operation or reference row remains
- **TEST** `src/services/__tests__/import.test.ts` › `a failing statement anywhere in the batch`

#### Scenario: A zip bomb

- **GIVEN** an archive that declares more than the limit
- **WHEN** it is picked
- **THEN** it is refused before it is unpacked
- **TEST** `src/services/__tests__/import-sheets.test.ts` › `FR-12: an archive that declares more unpacked bytes`
- **TEST** `src/services/__tests__/xlsx-limits-behaviour.test.ts` › `given ZIP64 markers`
