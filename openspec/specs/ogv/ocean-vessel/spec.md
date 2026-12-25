# ogv/ocean-vessel Specification

## Purpose

The ocean-going vessel under loading: its holds, cargo plan, receipts and sequence plan.

## Requirements

### Requirement: One ocean-going vessel per voyage

A voyage MUST have at most one ocean-going vessel, with a name, a status and holds with a planned tonnage each. A
blank name, no holds, a repeated or non-positive hold number and a negative plan MUST be refused.

Sources: FR-23, S-16

#### Scenario: A second vessel

- **GIVEN** a voyage with AAI PRELUDE
- **WHEN** another ocean-going vessel is registered
- **THEN** it is refused with `ogv.already_exists` and nothing is written
- **TEST** `src/services/__tests__/ogv-vessel.test.ts` › `S-16: a second ocean-going vessel`

#### Scenario: Malformed input

- **GIVEN** no ocean-going vessel yet
- **WHEN** it is registered with a blank name, no holds or a repeated hold number
- **THEN** it is refused
- **TEST** `src/services/__tests__/ogv-vessel-behaviour.test.ts` › `given a blank name, no holds or a repeated hold number`

### Requirement: Loaded, plan and remainder

The system MUST compute loaded, planned and remaining tonnage per hold of the ocean-going vessel and in total, with
receipts from barges and from the main vessel apart. A hold loaded over its plan MUST be marked «over plan»; that is
a normal state and MUST NOT block work.

Sources: FR-08, FR-23, S-16

#### Scenario: The control vessel

- **GIVEN** the demo voyage with AAI PRELUDE
- **WHEN** its screen is read
- **THEN** 56753.045 t came from barges and 2001.000 t from the main vessel, 58754.045 t of 69000.000 t in all, 10245.955 t remain, and holds 4 and 1 are over plan by 4.140 and 64.270 t
- **TEST** `src/services/__tests__/ogv-vessel.test.ts` › `barge 56 753.045 + main holds 2 001.000`
- **TEST** `src/services/__tests__/ogv-vessel.test.ts` › `holds 4 and 1 are over plan by 4.140 and 64.270`
- **TEST** `src/services/__tests__/ogv-vessel.test.ts` › `S-16: the OGV screen data`

### Requirement: Receipts from a barge

The operator MUST be able to record a receipt straight from a barge with its source, hold and tonnage above 0, and
to reverse it with a reason. A receipt that came from a discharge MUST be reversed only with that discharge.

Sources: FR-23, FR-10, S-16

#### Scenario: A barge receipt

- **GIVEN** the demo voyage
- **WHEN** 61.026 t are received into hold 7
- **THEN** the remainder of the hold and the totals are recalculated and the sequence step changes state
- **TEST** `src/services/__tests__/ogv-vessel.test.ts` › `S-16: a barge receipt of 61.026 t`

#### Scenario: No tonnage

- **GIVEN** the demo voyage
- **WHEN** a receipt of 0 or −5 t is recorded
- **THEN** it is refused and nothing is written
- **TEST** `src/services/__tests__/ogv-vessel.test.ts` › `t is rejected, nothing written`

#### Scenario: Reversing a barge receipt

- **GIVEN** a barge receipt entered by mistake
- **WHEN** it is reversed with a reason
- **THEN** the receipt is gone and the audit log keeps the row, the operator and the reason
- **TEST** `src/services/__tests__/receipt-crane-storno.test.ts` › `given a barge receipt of 500 t into OGV hold 7`
- **TEST** `src/components/__tests__/OgvCraneCorrections.test.tsx` › `given a barge receipt of 500 t`

#### Scenario: Reversing a receipt of a discharge

- **GIVEN** a receipt written by a discharge
- **WHEN** it is reversed as a barge receipt
- **THEN** it is refused with `ogv.receipt_of_discharge`
- **TEST** `src/services/__tests__/receipt-crane-storno.test.ts` › `given a receipt from a main-vessel hold`

### Requirement: The sequence plan follows the receipts

The state of a step of the sequence plan (done, current, pending) MUST be derived from the receipts and MUST NOT be
entered by the operator. Deleting a step MUST ask first.

Sources: FR-23

#### Scenario: Step states

- **GIVEN** a sequence plan of several steps
- **WHEN** receipts fill the first ones
- **THEN** filled steps are done, the first unfilled one is current and the rest are pending
- **TEST** `src/services/__tests__/ogv-vessel.test.ts` › `sequence plan: step state follows the receipts`
- **TEST** `src/services/__tests__/ogv-vessel.test.ts` › `two steps on one hold split its receipts in order`

#### Scenario: Deleting a step

- **GIVEN** a plan of two steps
- **WHEN** the delete of step 2 is pressed
- **THEN** the screen asks first and keeps the step unless confirmed
- **TEST** `src/components/__tests__/OgvCraneCorrections.test.tsx` › `given a sequence plan of two steps`
