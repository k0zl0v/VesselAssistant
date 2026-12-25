# Dates of a voyage

## Why

FR-01 gives a voyage the dates of arrival, NOR, berthing, start and end of cargo operations, and departure. The table `voyages` has the columns, but no screen or service fills them: a voyage is created with a vessel, a number and ports, and its header cannot be edited afterwards. The Standard Time Sheet takes the same milestones from the SOF journal (FR-07), so the dates are known only once the journal has them.

Sources: FR-01.

## What Changes

- The voyage shows its dates, derived from the SOF journal by the rules the Time Sheet already uses.

## Non-goals

- A second place to type a date the journal already has.
- Editing the vessel, number and ports of a voyage; no source asks for it.

## Open questions

For the owner: derive the dates from the journal, as proposed, or let the operator type them in the voyage form? Typing allows a planned arrival before the first SOF event, but the two sources can then disagree.

## Impact

`src/services/VoyageOverview.ts`, the page header. The unused columns of `voyages` stay.
