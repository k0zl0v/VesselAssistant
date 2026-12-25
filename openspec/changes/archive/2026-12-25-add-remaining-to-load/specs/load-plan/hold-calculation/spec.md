## ADDED Requirements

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
