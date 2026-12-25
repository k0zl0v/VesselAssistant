# sof/time-sheet Specification

## Purpose

The Standard Time Sheet: its header, its milestones and the daily discharge figures.

## Requirements

### Requirement: The header comes from the journal and the voyage

The milestones of the header MUST be derived from the journal, and the vessel, owner and port from the reference
data. The operator fills in the rest. A blank field MUST be shown as not filled in.

Sources: FR-07, S-18

#### Scenario: The control journal

- **GIVEN** 80 events of 19 April to 1 May 2026
- **WHEN** the SOF screen is opened
- **THEN** «berthed» is 01.05 04:00, «loading commenced» is 19.04 14:25 and blank fields say so
- **TEST** `src/calc/__tests__/laytime.test.ts` › `S-18: the demo journal`
- **TEST** `src/services/__tests__/seed-demo.test.ts` › `S-18: the stored journal`
- **TEST** `src/components/__tests__/SofPage.test.tsx` › `S-18: the header shows vessel, owner and port`

#### Scenario: A negative bill weight

- **GIVEN** the header form
- **WHEN** a negative bill of discharge weight is saved
- **THEN** it is refused
- **TEST** `src/services/__tests__/sof-time-sheet.test.ts` › `rejects a negative or non-finite bill weight`

### Requirement: Daily and total discharge are computed

The discharge of a day and the running total MUST be computed from the discharges of the voyage and shown per day.
The operator MUST NOT have to type them.

Sources: FR-05, FR-07, S-18

#### Scenario: 1 May

- **GIVEN** discharges of 1177 t and 824 t on 1 May
- **WHEN** the journal is shown
- **THEN** the day has `Disch 24hrs` 2001.000 and `Total disch` 2001.000
- **TEST** `src/calc/__tests__/time.test.ts` › `S-18: the two demo discharges`
- **TEST** `src/components/__tests__/SofPage.test.tsx` › `S-18: the day row of 01.05.2026`

### Requirement: Times are the local time of the port

Event times MUST be stored and printed as entered, in the local time of the port, and the journal MUST name the zone
and its offset. They MUST NOT be converted.

Sources: NFR-13, FR-02

#### Scenario: A port with a zone

- **GIVEN** a voyage whose port has a time zone
- **WHEN** the journal is shown
- **THEN** it says that the times are local and names the zone and the offset
- **TEST** `src/components/__tests__/SofPage.test.tsx` › `NFR-13: the journal says its times are the port local time`
- **TEST** `src/services/__tests__/document-print.test.ts` › `times stay the local wall-clock time as entered`
