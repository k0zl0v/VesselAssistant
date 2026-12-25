# Dates of a voyage

## Why

FR-01 gives a voyage the dates of arrival, NOR, berthing, start and end of cargo operations, and departure. The table `voyages` has the columns, but no screen or service fills them: a voyage is created with a vessel, a number and ports, and its header cannot be edited afterwards. The Standard Time Sheet takes the same milestones from the SOF journal (FR-07), so the dates are known only once the journal has them.

Sources: FR-01.

## What Changes

- The voyage shows its dates, derived from the SOF journal by the rules the Time Sheet already uses.

## Non-goals

- A second place to type a date the journal already has.
- Editing the vessel, number and ports of a voyage; no source asks for it.

## Decision of the owner, 25.12.2026

Derive the dates from the journal.

## Impact

A card on the Load Plan screen, `src/components/VoyageDates.tsx`. The unused columns of `voyages` stay.
