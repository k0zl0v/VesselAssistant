# access/session-and-roles Specification

## Purpose

Who is at the desk: a name, a role, a PIN for the roles that may correct a closed voyage.

## Requirements

### Requirement: Nobody works without a session

The application MUST ask for a name and a role before it shows any data. After a restart it MUST ask again and MUST
NOT fill in the last name.

Sources: FR-10, NFR-10, S-1

#### Scenario: Sign-in

- **GIVEN** the application has started
- **WHEN** an operator enters a name
- **THEN** the session is stored and the application opens; a blank name is refused
- **TEST** `src/components/__tests__/SessionGate.test.tsx` › `name + role`
- **TEST** `src/components/__tests__/SessionGate.test.tsx` › `empty name`
- **TEST** `src/services/__tests__/session.test.ts` › `rejects an empty or blank operator name`
- **TEST** `e2e/specs/app-boot.spec.ts` › `the built app boots against the IPC bridge`

#### Scenario: The next start

- **GIVEN** an earlier session
- **WHEN** the application starts again
- **THEN** the name is empty, the role is operator and the last sign-in is only shown
- **TEST** `src/components/__tests__/SessionGate.test.tsx` › `H-31: a remount asks again`

### Requirement: Every write checks the role

Every service method that writes MUST check the role of the session. A viewer MUST be refused by every one of them
and MUST still be able to read and export.

Sources: NFR-10

#### Scenario: A viewer calls each service

- **GIVEN** a viewer session
- **WHEN** each writing method is called
- **THEN** each is refused with `role.read_only` and the database is as it was
- **TEST** `src/services/__tests__/role-guard.test.ts` › `role.read_only, the database is left as it was`
- **TEST** `src/services/__tests__/role-guard.test.ts` › `viewing and export stay available to a viewer`

#### Scenario: A viewer in the application

- **GIVEN** a viewer at the desk
- **WHEN** the voyage screens are opened
- **THEN** their input controls are hidden, the export works and a direct call is refused
- **TEST** `e2e/specs/viewer-read-only.spec.ts` › `NFR-10: a viewer reads and exports the voyage`

### Requirement: Supervisors and administrators prove themselves with a PIN

A supervisor or administrator MUST enter a PIN of 4–8 digits at each start. Only a salted hash MUST be stored. Five
wrong attempts MUST lock the name and role for 60 seconds, also across a restart.

Sources: NFR-10, S-14, ADR-0012

#### Scenario: The first administrator

- **GIVEN** no PIN in the database
- **WHEN** an administrator signs in and sets a PIN, then a PIN for a supervisor
- **THEN** after a restart both need their own PIN
- **TEST** `e2e/specs/role-pin.spec.ts` › `the first administrator sets the PIN`
- **TEST** `src/services/__tests__/role-pins.test.ts` › `the first administrator sign-in sets the administrator PIN`

#### Scenario: Wrong attempts

- **GIVEN** a supervisor with a PIN
- **WHEN** five wrong PINs are entered
- **THEN** the right PIN is refused too for 60 seconds, also after a restart
- **TEST** `src/services/__tests__/role-pins.test.ts` › `five wrong PINs lock the name and role`
- **TEST** `e2e/specs/role-pin.spec.ts` › `supervisor: no PIN set, a wrong PIN and an empty PIN`

#### Scenario: The last administrator PIN

- **GIVEN** one administrator PIN
- **WHEN** it is removed
- **THEN** the removal is refused
- **TEST** `src/services/__tests__/role-pins.test.ts` › `a removed PIN signs nobody in`
- **TEST** `src/components/__tests__/RolePinsPanel.test.tsx` › `the administrator sets a supervisor PIN`
