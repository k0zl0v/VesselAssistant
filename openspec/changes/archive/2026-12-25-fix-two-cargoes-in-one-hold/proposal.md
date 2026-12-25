# Two cargoes in one hold double the hold

## Why

`CalculationService.calculate` joins `hold_cargo_parameters` by voyage and hold. The table has one row per voyage, hold **and cargo**, so a hold with lots of two cargoes comes back as two rows, each with the whole tonnage of the hold.

Measured on the real schema on 25.12.2026: hold 1 of 10 000 m³, 1000 t of one cargo with SF 1.25 and 1000 t of another with SF 1.6. The voyage shows 4000 t on board instead of 2000, and hold 1 appears twice with a remainder of 2000 t each. The same figures go to the Load Plan screen, the XLSX and the PDF.

Nothing prevents the state: `CargoLotService.add` and the lot form accept any active cargo, and a shifting between holds of different cargoes creates it too. The control voyage has one cargo per hold, so the regression test does not see it.

Sources: FR-05, FR-20, AT-01, AT-11.

## What Changes

- A hold is one row of the calculation whatever cargoes it holds, and every tonne is counted once.
- Every layer takes its volume by its own SF; the capacity, the empty space and the overload checks use the sum.

## Non-goals

- No migration: the stored data is right, only the reading of it is wrong.
- No ban on two cargoes in a hold.

## Decision of the owner, 25.12.2026

The SF belongs to the cargo. Two cargoes, or two layers of one grain with different SF (1.3 and then 1.5), are counted
separately, each by its own SF, and then summed.

The volume follows from this directly. The empty space in tonnes also needs one SF for the hold, and it is the volume of
the cargo aboard over its tonnage: with 1000 t of SF 1.3 and 1000 t of SF 1.5 it is 2800 m³ / 2000 t = 1.4. The room for
a new lot is computed by the SF of that lot. This reading of the answer is ours.

## Impact

`src/services/CalculationService.ts`, the overload check of `CargoLotService` and `OperationService`, every reader of `calc.holds` (hold table, ship profile, XLSX, PDF).
