# The daily total

## Why

FR-05 asks for a daily total. Only the discharge per day is computed (`Disch 24hrs` of the SOF), so a day with loading
and discharging has no other figure.

Sources: FR-05.

## What Changes

- The voyage shows the net change on board per calendar day, if the owner confirms that reading.

## Non-goals

- The `Disch 24hrs` and `Total disch` columns of the SOF stay as they are.

## Open questions

For the owner: which figure is the daily total? Take a day with 1200 t loaded and 500 t discharged.

- **Net change on board:** +700 t. Assumed so far in question 4 of the requirements.
- **Sums of operations:** loaded 1200 t, discharged 500 t.

The TZ allows either, depending on the report.

## Impact

`src/calc/`, the Load Plan screen.
