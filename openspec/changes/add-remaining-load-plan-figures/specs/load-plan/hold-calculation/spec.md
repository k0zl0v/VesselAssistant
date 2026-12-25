## ADDED Requirements

### Requirement: Remaining to load per hold

For every hold and for the voyage the system MUST compute the planned tonnage of the lots minus the loaded tonnage.

Sources: FR-05

#### Scenario: A lot loaded in part

- **GIVEN** a lot in hold 1 with 1500 t planned and 1200 t loaded
- **WHEN** the Load Plan is shown
- **THEN** hold 1 has 300.000 t left to load
- **GAP** not implemented: the planned tonnage is stored and shown per lot only

### Requirement: Net change on board per day

The system MUST compute the change of the tonnage on board for every calendar day in the local time of the port.

Sources: FR-05

#### Scenario: Loading and discharging on one day

- **GIVEN** 1200 t loaded and 500 t discharged on 1 May
- **WHEN** the daily totals are read
- **THEN** 1 May shows +700.000 t
- **GAP** not implemented: only the discharge per day is computed
