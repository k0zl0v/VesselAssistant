## ADDED Requirements

### Requirement: A hold with two cargoes is counted once

The calculation MUST return exactly one row per hold, whatever number of cargoes it holds, and the voyage totals MUST
equal the sums over lots, discharges and layers.

Sources: FR-05, FR-20, AT-01

#### Scenario: Two cargoes in hold 1

- **GIVEN** hold 1 of 10 000 m³ with 1000 t of one cargo, SF 1.25, and 1000 t of another, SF 1.6
- **WHEN** the voyage is calculated
- **THEN** hold 1 is one row with 2000 t, 2850 m³ taken and 28.5 % filled, and the voyage has 2000 t on board
- **GAP** not implemented: today the hold comes twice and the voyage shows 4000 t

#### Scenario: One cargo with one SF

- **GIVEN** the control voyage of TZ Appendix C
- **WHEN** it is calculated
- **THEN** the control values do not change
- **TEST** `src/services/__tests__/calculation.test.ts` › `Total Empty Space 98% = 15881.924`
