# documents/revisions Specification

## Purpose

The history of what was exported, by whom and where it was saved.

## Requirements

### Requirement: Every saved export is a revision

A successful export MUST add a revision with its number per document type, time, operator, path and size. A
cancelled dialog and a failed write MUST NOT add one.

Sources: FR-09, S-9

#### Scenario: Two exports

- **GIVEN** a voyage
- **WHEN** the workbook is exported twice
- **THEN** the history shows revision 2 above revision 1, each with its time, operator, path and size
- **TEST** `src/components/documents/__tests__/RevisionHistory.test.tsx` › `S-9: the XLSX export saves the file`
- **TEST** `src/components/documents/__tests__/RevisionHistory.test.tsx` › `S-9: a second export of the same voyage`

#### Scenario: Cancelled or failed

- **GIVEN** the save dialog
- **WHEN** it is closed without a file, or the write fails
- **THEN** no revision is added
- **TEST** `src/components/documents/__tests__/RevisionHistory.test.tsx` › `S-9: a save dialog closed without a file`
- **TEST** `src/services/__tests__/document-revisions.test.ts` › `a failed write records nothing`

#### Scenario: Finding the file

- **GIVEN** a saved export
- **WHEN** the notice is shown
- **THEN** it names the file and its revision and opens its folder
- **TEST** `src/components/documents/__tests__/ExportNotice.test.tsx` › `the Load Plan export names the saved file`
