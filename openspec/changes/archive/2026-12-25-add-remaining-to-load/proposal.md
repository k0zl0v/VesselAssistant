# What is left to load per hold

## Why

FR-05 lists `RemainToLoadByHold` = planned − loaded for a hold of the main vessel. The planned tonnage of a lot is
stored, edited, imported and shown, but never summed. The ocean-going vessel has this figure; the main vessel does not.

Sources: FR-05.

## What Changes

- The hold table shows, under the loaded tonnage, what is left to load per hold and for the voyage, or how much is over
  the plan. A hold loaded as planned shows nothing.

## Non-goals

- A cargo plan of a hold apart from its lots.
- The Load Plan sheet of the documents.

## Impact

`src/services/CalculationService.ts`, `src/components/HoldTable.tsx`.
