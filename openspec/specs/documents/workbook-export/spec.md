# documents/workbook-export Specification

## Purpose

The XLSX workbook of the four voyage documents, in the shape of the original template.

## Requirements

### Requirement: Four sheets of the original template, values only

The export MUST write the sheets Load Plan, SOF, OGV and CRANE CORR. in that order. The first sheet and the headers
MUST carry the name of the vessel of the voyage. No cell MUST hold a formula.

Sources: FR-09, FR-16, FR-22, AT-06, AT-09, S-9

#### Scenario: The voyage NORD STAR after its discharges

- **GIVEN** 1177 t and 824 t discharged from holds 3 and 5
- **WHEN** the workbook is exported
- **THEN** it has the four sheets, the two OGV rows, 23683.955 t aboard and 15881.924 t of empty space
- **TEST** `src/services/__tests__/document-engine.test.ts` › `S-9: sheets Load Plan, SOF, OGV, CRANE CORR.`

#### Scenario: Another vessel name

- **GIVEN** a vessel that is not the one of the template
- **WHEN** the workbook is exported
- **THEN** its name is in the header and the sheet name, and the template name is nowhere
- **TEST** `src/services/__tests__/document-engine.test.ts` › `S-9: NORD STAR stands in the header cell`
- **TEST** `src/services/__tests__/document-engine-behaviour.test.ts` › `given a vessel name Excel refuses as a sheet name`
- **TEST** `src/components/documents/__tests__/documents.test.tsx` › `default file name and sheet order`

#### Scenario: No formulas

- **GIVEN** a voyage with SOF, OGV and crane rows
- **WHEN** the workbook is exported
- **THEN** no cell is a formula
- **TEST** `src/services/__tests__/document-engine.test.ts` › `S-9: with SOF, OGV and crane rows present no cell is a formula`

### Requirement: Three decimals in every number

Every computed number of the export MUST be shown with three decimals. The two exceptions are the empty volume
percent (`0.0`) and the hold number (`0`).

Sources: AT-13, NFR-12, ADR-0009

#### Scenario: Number formats

- **GIVEN** a voyage with data on all four sheets
- **WHEN** the workbook is exported
- **THEN** every numeric cell has the format `0.000` but for the two exceptions
- **TEST** `src/services/__tests__/document-engine.test.ts` › `AT-13: every numeric cell is 0.000`
- **TEST** `src/services/documents/__tests__/doc-text.test.ts` › `given a tonnage, when printed with fixed3`

### Requirement: The shape of the documents is reviewed

A change of a value, style, merge, width or print setting of an exported document MUST fail the build until its
reviewed snapshot is updated.

Sources: FR-09, ADR-0015

#### Scenario: Snapshots

- **GIVEN** the full and the empty voyage
- **WHEN** each document is exported in English and in Russian
- **THEN** each matches its reviewed snapshot
- **TEST** `src/services/__tests__/document-snapshot.test.ts` › `given the full voyage, when the workbook is exported in English`
- **TEST** `src/services/__tests__/document-snapshot.test.ts` › `given an empty voyage, when the four documents are exported as PDF`

### Requirement: Excel opens the file without a repair

The exported XLSX MUST open in Microsoft Excel without a warning about a damaged file.

Sources: NFR-14

#### Scenario: Reading the file back

- **GIVEN** an exported workbook
- **WHEN** it is read by an XLSX parser
- **THEN** it is read whole
- **TEST** `src/services/__tests__/document-engine.test.ts` › `produces a valid XLSX byte stream`

#### Scenario: Microsoft Excel itself

- **GIVEN** an exported workbook
- **WHEN** it is opened in Microsoft Excel
- **THEN** no repair is offered
- **GAP** no automated or recorded manual run in Microsoft Excel; the parser of the tests is ExcelJS, the library that writes the file
