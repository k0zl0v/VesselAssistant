# workspace/display Specification

## Purpose

Themes and scale for a dark bridge and tired eyes.

## Requirements

### Requirement: Three themes and three scales that are remembered

The operator MUST be able to switch between the day, night and contrast themes and the scales 100, 115 and 130 %,
and the choice MUST survive a restart.

Sources: ADR-0005

#### Scenario: A restart

- **GIVEN** a theme and a scale other than the default
- **WHEN** the application starts again
- **THEN** both are applied
- **TEST** `e2e/specs/display-themes-print.spec.ts` › `theme and UI scale switch from the rail`
- **TEST** `src/shell/__tests__/display.test.tsx` › `a chosen theme and scale are stored`

### Requirement: Text stays readable in every theme

Text MUST have a contrast of at least 4.5:1 with its background in every theme, and at least 7:1 for data in the
contrast theme.

Sources: ADR-0005

#### Scenario: Measured pairs

- **GIVEN** the colour tokens of each theme
- **WHEN** the contrast of every pair in use is computed
- **THEN** every pair meets its minimum
- **TEST** `src/styles/__tests__/contrast.test.ts` › `every text / background pair is at least`
- **TEST** `src/styles/__tests__/contrast.test.ts` › `contrast: the inks of data and labels reach`
