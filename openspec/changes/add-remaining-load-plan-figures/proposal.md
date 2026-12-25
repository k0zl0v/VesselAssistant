# Two figures of FR-05 the Load Plan does not have

## Why

FR-05 lists the figures the product computes. Two of them exist nowhere in the code:

- `RemainToLoadByHold` = planned − loaded, for a hold of the main vessel. The planned tonnage of a lot is stored, edited, imported and shown, but never summed. The ocean-going vessel has this figure; the main vessel does not.
- The daily total as the change of the tonnage on board. Only the discharge per day is computed (`Disch 24hrs` of the SOF), so a day with loading and discharging has no net figure.

Sources: FR-05.

## What Changes

- The hold table shows what is still to be loaded per hold and in total.
- The voyage shows the net change on board per calendar day.

## Non-goals

- The `Disch 24hrs` and `Total disch` columns of the SOF stay as they are.
- A cargo plan of a hold apart from its lots.

## Open questions

For the owner, question 4 of the requirements: the daily total is the net change on board (assumed so far) or the sum of operations? The TZ allows either. If the sum is enough, the second half of this change is dropped and FR-05 is reworded.

## Impact

`src/services/CalculationService.ts`, `src/calc/`, the hold table, the Load Plan sheet if the figures go to documents.
