# Design

## Context

`calculate` read one row per `hold_cargo_parameters` row. Loaded, discharged and remaining tonnage are already summed
per hold in sub-queries, so the join was the only source of the duplicate.

## Decision

- `layersSf` in `src/calc/capacity.ts` gives the SF of the cargo aboard: Σ(tons × SF) / Σ tons. The formulas of FR-05
  then hold for a mixed hold too: capacity = volume × 0.98 / SF, empty space = capacity − remainder. Layers of one SF
  give that SF exactly, so the control values do not move.
- An empty hold uses the first parameter row of the hold, the one the hold form edits.
- `wouldOverload` takes the volume of the cargo aboard. What is left of volume × 0.98 is divided by the SF of the cargo
  being added. The lot form, a new lot, a corrected lot and a shifting all use it.
- The discharge preview computes the empty space from the layers that stay.

## Consequences

- The SF of the hold form no longer moves the figures of a hold with cargo; the form says so.
- A shifting is checked by the SF of the moved cargo, not by the SF of the target hold.

## Rejected

- The SF of the top layer for the whole hold: the empty space of the hold would jump with every lot of another SF.
- `GROUP BY hold` over the former join: it hides the duplicate and leaves the SF to chance.
