# cranes/shift-sheet Specification

## Purpose

The crane sheet of a shift: scale weights, corrected weights and the difference.

## Requirements

### Requirement: Corrected weight is the scale weight over the coefficient

For each crane and mode the system MUST compute the corrected weight as scale weight divided by the working
coefficient of the shift date, and MUST show the scale total, the corrected total and the difference. All lines of a
shift MUST be written in one transaction.

Sources: FR-06, AT-03, S-8

#### Scenario: One weight

- **GIVEN** a working coefficient of 1.130
- **WHEN** 2154 t are entered
- **THEN** the corrected weight is 1906.195 t
- **TEST** `src/services/__tests__/crane.test.ts` › `corrected = scale ÷ working coefficient`

#### Scenario: The whole shift

- **GIVEN** the eight weights of the control shift
- **WHEN** it is recorded
- **THEN** the totals are 8835.000 and 8405.971 and the difference is −429.029
- **TEST** `src/services/__tests__/crane.test.ts` › `records the whole §2 shift`

#### Scenario: A line fails

- **GIVEN** a shift whose last line cannot be written
- **WHEN** it is saved
- **THEN** no line and no audit row remain
- **TEST** `src/services/__tests__/crane.test.ts` › `S-8: the shift is one batch`

### Requirement: The coefficient is frozen on the line

A shift line MUST keep the coefficient it was computed with. A later working value MUST NOT change past shifts.

Sources: FR-06, S-17

#### Scenario: A new value after the shift

- **GIVEN** a recorded shift
- **WHEN** a new working coefficient is accepted
- **THEN** the lines of the shift do not change
- **TEST** `src/services/__tests__/crane.test.ts` › `freezes the coefficient on the line`

### Requirement: A shift without a coefficient or a weight is refused

The system MUST refuse the whole shift when a line has no working coefficient for its crane, mode and date, or a
weight that is not above 0.

Sources: FR-08, S-8

#### Scenario: Before the first value

- **GIVEN** «ПРЯМОЙ ВАРИАНТ» has a value from 2025-10-19
- **WHEN** a shift of 2025-10-18 is saved
- **THEN** it is refused and no line is written
- **TEST** `src/services/__tests__/crane.test.ts` › `S-8: a shift dated 2025-10-18`

#### Scenario: A negative weight

- **GIVEN** the shift form
- **WHEN** a weight of 0 or below is saved
- **THEN** it is refused
- **TEST** `src/services/__tests__/crane.test.ts` › `S-8: a negative scale weight`
- **TEST** `src/services/__tests__/crane.test.ts` › `rejects non-positive scale weights`

### Requirement: Corrected weight never reaches the holds

The hold remainders and the Load Plan MUST use the scale weight. The corrected weight MUST appear only on the crane
sheet and in its document.

Sources: FR-06, S-8

#### Scenario: A recorded shift

- **GIVEN** a voyage with cargo aboard
- **WHEN** a shift is recorded
- **THEN** remainders and layers do not change
- **TEST** `src/services/__tests__/crane.test.ts` › `S-8: a recorded shift leaves hold remainders`

### Requirement: A shift line can be reversed

A shift line MUST be reversible with a reason. A line written by a crane discharge MUST be removed only with that
discharge.

Sources: FR-10, ADR-0007

#### Scenario: A manual line

- **GIVEN** lines of 1060 t and 530 t
- **WHEN** the first is reversed with a reason
- **THEN** the total keeps 530 t and the audit log has the line and the reason
- **TEST** `src/services/__tests__/receipt-crane-storno.test.ts` › `given two shift lines of 1060 t and 530 t`
- **TEST** `src/components/__tests__/OgvCraneCorrections.test.tsx` › `given shift lines of 1060 t and 530 t`

#### Scenario: A line of a discharge

- **GIVEN** a line a crane discharge wrote
- **WHEN** it is reversed alone
- **THEN** it is refused with `crane.shift_of_discharge`
- **TEST** `src/services/__tests__/receipt-crane-storno.test.ts` › `given the line a crane discharge wrote`
