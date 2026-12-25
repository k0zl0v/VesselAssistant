# cargo/lots Specification

## Purpose

Entering a cargo lot into a hold, and correcting or reversing it.

## Requirements

### Requirement: A lot becomes the top layer of its hold

Saving a lot MUST write the lot, its layer and its loading operation in one transaction, with the next load sequence
of that hold. The hold figures MUST refresh without reloading the screen.

Sources: FR-03, FR-17, S-1

#### Scenario: A second barge over the first

- **GIVEN** hold with DIANA MARIA, 1600 t, load sequence 1
- **WHEN** a VELES lot of 1200 t is entered through the form
- **THEN** VELES is layer 2 above DIANA MARIA, the hold remainder is 2800.000 and the audit log names the operator
- **TEST** `e2e/specs/s-01-load-lot.spec.ts` › `S-1: a VELES lot is loaded over DIANA MARIA`
- **TEST** `src/services/__tests__/cargo-lot.test.ts` › `assigns increasing load_sequence per`

#### Scenario: A failure in the middle of the write

- **GIVEN** the last statement of the batch fails
- **WHEN** a lot is saved
- **THEN** no lot, layer or hold SF remains
- **TEST** `src/services/__tests__/cargo-lot.test.ts` › `a failure on the last statement of the batch leaves no lot`

#### Scenario: Wrong tonnage or an unknown hold

- **GIVEN** an open voyage
- **WHEN** a lot of 0 t or for an unknown hold is saved
- **THEN** it is refused and nothing is written
- **TEST** `src/services/__tests__/cargo-lot.test.ts` › `rejects SF <= 0 and a non-positive tonnage`
- **TEST** `src/services/__tests__/cargo-lot-behaviour.test.ts` › `given planned 0 t, when corrected`
- **TEST** `src/services/__tests__/cargo-lot.test.ts` › `unknown hold`

### Requirement: An overload needs an explicit confirmation

A lot that takes the hold over its capacity at 98 % MUST NOT be saved until the operator confirms the overload. The
question MUST name the hold, the capacity and the excess.

Sources: FR-03, FR-08, AT-05, S-2

#### Scenario: One tonne too much

- **GIVEN** hold 1 of 1000 m³ with SF 1.25 (capacity 784.000 t) and 500 t aboard
- **WHEN** a lot of 285 t is entered
- **THEN** the form shows hold 1, 784.000 t and an excess of 1.000 t, and saving is blocked; after a cancel nothing is saved
- **TEST** `src/components/__tests__/AddLotForm.test.tsx` › `S-2: 285 t over lot A`
- **TEST** `src/services/__tests__/cargo-lot.test.ts` › `overshoot → throws AppError lot.add_overload`

#### Scenario: The operator confirms

- **GIVEN** the same overload
- **WHEN** the operator ticks the confirmation and saves
- **THEN** the lot is on top, the remainder is 785.000 and the empty space is −1.000
- **TEST** `src/components/__tests__/AddLotForm.test.tsx` › `S-2: acknowledge`
- **TEST** `src/components/__tests__/AddLotForm.test.tsx` › `S-2: after the acknowledged lot B`

#### Scenario: Exactly full

- **GIVEN** an empty hold with a capacity of 784.000 t
- **WHEN** a lot of 784 t is entered
- **THEN** it is saved without a question
- **TEST** `src/components/__tests__/AddLotForm.test.tsx` › `S-2 boundary: 784 t`

### Requirement: Wheat protein comes from a closed list

For a cargo flagged as wheat the protein MUST be one of 10.5, 11.5, 12.5 and 13.5 %. Any other value MUST be refused
on every way in: the form, the service, the database schema, the Excel import and the voyage file. Other cargoes
need no protein.

Sources: FR-19, AT-10, S-1

#### Scenario: The form

- **GIVEN** a wheat cargo and a cargo that is not wheat
- **WHEN** the lot form is opened for each
- **THEN** wheat offers exactly the four grades and the other cargo asks for none
- **TEST** `src/components/__tests__/AddLotForm.test.tsx` › `FR-19: WHEAT offers exactly the protein grades`
- **TEST** `src/components/__tests__/AddLotForm.test.tsx` › `H-34: protein is asked by the cargo flag`

#### Scenario: Past the form

- **GIVEN** an open voyage
- **WHEN** protein 12 is given to the service or written to the table
- **THEN** it is refused with `protein.invalid` by the service and by the schema
- **TEST** `src/services/__tests__/cargo-lot.test.ts` › `S-1 rejection: protein`
- **TEST** `src-tauri/tests/migrations.rs` › `protein_guard_accepts_the_allowed_set_and_null_only`

#### Scenario: An allowed grade is kept

- **GIVEN** a wheat lot with 12.5 %
- **WHEN** it is saved
- **THEN** the grade is stored on the lot and printed in the documents
- **TEST** `src/services/__tests__/cargo-lot.test.ts` › `is stored on the lot and on hold_cargo_parameters`
- **TEST** `src/services/__tests__/document-engine.test.ts` › `under Cargo / Protein`

### Requirement: An untouched lot can be corrected or reversed

The operator MUST be able to correct or reverse a lot from which nothing was discharged or shifted, with a reason. A
lot that was partly discharged or shifted MUST be refused until those operations are reversed.

Sources: FR-03, FR-10, ADR-0007

#### Scenario: Correcting a tonnage

- **GIVEN** a lot nothing was taken from
- **WHEN** its tonnage is corrected with a reason
- **THEN** the load sequence is kept, the layer follows and the audit log has both values
- **TEST** `src/services/__tests__/corrections.test.ts` › `corrects the tonnage in place`
- **TEST** `src/components/__tests__/Corrections.test.tsx` › `corrects the lot tonnage in place`

#### Scenario: Reversing a lot with discharges

- **GIVEN** a lot a discharge wrote off
- **WHEN** it is reversed
- **THEN** it is refused with `lot.has_discharges` until those discharges are reversed
- **TEST** `src/services/__tests__/corrections.test.ts` › `a lot with discharges is refused`

#### Scenario: Reversing an untouched lot

- **GIVEN** a lot nothing was taken from
- **WHEN** it is reversed with a reason
- **THEN** the lot and its layer are gone and the audit log keeps them with the reason
- **TEST** `src/services/__tests__/corrections.test.ts` › `reverses an untouched lot`
- **TEST** `e2e/specs/storno-correction.spec.ts` › `a wrong discharge and a wrong lot are reversed`

#### Scenario: A part of the lot was shifted

- **GIVEN** a lot partly moved to another hold
- **WHEN** it is corrected or reversed
- **THEN** it is refused with `lot.shifted`
- **TEST** `src/services/__tests__/operations.test.ts` › `a lot part of which was shifted is neither corrected nor reversed`
