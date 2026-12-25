# The ship profile marks a hold without an SF

## Why

S-19 says that a hold without an SF is not calculated and is marked. The hold table does so («не задан SF»). The ship profile shows the same hold as `V = 0.0 %` with its whole volume free, so an operator who looks for room for the next barge sees an empty hold that is ready, not one with missing data.

`calculation.test.ts` fixes the present behaviour, so this is a decision and not a slip.

Sources: S-19, FR-08.

## What Changes

- The ship profile shows «—» for the filled share and the free volume of a hold without an SF, with the same mark as the hold table.

## Non-goals

- The calculation of holds that have an SF.
- The hold table, which already marks such a hold.

## Open questions

For the owner: change the ship profile, as proposed, or change S-19 to allow `V = 0.0 %` for an empty hold without an SF?

## Impact

`src/components/ShipProfile.tsx` and one existing test of `CalculationService`, if the figure becomes null in the service.
