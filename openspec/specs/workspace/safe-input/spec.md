# workspace/safe-input Specification

## Purpose

Entering numbers and times on a moving ship without losing or distorting them.

## Requirements

### Requirement: Numbers are typed, not computed

A numeric field MUST accept a decimal comma or point and digit groups, MUST NOT change under the mouse wheel, and
MUST refuse text that is no number, a formula included, instead of guessing.

Sources: FR-22, ADR-0010

#### Scenario: What is read

- **GIVEN** a tonnage field
- **WHEN** `1 200,5` is typed or pasted
- **THEN** it is read as 1200.5
- **TEST** `src/calc/__tests__/input.test.ts` › `reads a decimal comma and a decimal point alike`
- **TEST** `src/components/__tests__/AddLotForm.test.tsx` › `PROJ-0021/04: a pasted 1 200.000`

#### Scenario: What is refused

- **GIVEN** a numeric field
- **WHEN** empty or malformed text is entered
- **THEN** it is no number and the form does not save it
- **TEST** `src/calc/__tests__/input.test.ts` › `rejects empty and malformed text`

#### Scenario: The mouse wheel

- **GIVEN** a filled tonnage field
- **WHEN** the wheel turns over it
- **THEN** the value does not change
- **TEST** `src/components/__tests__/AddLotForm.test.tsx` › `PROJ-0021/04: tons, SF and plan are one text numeric field`

### Requirement: Times are typed without a colon

A time field MUST read `0830`, `830`, `8.30` and `8:30` as 08:30 and MUST keep `24:00`.

Sources: FR-07, ADR-0010

#### Scenario: Fast entry

- **GIVEN** a time field
- **WHEN** `0830` is typed
- **THEN** it becomes `08:30`
- **TEST** `src/calc/__tests__/input.test.ts` › `reads 0830, 830, 8.30`
- **TEST** `src/components/__tests__/SofPage.test.tsx` › `takes 0830 and 1215 without a colon`

### Requirement: Typed data is not lost by accident

A form with typed data MUST ask before it is closed by Escape or the close button, and a click beside it MUST NOT
close it.

Sources: FR-08, ADR-0010

#### Scenario: Escape on a filled form

- **GIVEN** a form with typed data
- **WHEN** Escape is pressed
- **THEN** the form asks, and keeps the data unless it is discarded
- **TEST** `src/components/__tests__/Dialog.test.tsx` › `Escape on a form with typed data asks`
- **TEST** `src/components/__tests__/Dialog.test.tsx` › `a click beside a form never closes it`
