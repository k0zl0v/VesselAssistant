# access/shift-handover Specification

## Purpose

What the previous watch changed, shown to the one who takes over.

## Requirements

### Requirement: The next operator sees what changed

At sign-in the system MUST show what other operators changed since this operator's last entry in the audit log, by
operator and kind of record. It MUST show nothing when nobody else changed anything.

Sources: FR-10

#### Scenario: A change of watch

- **GIVEN** changes of the previous operator
- **WHEN** another operator signs in
- **THEN** the summary counts them by operator, record and action
- **TEST** `src/components/__tests__/SessionGate.test.tsx` › `shift handover: the next operator sees`
- **TEST** `src/services/__tests__/shift-handover.test.ts` › `counts what the others changed`

#### Scenario: The same operator again

- **GIVEN** only the operator's own changes
- **WHEN** they sign in again
- **THEN** nothing is shown
- **TEST** `src/components/__tests__/SessionGate.test.tsx` › `shift handover: nothing is shown`
