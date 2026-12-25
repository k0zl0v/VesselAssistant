# audit/log-export Specification

## Purpose

The audit trail of one voyage as a file for the office, complete and readable.

## Requirements

### Requirement: The whole trail of the voyage and nothing else

The export MUST hold every audit row of the voyage and its records in chronological order, and no row of another
voyage. Crane measurements and working coefficients are shared between voyages and MUST be left out. The trail MUST
NOT be cut silently.

Sources: FR-10

#### Scenario: One voyage of two

- **GIVEN** two voyages with changes
- **WHEN** the trail of one is exported
- **THEN** it has all the rows of that voyage and none of the other or of the shared crane data
- **TEST** `src/services/__tests__/audit-export.test.ts` › `exports exactly the audit rows of the voyage`
- **TEST** `src/services/__tests__/audit-export.test.ts` › `leaks neither another voyage nor shared crane reference data`

#### Scenario: A long trail

- **GIVEN** a voyage of 10 500 audit rows
- **WHEN** it is exported
- **THEN** every row is in the file, the newest included
- **TEST** `src/services/__tests__/audit-export.test.ts` › `exports a voyage of 10 500 rows whole`

#### Scenario: More than a sheet holds

- **GIVEN** a trail one row over the limit of a sheet
- **WHEN** it is exported
- **THEN** it is refused with the count and the limit
- **TEST** `src/services/__tests__/audit-export-guard.test.ts` › `given a trail one row past`

### Requirement: The trail is readable in the document language

Titles, columns, records, actions and roles MUST be words of the chosen language. The reason and the name MUST be
printed as typed.

Sources: FR-10, FR-11, ADR-0018

#### Scenario: Russian export

- **GIVEN** a discharge reversed with a reason
- **WHEN** the trail is exported in Russian
- **THEN** everything but the typed text is Russian
- **TEST** `src/services/__tests__/audit-export.test.ts` › `FR-11: given a discharge reversed with a reason`
- **TEST** `src/services/documents/__tests__/audit-text.test.ts` › `given every audited table`
- **TEST** `src/components/documents/__tests__/RevisionHistory.test.tsx` › `FR-11: given the Documents screen in Russian`
