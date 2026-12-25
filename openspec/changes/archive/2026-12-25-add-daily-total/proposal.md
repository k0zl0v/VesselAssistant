# The daily total

## Why

FR-05 asks for a daily total. Only the discharge per day is computed (`Disch 24hrs` of the SOF), so a day with loading
and discharging has no other figure.

Sources: FR-05.

A day needs the right date, too: the lot form took the date of the loading from a UTC instant, so a lot entered at 01:00
on 2 May in Moscow was recorded on 1 May. The discharge form offered the UTC date as well.

## What Changes

- The Load Plan screen shows, per calendar day, the tonnage loaded, the tonnage discharged and the change on board.
- A loading operation is of the date the operator picked. Both forms offer the local date.

## Non-goals

- The `Disch 24hrs` and `Total disch` columns of the SOF stay as they are.
- Operations already stored keep their date.
- The workbook has no loading dates: an imported voyage has all its loading on the day of the import.

## Decision of the owner, 25.12.2026

Show all three figures: loaded, discharged and the change on board.

## Impact

`src/calc/dailyTotals.ts`, `VoyageOverview`, the Load Plan screen, the lot and discharge forms.
