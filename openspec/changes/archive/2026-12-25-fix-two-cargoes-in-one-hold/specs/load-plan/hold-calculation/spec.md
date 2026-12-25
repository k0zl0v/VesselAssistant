## ADDED Requirements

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

The volume a hold has taken MUST be the sum of tonnage × SF over its layers. The SF of a hold with cargo MUST be that
volume over the tonnage aboard; an empty hold MUST use the SF of its parameters.

Sources: FR-05, FR-20

#### Scenario: Two layers of one grain

- **GIVEN** a hold of 10 000 m³ with 1000 t of SF 1.3 and 1000 t of SF 1.5 on top
- **WHEN** the voyage is calculated
- **THEN** 2800 m³ are taken, the SF is 1.400 and the empty space at 98 % is 5000.000 t
- **TEST** `src/services/__tests__/calculation.test.ts` › `given one cargo in layers of SF 1.3 and 1.5`
- **TEST** `src/calc/__tests__/capacity.test.ts` › `given different tonnage per layer`

#### Scenario: The upper layer leaves

- **GIVEN** layers of SF 1.3 and 1.5
- **WHEN** the upper one is discharged, and then the lower one
- **THEN** the SF is 1.3 of the layer left, and for the empty hold that of its parameters
- **TEST** `src/services/__tests__/calculation.test.ts` › `given the upper layer discharged`
- **TEST** `src/components/__tests__/DischargeForm.test.tsx` › `given layers of SF 1.226 and 1.5 in hold 2`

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
