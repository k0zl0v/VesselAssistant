# Tasks

Do not start before the owner has answered the open question of the proposal.

## 1. Every tonne once

- [ ] 1.1 Failing test in `src/services/__tests__/calculation.test.ts`: two cargoes in hold 1, one row, 2000 t on board
- [ ] 1.2 One parameter row per hold in `CalculationService`

## 2. Empty space of a mixed hold

- [ ] 2.1 Failing test of the pure function in `src/calc/__tests__/capacity.test.ts`
- [ ] 2.2 The function, then its use in the calculation and in both overload checks
- [ ] 2.3 Snapshot of a voyage with two cargoes in one hold, XLSX and PDF

## 3. Proof

- [ ] 3.1 The control values of TZ Appendix C have not moved
- [ ] 3.2 `npm run verify -- mutation`
- [ ] 3.3 GAP → TEST in the delta, `npm run openspec:trace`, `npm run verify`
