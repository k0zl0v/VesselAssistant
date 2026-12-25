# Two cargoes in one hold double the hold

## Why

`CalculationService.calculate` joins `hold_cargo_parameters` by voyage and hold. The table has one row per voyage, hold **and cargo**, so a hold with lots of two cargoes comes back as two rows, each with the whole tonnage of the hold.

Measured on the real schema on 25.12.2026: hold 1 of 10 000 m³, 1000 t of one cargo with SF 1.25 and 1000 t of another with SF 1.6. The voyage shows 4000 t on board instead of 2000, and hold 1 appears twice with a remainder of 2000 t each. The same figures go to the Load Plan screen, the XLSX and the PDF.

Nothing prevents the state: `CargoLotService.add` and the lot form accept any active cargo, and a shifting between holds of different cargoes creates it too. The control voyage has one cargo per hold, so the regression test does not see it.

Sources: FR-05, FR-20, AT-01, AT-11.

## What Changes

- A hold is one row of the calculation whatever cargoes it holds, and every tonne is counted once.
- The capacity and the empty space of a hold with several SF get one defined value.

## Non-goals

- No migration: the stored data is right, only the reading of it is wrong.
- No ban on two cargoes in a hold, unless the owner chooses option C below.

## Open questions

For the owner: which SF gives the empty space of a hold with two cargoes?

- **A, recommended.** The SF of the top layer: the next barge usually continues it. The free tonnage is (volume × 0.98 − volume taken by all layers) / SF of the top layer.
- **B.** The largest SF in the hold: the most cautious figure.
- **C.** A second cargo in a hold is refused.

With one SF in the hold A and B give the figures of today, so the control values do not move.

## Impact

`src/services/CalculationService.ts`, the overload check of `CargoLotService` and `OperationService`, every reader of `calc.holds` (hold table, ship profile, XLSX, PDF).
