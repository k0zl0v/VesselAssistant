## ADDED Requirements

### Requirement: A voyage shows its dates

A voyage MUST show its arrival, NOR, berthing, start and end of cargo operations, and departure. A date that is not known
yet MUST be shown as not filled in.

Sources: FR-01

#### Scenario: The control journal

- **GIVEN** the control voyage with its SOF journal of 19 April to 1 May 2026
- **WHEN** the voyage is opened
- **THEN** it shows «berthed» 01.05 04:00 and «loading commenced» 19.04 14:25, and a milestone without an event as not filled in
- **GAP** not implemented: the dates are shown only in the Time Sheet header
