# documents/pdf-export Specification

## Purpose

The PDF of the voyage documents, ready to print and sign.

## Requirements

### Requirement: The four documents in one PDF

The system MUST export the Load Plan, SOF, OGV and crane correction as PDF with the totals of the workbook and three
decimals. Each document MUST start on its own page with its own page numbers.

Sources: FR-09, AT-06, S-9, ADR-0009

#### Scenario: The PDF opens and agrees with the workbook

- **GIVEN** the voyage NORD STAR after its discharges
- **WHEN** the PDF is exported
- **THEN** a parser opens it, each document starts a page and the totals equal those of the workbook
- **TEST** `src/services/__tests__/document-print.test.ts` › `S-9: the PDF opens in a parser`
- **TEST** `src/services/__tests__/document-print.test.ts` › `S-9: the PDF carries the same totals`

#### Scenario: The built application

- **GIVEN** the production build under its content security policy
- **WHEN** the four documents and the SOF alone are saved as PDF
- **THEN** the files are written in the chosen language
- **TEST** `e2e/specs/s-09-pdf-export.spec.ts` › `S-9: the Documents screen saves the four documents`

### Requirement: The SOF can be signed

The printed SOF MUST name the event types in words, repeat its table header on every page and end with signature
blocks for the Master and the Agent.

Sources: FR-07, FR-09, AT-06

#### Scenario: A signable SOF

- **GIVEN** a voyage with a long journal
- **WHEN** its SOF is exported
- **THEN** categories are words, the header repeats and the signature blocks close the document
- **TEST** `src/services/__tests__/document-print.test.ts` › `S-9: the SOF of the PDF is signable`
- **TEST** `src/services/__tests__/document-print.test.ts` › `a long journal flows onto more pages`
- **TEST** `src/services/__tests__/pdf-layout.test.ts` › `given a table longer than a page`
- **TEST** `src/services/__tests__/document-print.test.ts` › `a signature block for the Master and the Agent`

### Requirement: Printing from the screen

Printing a screen MUST leave out the navigation and the controls and MUST use the day palette at 100 %, whatever
theme and scale are on.

Sources: FR-09, ADR-0005

#### Scenario: Print of three screens

- **GIVEN** a night theme and a scale above 100 %
- **WHEN** the Load Plan, SOF and OGV screens are printed
- **THEN** only the document is printed, in the day palette
- **TEST** `e2e/specs/display-themes-print.spec.ts` › `print: Load Plan, SOF and OGV`
