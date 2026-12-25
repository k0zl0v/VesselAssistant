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

### Requirement: A hold with two cargoes is counted once

The calculation MUST return exactly one row per hold, whatever number of cargoes it holds, and the voyage totals MUST
equal the sums over lots, discharges and layers.

Sources: FR-05, FR-20, AT-01

#### Scenario: Two cargoes in hold 1

- **GIVEN** hold 1 of 10 000 m³ with 1000 t of one cargo, SF 1.25, and 1000 t of another, SF 1.6
- **WHEN** the voyage is calculated
- **THEN** hold 1 is one row with 2000 t, 2850 m³ taken and 28.5 % filled, and the voyage has 2000 t on board
- **TEST** `src/services/__tests__/calculation.test.ts` › `given 1000 t of SF 1.25 and 1000 t of another cargo of SF 1.6`

#### Scenario: One cargo with one SF

- **GIVEN** the control voyage of TZ Appendix C
- **WHEN** it is calculated
- **THEN** the control values do not change
- **TEST** `src/services/__tests__/calculation.test.ts` › `Total Empty Space 98% = 15881.924`

### Requirement: Every layer is counted by its own SF

The volume a hold has taken MUST be the sum of tonnage × SF over its layers. An empty hold MUST use the SF of its
parameters.

Sources: FR-05, FR-20

#### Scenario: Two layers of one grain

- **GIVEN** a hold of 10 000 m³ with 1000 t of SF 1.3 and 1000 t of SF 1.5 on top
- **WHEN** the voyage is calculated
- **THEN** 2800 m³ are taken and 7000 m³ are free at 98 %
- **TEST** `src/services/__tests__/calculation.test.ts` › `given one cargo in layers of SF 1.3 and 1.5`

#### Scenario: The upper layer leaves

- **GIVEN** layers of SF 1.3 and 1.5
- **WHEN** the upper one is discharged, and then the lower one
- **THEN** the SF is 1.3 of the layer left, and for the empty hold that of its parameters
- **TEST** `src/services/__tests__/calculation.test.ts` › `given the upper layer discharged`
- **TEST** `src/components/__tests__/DischargeForm.test.tsx` › `given layers of SF 1.226 and 1.5 in hold 2, when the upper one is discharged`

### Requirement: An overload is checked by volume

The room for added cargo MUST be the volume at 98 % less the volume of the layers aboard, divided by the SF of the added
cargo. A new lot and a shifting MUST use the same check.

Sources: FR-03, FR-04, FR-08, FR-20, AT-05

#### Scenario: A lot with another SF

- **GIVEN** 4000 t of SF 1.3 in a hold of 10 000 m³
- **WHEN** a lot of SF 1.5 is added
- **THEN** 3066 t are accepted and 3067 t ask for the confirmation, 0.333 t over
- **TEST** `src/services/__tests__/calculation.test.ts` › `AT-05: given 4000 t of SF 1.3 aboard`
- **TEST** `src/services/__tests__/cargo-lot.test.ts` › `incoming SF, not hold_cargo_parameters.sf`

#### Scenario: A shifting into a hold with another SF

- **GIVEN** an empty hold of 1000 m³ with SF 1.0 in its parameters
- **WHEN** cargo of SF 1.25 is shifted into it
- **THEN** 784 t are accepted and 800 t ask for the confirmation, 16 t over
- **TEST** `src/services/__tests__/ogv-operations-behaviour.test.ts` › `AT-05: given a target hold with SF 1.0`

### Requirement: The ship profile marks a hold without an SF

For a hold without an SF the ship profile MUST show no filled share and no free volume, and MUST mark the hold «SF not
set».

Sources: FR-08, S-19

#### Scenario: A hold without an SF

- **GIVEN** a voyage with a hold that has no SF
- **WHEN** the ship profile is shown in Russian
- **THEN** the hold shows «—» for both figures and the mark «не задан SF»
- **TEST** `src/components/__tests__/ShipProfile.test.tsx` › `S-19: given a hold without an SF`

### Requirement: Remaining to load per hold

For every hold and for the voyage the system MUST compute the planned tonnage of the lots minus the loaded tonnage.

Sources: FR-05

#### Scenario: A lot loaded in part

- **GIVEN** a lot in hold 1 with 1500 t planned and 1200 t loaded
- **WHEN** the Load Plan is shown
- **THEN** hold 1 has 300.000 t left to load
- **TEST** `src/services/__tests__/calculation.test.ts` › `given 1500 t planned and 1200 t loaded, when calculated`
- **TEST** `src/components/__tests__/HoldTable.test.tsx` › `given 1500 t planned and 1200 t loaded in hold 1`

