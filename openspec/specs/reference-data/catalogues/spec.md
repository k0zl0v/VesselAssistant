# reference-data/catalogues Specification

## Purpose

The shared reference records a voyage is built from: vessels, holds, cargoes, cranes, ports and typical SOF events.

## Requirements

### Requirement: Records are created and edited in the application

The operator MUST be able to create and edit vessels, holds, cargoes, cranes, ports and typical SOF events. An edit
MUST require a reason, change only the fields it names, and reach the audit log with the old and new values.

Sources: FR-02, FR-16, S-3

#### Scenario: A vessel and its holds

- **GIVEN** a catalogue without NORD STAR
- **WHEN** the vessel and its holds 1–5 with volumes are added
- **THEN** they are listed in hold order with those volumes
- **TEST** `src/services/__tests__/reference.test.ts` › `S-3: createVessel adds NORD STAR`
- **TEST** `src/services/__tests__/reference.test.ts` › `S-3: createHold saves holds 1–5`

#### Scenario: An edit with a reason

- **GIVEN** a vessel, a cargo and a crane
- **WHEN** each is edited with a reason
- **THEN** the new values are stored and the audit log keeps the reason
- **TEST** `src/services/__tests__/corrections.test.ts` › `edits a vessel, a cargo and a crane with a reason`
- **TEST** `src/components/__tests__/Corrections.test.tsx` › `edits the hold volume and the vessel with a reason`

#### Scenario: An edit that names one field

- **GIVEN** a vessel with several fields filled
- **WHEN** a patch of one field is saved
- **THEN** the other fields keep their values
- **TEST** `src/services/__tests__/reference-behaviour.test.ts` › `given a patch of one field, when the vessel is edited`

### Requirement: Invalid records are refused

The system MUST refuse a blank name, a non-positive hold volume, a hold number that is not a positive integer or is
taken on that vessel, and an unknown port time zone.

Sources: FR-02, FR-08

#### Scenario: A taken or malformed hold number

- **GIVEN** a vessel with holds
- **WHEN** a hold is given a number another hold has, 0 or 1.5
- **THEN** the edit is refused and the message names the number
- **TEST** `src/services/__tests__/reference-behaviour.test.ts` › `given a number another hold of the vessel has`
- **TEST** `src/services/__tests__/reference-behaviour.test.ts` › `given hold number 1, 0 or 1.5, when edited`

#### Scenario: A port with an unknown zone

- **GIVEN** a port form
- **WHEN** a time zone that is no IANA zone is saved
- **THEN** it is refused; without a zone the port takes the zone of the computer
- **TEST** `src/services/__tests__/port.test.ts` › `FR-02, NFR-13: a new port gets the machine zone`
- **TEST** `src/calc/__tests__/timeZone.test.ts` › `accepts IANA zones and refuses anything else`

### Requirement: Typical SOF events are a catalogue, not a list in the code

The operator MUST be able to add, rename, describe and switch off typical SOF events. A built-in event keeps its
translated label until it is renamed.

Sources: FR-02, FR-07

#### Scenario: An own event type

- **GIVEN** the seeded types
- **WHEN** the operator adds one of their own
- **THEN** it is offered in the SOF form with its description
- **TEST** `src/services/__tests__/sof-event-types.test.ts` › `an operator adds an own type`
- **TEST** `src/services/__tests__/journal-services-behaviour.test.ts` › `given an own type, when renamed or emptied`
- **TEST** `src/components/__tests__/SofPage.test.tsx` › `FR-02: the form offers the types of the reference`

### Requirement: Data of a closed voyage is protected

A reference record used by a closed voyage MUST be editable only by a verified supervisor or administrator.

Sources: FR-01, FR-02

#### Scenario: A hold of a closed voyage

- **GIVEN** a closed voyage using a hold, a cargo and a port
- **WHEN** an operator edits one of them
- **THEN** the edit is refused with `reference.used_by_closed`
- **TEST** `src/services/__tests__/corrections.test.ts` › `data used by a closed voyage is edited only by a supervisor`
- **TEST** `src/services/__tests__/port.test.ts` › `a port of a closed voyage is edited only by a supervisor`
