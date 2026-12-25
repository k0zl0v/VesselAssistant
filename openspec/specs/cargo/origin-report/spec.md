# cargo/origin-report Specification

## Purpose

Whose cargo is aboard and which source vessels each discharge closed, on screen and as a file for the customs.

## Requirements

### Requirement: Remainder by source vessel

The system MUST show, for the voyage, what is left of each source vessel, the layers of each hold from the top down,
and the lots each discharge wrote off. The remainders by source MUST add up to the remainder of the hold.

Sources: FR-18, FR-21, AT-12, S-6

#### Scenario: After two discharges

- **GIVEN** DIANA MARIA 1600 t below VELES 1200 t, then discharges of 500 t and 900 t
- **WHEN** the layer screen is open
- **THEN** it shows DIANA MARIA 1400.000 and VELES 0.000; operation 1 took VELES 500.000, operation 2 took VELES 700.000 and DIANA MARIA 200.000
- **TEST** `src/components/__tests__/CargoLayersPage.test.tsx` › `S-6: remains by source`
- **TEST** `src/components/__tests__/CargoLayersPage.test.tsx` › `S-6: write-offs`
- **TEST** `src/services/__tests__/discharge-history.test.ts` › `S-6: remainders by source add up`

#### Scenario: What a discharge can take

- **GIVEN** a hold with lots of several vessels
- **WHEN** the cargo available for a discharge is read
- **THEN** it is the sum of the layers left, per source vessel
- **TEST** `src/services/__tests__/ogv.test.ts` › `availableBySource sums remaining_tons`

### Requirement: The report is exported with the values of the screen

The origin report MUST be exported as XLSX and as PDF with the values the screen shows, and each export MUST be
recorded as a revision.

Sources: FR-09, FR-18, S-6

#### Scenario: XLSX and PDF

- **GIVEN** the state after the two discharges
- **WHEN** the report is exported in both formats
- **THEN** both files carry DIANA MARIA 1400.000, VELES 0.000 and the write-offs per operation
- **TEST** `src/services/__tests__/document-print.test.ts` › `S-6: the XLSX holds the screen values`
- **TEST** `src/services/__tests__/document-print.test.ts` › `S-6: the XLSX lists the write-offs per operation`
- **TEST** `src/services/__tests__/document-print.test.ts` › `S-6: the PDF opens and carries the same values`
- **TEST** `src/components/layers/__tests__/CargoOriginExport.test.tsx` › `S-6: XLSX in the UI language`