#### Scenario: More loaded than planned

- **GIVEN** a hold with 100 t planned and 120 t loaded
- **WHEN** the Load Plan is shown
- **THEN** the hold reads 20.000 t over its plan
- **TEST** `src/components/__tests__/HoldTable.test.tsx` › `given a hold loaded over its plan`

### Requirement: Totals of every day

For every calendar day with a loading or a discharge the Load Plan screen MUST show the tonnage loaded, the tonnage
discharged and the change on board. A shifting MUST NOT count. The day MUST be the date the operator recorded, in local
time.

Sources: FR-05

#### Scenario: Loading and discharging on one day

- **GIVEN** 1200 t loaded and 500 t discharged on 1 May
- **WHEN** the Load Plan is shown
- **THEN** 1 May reads 1200.000 t loaded, 500.000 t discharged and +700.000 t on board
- **TEST** `src/calc/__tests__/dailyTotals.test.ts` › `given 1200 t loaded and 500 t discharged on 1 May`
- **TEST** `src/components/__tests__/DailyTotals.test.tsx` › `given a day with 1200 t loaded and 500 t discharged`

#### Scenario: Shifting and reversal

- **GIVEN** a shifting between holds and a discharge that was reversed
- **WHEN** the daily totals are read
- **THEN** neither of them is in the totals
- **TEST** `src/calc/__tests__/dailyTotals.test.ts` › `given a shifting between holds`
- **TEST** `src/services/__tests__/calculation.test.ts` › `given a lot, a discharge and a reversed discharge`

#### Scenario: Just after midnight

- **GIVEN** 01:00 of 2 May in the port, 22:00 of 1 May in UTC
- **WHEN** a lot is saved and the discharge form is opened
- **THEN** the loading is of 2 May and the discharge form offers 2 May
- **TEST** `src/components/__tests__/AddLotForm.test.tsx` › `FR-05: given 01:00 of 2 May`
- **TEST** `src/components/__tests__/DischargeForm.test.tsx` › `FR-05: given 01:00 of 2 May`
- **TEST** `src/shell/__tests__/todayIsoLocal.test.ts` › `FR-05: given 22:00 UTC of 1 May`

### Requirement: A mixed hold shows volume, not tons

A hold whose layers differ in SF MUST show every SF of its layers, the free volume at 98 % in m³ and the fill in percent.
It MUST NOT show an average SF, a capacity in tons or an empty space in tons. The totals of the voyage MUST give the empty
space in tons over the holds with one SF and, apart, the free volume of the mixed holds.

Sources: FR-05, FR-20, FR-10

#### Scenario: SF 1.3 and 1.5 on the screens

- **GIVEN** hold 1 of 10 000 m³ with 1000 t of SF 1.3 and 1000 t of SF 1.5, and hold 2 with one SF
- **WHEN** the Load Plan, the ship profile and the layers are shown
- **THEN** hold 1 reads SF 1.300 / 1.500, 7000.000 m³ free and 28.6 % filled, and it is not marked as a hold without an SF
- **TEST** `src/components/__tests__/MixedHold.test.tsx` › `when the hold table is shown`
- **TEST** `src/components/__tests__/MixedHold.test.tsx` › `when the ship profile is shown`
- **TEST** `src/components/__tests__/MixedHold.test.tsx` › `when the layers are shown`

#### Scenario: The totals of the voyage

- **GIVEN** a mixed hold and holds with one SF
- **WHEN** the voyage is calculated
- **THEN** the tons are of the holds with one SF and the m³ of the mixed one stand apart
- **TEST** `src/services/__tests__/calculation.test.ts` › `given a mixed hold and one with a single SF`

#### Scenario: The documents

- **GIVEN** the same voyage
- **WHEN** the print view and the workbook are made
- **THEN** they read as the hold table, and a sum over the column in tons does not take the m³
- **TEST** `src/components/__tests__/MixedHold.test.tsx` › `when the print view is shown`
- **TEST** `src/components/__tests__/MixedHold.test.tsx` › `when the workbook is exported`

#### Scenario: Before and after a discharge

- **GIVEN** layers of SF 1.226 and 1.5
- **WHEN** a part of the upper one is entered in the discharge form
- **THEN** the space before and after is in m³
- **TEST** `src/components/__tests__/DischargeForm.test.tsx` › `when part of the upper one is discharged`
