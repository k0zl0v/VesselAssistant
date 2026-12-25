## ADDED Requirements

### Requirement: Net change on board per day

The system MUST compute the change of the tonnage on board for every calendar day in the local time of the port.

Sources: FR-05

#### Scenario: Loading and discharging on one day

- **GIVEN** 1200 t loaded and 500 t discharged on 1 May
- **WHEN** the daily totals are read
- **THEN** 1 May shows +700.000 t
- **GAP** not implemented: only the discharge per day is computed
