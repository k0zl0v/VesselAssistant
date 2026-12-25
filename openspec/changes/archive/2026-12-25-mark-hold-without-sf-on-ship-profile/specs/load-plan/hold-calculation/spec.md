## ADDED Requirements

### Requirement: The ship profile marks a hold without an SF

For a hold without an SF the ship profile MUST show no filled share and no free volume, and MUST mark the hold «SF not
set».

Sources: FR-08, S-19

#### Scenario: A hold without an SF

- **GIVEN** a voyage with a hold that has no SF
- **WHEN** the ship profile is shown in Russian
- **THEN** the hold shows «—» for both figures and the mark «не задан SF»
- **TEST** `src/components/__tests__/ShipProfile.test.tsx` › `S-19: given a hold without an SF`
