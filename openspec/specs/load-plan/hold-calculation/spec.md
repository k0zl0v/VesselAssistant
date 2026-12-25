# load-plan/hold-calculation Specification

## Purpose

The figures of the Load Plan per hold and per voyage, computed from lots, operations and the stowage factor of each
hold.

## Requirements

### Requirement: Remainder and empty space at 98 %

For every hold the system MUST compute the tonnage loaded, discharged and left, the capacity as volume × 0.98 / SF
of that hold, and the empty space as capacity minus remainder. The voyage total of empty space MUST add only
positive values. The result MUST match the control workbook within 0.001.

Sources: FR-05, FR-20, AT-01, AT-02, AT-11, S-3, S-4

#### Scenario: The control voyage

- **GIVEN** the five holds of TZ Appendix C with their lots and the discharges of 1177 t and 824 t
- **WHEN** the voyage is calculated
- **THEN** 23683.955 t are aboard, 2001.000 t discharged, the empty space at 98 % is 15881.924 t and every hold matches the workbook
- **TEST** `src/services/__tests__/calculation.test.ts` › `On Board = 23683.955`
- **TEST** `src/services/__tests__/calculation.test.ts` › `Total Empty Space 98% = 15881.924`
- **TEST** `src/services/__tests__/calculation.test.ts` › `matches per-hold remain / capacity / empty-space`

#### Scenario: Before any discharge

- **GIVEN** the voyage NORD STAR with one lot per hold
- **WHEN** the hold table is shown
- **THEN** 25684.955 t are aboard and the empty space at 98 % is 13880.924 t
- **TEST** `src/services/__tests__/reference.test.ts` › `S-3: vessel, holds and voyage created through the services`
- **TEST** `src/components/__tests__/HoldTable.test.tsx` › `S-3: the totals row reads on board`

#### Scenario: A discharge recalculates the plan

- **GIVEN** the voyage NORD STAR loaded
- **WHEN** 1177 t leave hold 3 and 824 t leave hold 5
- **THEN** the Load Plan shows the new remainders and empty space without a manual transfer
- **TEST** `e2e/specs/s-04-ogv-discharge.spec.ts` › `S-4: OGV discharge recalculates the load plan`

#### Scenario: One cargo with a different SF per hold

- **GIVEN** the same cargo in two holds with SF 1.226 and 1.30
- **WHEN** the voyage is calculated
- **THEN** each hold uses its own SF
- **TEST** `src/services/__tests__/calculation.test.ts` › `AT-11: per-hold SF for the same cargo`

### Requirement: The 100 % figure is a reference only

The system MUST compute the empty space at 100 % for comparison with the workbook, apart from the working figure at
98 %. The operator MUST NOT be offered a control for the fill percent.

Sources: FR-05

#### Scenario: Both figures

- **GIVEN** the control voyage
- **WHEN** it is calculated
- **THEN** the empty space at 100 % is 16689.390 t beside 15881.924 t at 98 %
- **TEST** `src/services/__tests__/calculation.test.ts` › `Total Empty Space 100%`

### Requirement: Volume left for the next barge

For every hold the system MUST compute the filled share of its volume and the free volume in m³ from the cargo left
and the SF of each lot.

Sources: FR-05, S-19

#### Scenario: The control voyage

- **GIVEN** the control voyage
- **WHEN** the ship profile is shown
- **THEN** hold 5 is 44.7 % full with 5959.105 m³ free, and holds 1–4 have 4462.420, 2515.802, 6681.800 and 3383.810 m³ free
- **TEST** `src/services/__tests__/calculation.test.ts` › `S-19: given the Appendix C voyage of the working file, when the load plan is calculated, then the free volume`
- **TEST** `src/services/__tests__/calculation.test.ts` › `S-19: given the Appendix C voyage of the working file, when the load plan is calculated, then hold №5`
- **TEST** `src/components/__tests__/ShipProfile.test.tsx` › `draws holds stern`

### Requirement: A hold without an SF is not calculated

Without an SF, or with an SF of 0, the system MUST NOT compute the capacity and the empty space of the hold. The
hold table MUST mark the hold «SF not set» and leave it out of the totals.

Sources: FR-08, S-3

#### Scenario: The hold table

- **GIVEN** a hold without an SF
- **WHEN** the hold table is shown in Russian
- **THEN** the hold is marked «не задан SF», its capacity and empty space are «—»
- **TEST** `src/components/__tests__/HoldTable.test.tsx` › `S-3 rejection: under the Russian interface`
- **TEST** `src/services/__tests__/calculation.test.ts` › `leaves capacity null when SF is not configured`

#### Scenario: A zero SF

- **GIVEN** a calculation with SF 0
- **WHEN** it runs
- **THEN** it is refused instead of dividing by zero
- **TEST** `src/calc/__tests__/capacity.test.ts` › `throws on SF = 0`

### Requirement: A negative remainder is shown as an error

A negative remainder MUST be highlighted as an error in its own cell.

Sources: FR-08

#### Scenario: The remainder cell

- **GIVEN** a hold whose remainder is negative
- **WHEN** the hold table is shown
- **THEN** that cell is marked negative and the others are not
- **TEST** `src/components/__tests__/HoldTable.test.tsx` › `FR-08: a negative RemainHold`
