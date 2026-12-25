# sof/event-log Specification

## Purpose

The Statement of Facts: the chronological journal of the voyage that demurrage is computed from.

## Requirements

### Requirement: Events are chronological and midnight is 24:00

The journal MUST be ordered by date and time. `24:00` MUST be accepted as the end of the day, and the next event at
`00:00` belongs to the next date. Any other time past 24:00, an end before the start and an impossible date MUST be
refused.

Sources: FR-07, AT-04, S-7

#### Scenario: Across midnight

- **GIVEN** an open voyage
- **WHEN** 22:00–24:00 is entered for 1 May and 00:00–04:00 for 2 May through the form
- **THEN** both are stored, in that order, the first ending at 24:00 and the second dated 2 May
- **TEST** `e2e/specs/s-07-sof-midnight.spec.ts` › `S-7: SOF events across midnight`
- **TEST** `src/services/__tests__/sof.test.ts` › `AT-04: accepts 24:00 as end-of-day`

#### Scenario: 24:30

- **GIVEN** the event form
- **WHEN** 23:00–24:30 is entered
- **THEN** it is refused
- **TEST** `src/components/__tests__/SofPage.test.tsx` › `rejects 24:30 in the dialog`
- **TEST** `src/services/__tests__/sof.test.ts` › `rejects 24:30`

#### Scenario: The end comes first

- **GIVEN** the event form
- **WHEN** an end earlier than the start or an impossible date is saved
- **THEN** it is refused and the message carries the value
- **TEST** `src/services/__tests__/sof.test.ts` › `rejects time_to before time_from`
- **TEST** `src/services/__tests__/sof-behaviour.test.ts` › `given an impossible time, date or order`

### Requirement: Overlapping events are a warning

The system MUST warn when intervals of one voyage overlap and MUST name the events and their times. It MUST NOT
block them. Touching intervals are not an overlap.

Sources: FR-08, S-7

#### Scenario: An overlap

- **GIVEN** an event 22:00–24:00
- **WHEN** 23:00–23:30 of the same date is entered
- **THEN** both rows are highlighted and the warning names their times
- **TEST** `src/components/__tests__/SofPage.test.tsx` › `highlights overlapping rows`
- **TEST** `src/components/__tests__/SofPage.test.tsx` › `names the overlapping events`

#### Scenario: Back to back

- **GIVEN** an event ending at 10:00
- **WHEN** another starts at 10:00
- **THEN** there is no warning
- **TEST** `src/calc/__tests__/time.test.ts` › `does not flag events that touch but do not overlap`

### Requirement: Deleting asks inside the row

An event MUST be deleted only after a confirmation shown in its row.

Sources: FR-07, S-7

#### Scenario: Cancel keeps the row

- **GIVEN** an event of an open voyage
- **WHEN** delete is pressed and cancelled, then pressed and confirmed
- **THEN** the row stays after the cancel and goes after the confirmation
- **TEST** `src/components/__tests__/SofPage.test.tsx` › `deletes only after the inline confirmation`
