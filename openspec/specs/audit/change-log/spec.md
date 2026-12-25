# audit/change-log Specification

## Purpose

The record of who changed what, when and why, that nobody can edit.

## Requirements

### Requirement: Every change is logged with its author

Every insert, update and delete of voyage, cargo, SOF, crane, OGV, document and reference data MUST add an audit row
with the record, the action, the old and new values, the operator, the role and the time. Recalculations are not
logged, because they follow from logged data.

Sources: FR-10, S-1

#### Scenario: A chain of changes

- **GIVEN** an operator at the desk
- **WHEN** a lot is added and discharged
- **THEN** every row the two steps wrote has an audit row with the name and role
- **TEST** `src/services/__tests__/schema-guards.test.ts` › `stamps every audit row of a mutation chain`
- **TEST** `src/services/__tests__/audit.test.ts` › `OgvService.discharge writes audit rows`
- **TEST** `src-tauri/tests/migrations.rs` › `app_session_stamps_the_audit_row`

#### Scenario: Every table has its triggers

- **GIVEN** the migrated database
- **WHEN** its triggers are listed
- **THEN** every audited table has them
- **TEST** `src-tauri/tests/migrations.rs` › `all_named_triggers_exist`

### Requirement: The log cannot be edited

An audit row MUST NOT be changed or deleted, neither in the application nor by a direct statement on the database.

Sources: FR-10

#### Scenario: A direct statement

- **GIVEN** an audit row
- **WHEN** it is updated or deleted with SQL
- **THEN** the database refuses it
- **TEST** `src/services/__tests__/schema-guards.test.ts` › `rejects UPDATE of an audit_log row`
- **TEST** `src/services/__tests__/schema-guards.test.ts` › `rejects DELETE of an audit_log row`
- **TEST** `src-tauri/tests/migrations.rs` › `audit_log_rejects_update_and_delete`
