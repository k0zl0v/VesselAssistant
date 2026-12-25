# cargo/lifo-discharge Specification

## Purpose

Which cargo a discharge takes: the top layer of the hold first, down to the next one, never a layer the operator
picks.

## Requirements

### Requirement: A discharge writes off the top layer first

A discharge from a hold MUST be written off the layer with the highest load sequence, and any excess off the next
one below. The system MUST store the allocation operation → layer → lot → source vessel → tonnage. LIFO applies
inside one hold.

Sources: FR-17, FR-21, AT-07, AT-08, S-5

#### Scenario: Within the top layer

- **GIVEN** DIANA MARIA 1600 t below VELES 1200 t
- **WHEN** 500 t are discharged
- **THEN** VELES has 700.000 t left and DIANA MARIA 1600.000 t
- **TEST** `src/calc/__tests__/discharge.test.ts` › `AT-07: discharging 500 t`
- **TEST** `src/services/__tests__/ogv.test.ts` › `AT-07: discharge 500 t`

#### Scenario: Across two layers

- **GIVEN** VELES 700 t above DIANA MARIA 1600 t
- **WHEN** 900 t are discharged
- **THEN** VELES gives 700.000 t and DIANA MARIA 200.000 t, leaving 0.000 and 1400.000
- **TEST** `src/calc/__tests__/discharge.test.ts` › `AT-08: subsequent 900 t`
- **TEST** `src/services/__tests__/ogv.test.ts` › `AT-08: subsequent 900 t`
- **TEST** `src/services/__tests__/ogv.test.ts` › `S-5: discharge_allocations keep`

#### Scenario: Another hold has a newer layer

- **GIVEN** a newer layer in hold 2
- **WHEN** hold 1 is discharged
- **THEN** only layers of hold 1 are written off
- **TEST** `src/calc/__tests__/calc-behaviour.test.ts` › `given a newer layer in another hold`

### Requirement: No partial discharge

A discharge larger than the cargo left in the hold MUST be refused whole. The message MUST name the hold number and
the missing tonnage in the language of the interface.

Sources: FR-08, FR-17, S-4, S-5

#### Scenario: One tonne short

- **GIVEN** hold 3 with 4002 t
- **WHEN** 4003 t are entered
- **THEN** the form names hold 3 and 1.000 t in the interface language, the button is blocked, and nothing is written
- **TEST** `src/components/__tests__/DischargeForm.test.tsx` › `4003 t from hold 3 (4002 t aboard)`
- **TEST** `src/services/__tests__/ogv.test.ts` › `4003 t from hold 3 (4002 t aboard)`
- **TEST** `e2e/specs/s-04-ogv-discharge.spec.ts` › `a short hold is rejected whole in Russian`

#### Scenario: A third discharge past the remainder

- **GIVEN** 1400 t of DIANA MARIA left
- **WHEN** 1401 t are discharged
- **THEN** it is refused and the layer keeps 1400.000 t
- **TEST** `src/services/__tests__/ogv.test.ts` › `S-5 rejection: a third discharge of 1401 t`

#### Scenario: The layer changed since it was read

- **GIVEN** a layer another write changed after the preview
- **WHEN** the discharge is saved
- **THEN** it is refused with `batch.stale` and nothing is written
- **TEST** `src/services/__tests__/ogv.test.ts` › `hypothesis 11: a layer written between`

### Requirement: The operator cannot pick a layer

The system MUST NOT offer a way to discharge a lower layer while a higher one has cargo. It MUST show the write-off
it is about to make before the discharge is saved.

Sources: FR-17

#### Scenario: Layer screen

- **GIVEN** a hold with several layers
- **WHEN** the layer screen is open
- **THEN** only whole holds can be selected and the next layer to be written off is marked
- **TEST** `src/components/__tests__/CargoLayersPage.test.tsx` › `offers no way to pick a lower layer`
- **TEST** `src/components/__tests__/CargoLayersPage.test.tsx` › `stacks each hold top layer first`

#### Scenario: Preview equals result

- **GIVEN** a discharge being typed
- **WHEN** it is submitted
- **THEN** the stored allocation equals the previewed one
- **TEST** `src/components/__tests__/DischargeForm.test.tsx` › `previews LIFO top-down as a dry run`

### Requirement: A discharge is reversed from the last one back

Only the last operation of a hold MUST be reversible, and only with a reason. The reversal MUST restore the layers
and remove the OGV receipt and the crane line written with the discharge.

Sources: FR-10, FR-17, ADR-0007

#### Scenario: The last discharge

- **GIVEN** two discharges of a hold
- **WHEN** the last one is reversed with a reason
- **THEN** its layers are restored and the audit log keeps the old rows with the reason
- **TEST** `src/services/__tests__/corrections.test.ts` › `restores the LIFO layers, removes the allocations`
- **TEST** `src/services/__tests__/ogv-operations-behaviour.test.ts` › `given a discharge that emptied the top layer`
- **TEST** `src/services/__tests__/corrections.test.ts` › `removes the OGV receipt and the crane-sheet line`

#### Scenario: An earlier discharge

- **GIVEN** the same two discharges
- **WHEN** the first one is reversed
- **THEN** it is refused with `discharge.not_last` until the later one is reversed
- **TEST** `src/services/__tests__/corrections.test.ts` › `only the last discharge of a hold is reversed`
- **TEST** `src/components/__tests__/Corrections.test.tsx` › `the discharge history offers storno on the last discharge`
