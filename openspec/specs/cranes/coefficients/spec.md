# cranes/coefficients Specification

## Purpose

The measurements behind a crane coefficient and the working value the operator accepts.

## Requirements

### Requirement: Measurements are kept per crane and mode

The system MUST keep a history of measurements (vessel, date, coefficient) per crane and per mode. The modes are «ИЗ
СЕБЯ», «ПРЯМОЙ ВАРИАНТ» and «В СЕБЯ» by port and by starboard. A measurement MUST be excludable as an outlier, and
the average MUST use only the included ones.

Sources: FR-06, S-17

#### Scenario: An outlier is excluded

- **GIVEN** six measurements of CRANE # 1 in «ПРЯМОЙ ВАРИАНТ», one of 1.390 excluded
- **WHEN** the average is read
- **THEN** it is 1.116
- **TEST** `src/services/__tests__/crane.test.ts` › `measurements: add, exclude an outlier`
- **TEST** `src/services/__tests__/crane.test.ts` › `S-17: the average over included measurements is 1.116`

#### Scenario: A bad measurement

- **GIVEN** the measurement form
- **WHEN** a coefficient of 0 or below, or the date 2025-13-45, is saved
- **THEN** it is refused and nothing is stored
- **TEST** `src/services/__tests__/crane.test.ts` › `rejects a measurement with a bad date`
- **TEST** `src/services/__tests__/crane.test.ts` › `S-17: a measurement with a negative coefficient`
- **TEST** `src/services/__tests__/crane.test.ts` › `S-17: a measurement date must be a calendar day`

### Requirement: The operator sets the working coefficient

The working coefficient MUST be set by the operator from a date on and MAY differ from the average. Its history MUST
be kept, and the value in force on a date is the latest one that starts on or before it.

Sources: FR-06, S-17

#### Scenario: History of values

- **GIVEN** a working value with a start date
- **WHEN** a new value is accepted from a later date
- **THEN** both stay in the history and each date finds its own
- **TEST** `src/services/__tests__/crane.test.ts` › `working coefficient: history kept`
- **TEST** `src/services/__tests__/crane-overview-behaviour.test.ts` › `given values of other cranes, modes and later dates`
