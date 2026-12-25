# voyages/closed-voyage-correction Specification

## Purpose

The one way to change a closed voyage: a role with the right, a verified PIN and a reason that reaches the audit
log.

## Requirements

### Requirement: A correction needs the right and a reason

The system MUST accept a change of a closed voyage only from a supervisor or an administrator who passed the PIN
check in this run of the application, and only with a non-blank reason.

Sources: FR-01, FR-10, NFR-10, S-14, ADR-0012

#### Scenario: A supervisor corrects an SOF time

- **GIVEN** a closed voyage with an SOF event ending at 04:00 and a verified supervisor
- **WHEN** the end is changed to 03:30 with a reason
- **THEN** the event holds 03:30, the voyage stays closed, and the audit log has the old value, the new value, the user, the role and the reason
- **TEST** `src/services/__tests__/sof.test.ts` › `supervisor with a reason changes time_to`
- **TEST** `src/components/__tests__/Corrections.test.tsx` › `S-14: the closed-voyage form asks for a reason`

#### Scenario: No reason

- **GIVEN** the same voyage and supervisor
- **WHEN** the change is saved with a blank reason
- **THEN** it is refused with `voyage.closed_reason_required` and the event keeps 04:00
- **TEST** `src/services/__tests__/sof.test.ts` › `supervisor without a reason`

#### Scenario: An operator tries

- **GIVEN** the same voyage and an operator
- **WHEN** the change is saved, with or without a reason
- **THEN** it is refused with `voyage.closed` and the event keeps 04:00
- **TEST** `src/services/__tests__/sof.test.ts` › `operator, even with a reason`
- **TEST** `src/components/__tests__/Corrections.test.tsx` › `S-14: the same correction by an operator is refused`

#### Scenario: A supervisor session nobody verified

- **GIVEN** a session row that names a supervisor but no PIN check in this run
- **WHEN** any write is tried
- **THEN** it is refused with `pin.session_unverified`
- **TEST** `src/services/__tests__/pins-and-guards-behaviour.test.ts` › `given a supervisor session row nobody verified`

### Requirement: The reason belongs to its own transaction

The reason of a correction MUST be stamped only on the rows that correction writes. It MUST NOT reach a change of
another voyage running at the same time, and MUST be cleared when the correction fails.

Sources: FR-10, ADR-0002

#### Scenario: Two changes at once

- **GIVEN** a correction of a closed voyage in flight
- **WHEN** a change of an open voyage is written meanwhile
- **THEN** the second change carries no reason in the audit log
- **TEST** `src/services/__tests__/voyage-guard.test.ts` › `P2-10: a mutation of an open voyage`

#### Scenario: The correction throws

- **GIVEN** a correction that fails
- **WHEN** the error reaches the caller
- **THEN** the session holds no reason any more
- **TEST** `src/services/__tests__/voyage-guard.test.ts` › `override_reason is cleared when fn throws`
