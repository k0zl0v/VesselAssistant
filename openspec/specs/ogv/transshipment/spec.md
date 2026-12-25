# ogv/transshipment Specification

## Purpose

One entry that takes cargo out of the main vessel and puts it into the ocean-going vessel.

## Requirements

### Requirement: The cargo comes from the main vessel

The discharge form MUST take the cargo, SF and protein from the picked hold and MUST NOT let the operator edit them.

Sources: FR-21, AT-12, S-4

#### Scenario: The picked hold

- **GIVEN** hold 3 with SFM, SF 1.44, 4002 t
- **WHEN** it is picked in the form
- **THEN** the form shows the cargo, the SF and the tonnage, and has no control to change them
- **TEST** `src/components/__tests__/DischargeForm.test.tsx` › `S-4 step 1: the dialog shows the SF`
- **TEST** `src/components/__tests__/DischargeForm.test.tsx` › `S-4: SF and cargo are not editable`

### Requirement: One transaction for the whole transfer

A discharge into the ocean-going vessel MUST write the operation, the LIFO allocation, the layers, the receipt and,
with a crane, the crane line in one transaction. The hold is reduced by the scale weight; the corrected weight goes
to the crane sheet only.

Sources: FR-04, FR-06, FR-17, FR-21, FR-23, S-15, ADR-0002

#### Scenario: A discharge with a crane

- **GIVEN** hold 3 with 2825.000 t, VLADIMIR on top, and CRANE # 1 with the coefficient 1.060 for «ИЗ СЕБЯ»
- **WHEN** 500 t by scale go into hold 2 of AAI PRELUDE
- **THEN** hold 3 has 2325.000 t, hold 2 of the ocean-going vessel 1677.000 t, and the crane sheet has 500, 1.060 and 471.698
- **TEST** `e2e/specs/ogv-crane-discharge.spec.ts` › `S-15: discharge into the OGV with a crane`
- **TEST** `src/services/__tests__/ogv-vessel.test.ts` › `S-15: 500 t by scale from hold 3`

#### Scenario: No coefficient for the crane

- **GIVEN** a crane without a working coefficient for the mode on that date
- **WHEN** the discharge is submitted
- **THEN** it is blocked and nothing is written
- **TEST** `src/services/__tests__/ogv-vessel.test.ts` › `S-15: no working coefficient of the crane`
- **TEST** `src/components/__tests__/DischargeForm.test.tsx` › `no working coefficient for the mode`

#### Scenario: More than the hold has

- **GIVEN** hold 3 with 2825.000 t
- **WHEN** 2826 t are discharged with a crane
- **THEN** it is refused and nothing is written
- **TEST** `src/services/__tests__/ogv-vessel.test.ts` › `S-15: 2826 t with crane and OGV hold`

#### Scenario: A failure at the end of the write

- **GIVEN** the last statement of the batch fails
- **WHEN** the discharge is saved
- **THEN** no operation, allocation, layer change, receipt or crane line remains
- **TEST** `src/services/__tests__/ogv-vessel.test.ts` › `S-15: one transaction`
- **TEST** `src-tauri/tests/batch.rs` › `stale_remaining_tons_rolls_back`
