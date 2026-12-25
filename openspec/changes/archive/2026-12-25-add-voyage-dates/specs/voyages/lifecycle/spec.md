## ADDED Requirements

### Requirement: A voyage shows its dates

The Load Plan screen MUST show the arrival, NOR, berthing, start and end of loading and of discharging, and departure,
derived from the SOF journal by the rules of the Time Sheet. A date that is not known yet MUST be shown as not filled in.

Sources: FR-01

#### Scenario: The control journal

- **GIVEN** the control voyage with its SOF journal of 19 April to 1 May 2026
- **WHEN** the voyage is opened
- **THEN** it shows «berthed» 01.05 04:00 and «loading commenced» 19.04 14:25, and a milestone without an event as not filled in
- **TEST** `src/components/__tests__/VoyageDates.test.tsx` › `given the control journal`
- **TEST** `src/components/__tests__/VoyageDates.test.tsx` › `given a journal without a milestone`
