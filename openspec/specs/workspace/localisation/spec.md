# workspace/localisation Specification

## Purpose

Russian and English in the interface, and one way of writing numbers.

## Requirements

### Requirement: The interface is bilingual

Every text of the interface MUST exist in Russian and English, and the operator MUST be able to switch the language,
also before signing in.

Sources: FR-11, S-20

#### Scenario: Both dictionaries

- **GIVEN** the English dictionary
- **WHEN** it is compared with the Russian one
- **THEN** every key has a translation
- **TEST** `src/i18n/__tests__/i18n.test.ts` › `every English key has a Russian translation`

#### Scenario: Before sign-in

- **GIVEN** the sign-in screen
- **WHEN** a language is picked
- **THEN** the screen changes at once
- **TEST** `src/components/__tests__/DemoBuild.test.tsx` › `S-20: given the sign-in screen`

### Requirement: Errors speak the language of the operator

An error MUST be shown in the interface language and name the object and the quantity. Internal identifiers and raw
exception text MUST NOT be shown.

Sources: FR-08, FR-11

#### Scenario: Every error code has a text

- **GIVEN** the error codes of the services
- **WHEN** the dictionaries are checked
- **THEN** each code has a text and no screen prints a raw exception
- **TEST** `src/__tests__/error-contract.test.ts` › `every AppError code has an error.<code> text`
- **TEST** `src/__tests__/error-contract.test.ts` › `no UI file sets an error message from String(e)`

#### Scenario: No identifier in a message

- **GIVEN** an error that carries an id
- **WHEN** it is shown
- **THEN** the id is not in the text
- **TEST** `src/i18n/__tests__/errors.test.ts` › `does not leak id params`

### Requirement: Numbers look the same in both languages

Numbers MUST be shown with a decimal point, U+202F between digit groups and U+2212 as the minus. Intermediate values
MUST NOT be rounded; rounding to three decimals happens only on display and in exports, as Excel rounds.

Sources: NFR-12, NFR-13

#### Scenario: Display of a tonnage

- **GIVEN** −1234.5
- **WHEN** it is shown
- **THEN** it reads «−1 234.500» with those characters
- **TEST** `src/calc/__tests__/round.test.ts` › `groups thousands with U+202F`

#### Scenario: Rounding as Excel does

- **GIVEN** values that end in a half
- **WHEN** they are rounded
- **THEN** the result equals the `ROUND` of Excel
- **TEST** `src/calc/__tests__/round.test.ts` › `rounds a decimal half that IEEE stores`
- **TEST** `src/calc/__tests__/time.test.ts` › `keeps full precision`
