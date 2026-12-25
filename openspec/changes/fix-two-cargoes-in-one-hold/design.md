# Design

## Context

`calculate` reads one row per `hold_cargo_parameters` row. Loaded, discharged and remaining tonnage are already summed per hold in sub-queries, so the join is the only source of the duplicate.

## Decision

- The join becomes a choice of one parameter row per hold; the rule that picks it depends on the open question of the proposal.
- The free tonnage of a mixed hold is computed from volume, by a new pure function in `src/calc/capacity.ts`. With one SF it equals `capacity − remainder`.
- The overload check of a new lot and of a shifting uses the same function, so the form and the Load Plan cannot disagree.

## Rejected

- `GROUP BY hold` over the present join: it hides the duplicate and leaves the SF to chance.
- Summing the two rows in the user interface: the documents read the service, not the screen.
