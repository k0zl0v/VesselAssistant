# reference-data/record-lifecycle Specification

## Purpose

How a reference record leaves use: deletion while nothing refers to it, deactivation once something does.

## Requirements

### Requirement: A used record is not deleted

The system MUST refuse to delete a record that a voyage, a lot, a measurement or a port refers to, and MUST say how
many references there are. An unused record MAY be deleted with a reason.

Sources: FR-02, S-22, ADR-0013

#### Scenario: Deleting a used cargo

- **GIVEN** a cargo SFM with lots of a closed voyage
- **WHEN** the operator asks to delete it
- **THEN** the deletion is refused with the number of references and deactivation is offered instead
- **TEST** `src/services/__tests__/reference-lifecycle.test.ts` › `S-22: given records used by voyages`
- **TEST** `src/components/__tests__/ReferenceLifecycle.test.tsx` › `S-22: given a used cargo`

#### Scenario: Deleting an unused crane

- **GIVEN** CRANE # 9 used nowhere
- **WHEN** it is deleted with a reason
- **THEN** the row is gone and the audit log keeps its values and the reason
- **TEST** `src/services/__tests__/reference-lifecycle.test.ts` › `given an unused vessel, cargo, crane and port`
- **TEST** `src/components/__tests__/ReferenceLifecycle.test.tsx` › `S-22: given CRANE 9`

### Requirement: A deactivated record stays in history and leaves new input

A deactivated record MUST disappear from the lists offered for new input and MUST stay in voyages, documents, the
audit log and backups. It MUST be possible to switch it on again. Each step requires a reason.

Sources: FR-02, S-22

#### Scenario: Deactivate, read the old voyage, switch on again

- **GIVEN** a cargo SFM with lots of a closed voyage
- **WHEN** SFM is deactivated with a reason and later switched on
- **THEN** it leaves and returns to the input lists, and the documents of the closed voyage do not change
- **TEST** `src/services/__tests__/reference-lifecycle.test.ts` › `S-22: given «в справочниках есть груз SFM`
- **TEST** `src/services/__tests__/reference-lifecycle.test.ts` › `given a used cargo and hold, when they are deactivated`

#### Scenario: No reason or a viewer

- **GIVEN** a reference record
- **WHEN** it is deactivated without a reason or by a viewer
- **THEN** it is refused, and a viewer sees no buttons for it
- **TEST** `src/services/__tests__/reference-lifecycle.test.ts` › `S-22: given a session, when «действие без причины»`
- **TEST** `src/components/__tests__/ReferenceLifecycle.test.tsx` › `S-22: given «наблюдатель»`

#### Scenario: A backup older than the flag

- **GIVEN** a backup of format 7 or older
- **WHEN** it is restored
- **THEN** every record is active
- **TEST** `src/services/__tests__/reference-lifecycle.test.ts` › `S-22: given a deactivated vessel, when its backup is restored`
