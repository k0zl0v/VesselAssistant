# load-plan/hold-parameters Specification

## Purpose

The cargo and the stowage factor a hold has for one voyage.

## Requirements

### Requirement: SF belongs to the hold and the lot

The operator MUST be able to set the cargo and SF of a hold before the first lot. Without that, the first lot of a
cargo in the hold MUST set them. Later lots MUST keep their own SF without changing the parameters. The
parameters serve the hold while it is empty; the cargo aboard is counted by the SF of its lots.

Sources: FR-20, AT-11, S-3

#### Scenario: SF before any cargo

- **GIVEN** an empty hold
- **WHEN** its volume, cargo and SF are saved in the hold form
- **THEN** the calculation uses that SF before any lot exists
- **TEST** `src/services/__tests__/corrections.test.ts` › `S-3: a hold defined before any lot carries its SF`
- **TEST** `src/components/__tests__/Corrections.test.tsx` › `S-3: the hold form takes the volume`

#### Scenario: The first lot sets it

- **GIVEN** a hold without parameters
- **WHEN** a lot is loaded
- **THEN** its SF and protein become those of the hold
- **TEST** `src/services/__tests__/cargo-lot.test.ts` › `auto-creates hold_cargo_parameters on the first lot`

#### Scenario: An SF without a cargo

- **GIVEN** the hold form
- **WHEN** an SF is entered without a cargo
- **THEN** the form refuses it and nothing is written
- **TEST** `src/components/__tests__/Corrections.test.tsx` › `S-3: an SF without a cargo is refused`

### Requirement: Changing the parameters is a correction

Changing an SF already set MUST require a reason and keep both values in the audit log. The cargo of a hold that has
lots MUST NOT be switched.

Sources: FR-10, FR-20

#### Scenario: Changing the SF

- **GIVEN** a hold with an SF
- **WHEN** it is changed without and then with a reason
- **THEN** the first try is refused; the second is stored with the old and the new SF in the audit log
- **TEST** `src/services/__tests__/corrections.test.ts` › `changing an SF already set needs a reason`

#### Scenario: Switching the cargo under lots

- **GIVEN** a hold with lots
- **WHEN** its cargo is changed
- **THEN** it is refused with `hold.cargo_has_lots`
- **TEST** `src/services/__tests__/corrections.test.ts` › `the cargo of a hold that already has lots is not switched`
- **TEST** `src/services/__tests__/cargo-lot-behaviour.test.ts` › `given a hold with lots, when its cargo is changed`

#### Scenario: Volume and SF in one save

- **GIVEN** a hold on the voyage
- **WHEN** the volume and the SF are edited together and one write fails
- **THEN** neither value changes
- **TEST** `src/services/__tests__/reference-lifecycle.test.ts` › `S-3: given a hold edit that fails inside the batch`
