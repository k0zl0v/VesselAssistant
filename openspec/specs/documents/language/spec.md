# documents/language Specification

## Purpose

The language of documents: chosen for the document, not tied to the screen.

## Requirements

### Requirement: Documents in Russian or English

Every document MUST be exportable in Russian or English. The choice starts from the interface language and can be
changed for the document alone. Text a person typed MUST be printed as typed.

Sources: FR-11, NFR-13, ADR-0018

#### Scenario: Switching the document language

- **GIVEN** a Russian interface
- **WHEN** the document language is switched to English and the workbook is exported
- **THEN** the workbook is English and the interface stays Russian
- **TEST** `src/components/documents/__tests__/RevisionHistory.test.tsx` › `NFR-13: the document language starts as the UI language`

#### Scenario: The Russian SOF

- **GIVEN** a voyage with a journal
- **WHEN** its SOF is exported in Russian
- **THEN** headers, event types and signature blocks are Russian
- **TEST** `src/services/__tests__/document-print.test.ts` › `NFR-13: in Russian the same sheet reads`
- **TEST** `src/services/__tests__/document-print.test.ts` › `NFR-13: the Russian PDF is drawn`
