# cargo/shifting Specification

## Purpose

Moving cargo between two holds of the main vessel without losing its origin, and reversing such a move.

## Requirements

### Requirement: Shifted cargo keeps its origin

A shifting MUST take cargo off the source hold by LIFO and put it on top of the target hold as layers of the same
lots and source vessels. It MUST NOT count as a discharge.

Sources: FR-04, FR-17, ADR-0011

#### Scenario: A shift and a later discharge

- **GIVEN** two holds with cargo
- **WHEN** cargo is shifted from the first to the second and the second is then discharged
- **THEN** the shifted layers go first and still name their source vessel
- **TEST** `src/services/__tests__/operations.test.ts` › `shifting takes LIFO off the source`
- **TEST** `src/services/__tests__/operations.test.ts` › `a later discharge of the target writes the shifted layers off LIFO`

#### Scenario: Load Plan after a shift

- **GIVEN** a shifting and a discharge
- **WHEN** the Load Plan is exported
- **THEN** in every hold row Loaded − Discharged + Shifted equals Remain
- **TEST** `src/services/__tests__/shifting-storno.test.ts` › `given a shifting 1 → 2 and a discharge`

### Requirement: An impossible shift is refused

The system MUST refuse a shift into the same hold, of no tonnage or of more than the source holds, and MUST ask for
a confirmation when the target would exceed 98 %.

Sources: FR-04, FR-08

#### Scenario: Refusals

- **GIVEN** two holds
- **WHEN** the source equals the target, the tonnage is 0 or exceeds the remainder
- **THEN** the shift is refused and nothing changes
- **TEST** `src/services/__tests__/operations.test.ts` › `refuses the same hold, no tonnage`

#### Scenario: Overloaded target

- **GIVEN** a target without room for the cargo
- **WHEN** the shift is submitted
- **THEN** the dialog asks for the confirmation and shifts once it is given
- **TEST** `src/components/__tests__/ReferenceOperations.test.tsx` › `an overloaded target asks for the confirmation`

### Requirement: A shifting is reversed while it is the last one

A shifting MUST be reversible with a reason while no later operation moved cargo of either hold. The reversal MUST
return the figures to their state before the shift.

Sources: FR-04, FR-10, S-23, ADR-0013

#### Scenario: Wrong target hold

- **GIVEN** an open voyage with 700 t shifted from hold 1 to hold 2
- **WHEN** the shifting is reversed with the reason «wrong target hold»
- **THEN** hold 1 has the 700 t back, the shifted layers are gone from hold 2 and the audit log keeps the rows with the reason
- **TEST** `src/services/__tests__/shifting-storno.test.ts` › `S-23: given «открытый рейс`

#### Scenario: A discharge came after

- **GIVEN** a discharge from hold 2 after the shift
- **WHEN** the shifting is reversed
- **THEN** it is refused with `shift.not_last` until the discharge is reversed
- **TEST** `src/services/__tests__/shifting-storno.test.ts` › `S-23: given «после перештивки была выгрузка`
- **TEST** `src/components/__tests__/ReferenceLifecycle.test.tsx` › `S-23: given shiftings and a discharge`

#### Scenario: No right or no reason

- **GIVEN** a shifting
- **WHEN** it is reversed by a viewer, without a reason, or by an operator on a closed voyage
- **THEN** it is refused; a verified supervisor with a reason succeeds on the closed voyage
- **TEST** `src/services/__tests__/shifting-storno.test.ts` › `S-23: given a shifting, when «причина пустая»`
- **TEST** `src/services/__tests__/shifting-storno.test.ts` › `S-23: given a closed voyage`
