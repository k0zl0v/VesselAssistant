## ADDED Requirements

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
