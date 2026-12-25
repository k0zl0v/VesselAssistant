## MODIFIED Requirements

### Requirement: Every layer is counted by its own SF

The volume a hold has taken MUST be the sum of tonnage × SF over its layers. An empty hold MUST use the SF of its
parameters.

Sources: FR-05, FR-20

#### Scenario: Two layers of one grain

- **GIVEN** a hold of 10 000 m³ with 1000 t of SF 1.3 and 1000 t of SF 1.5 on top
- **WHEN** the voyage is calculated
- **THEN** 2800 m³ are taken and 7000 m³ are free at 98 %
- **TEST** `src/services/__tests__/calculation.test.ts` › `given one cargo in layers of SF 1.3 and 1.5`

#### Scenario: The upper layer leaves

- **GIVEN** layers of SF 1.3 and 1.5
- **WHEN** the upper one is discharged, and then the lower one
- **THEN** the SF is 1.3 of the layer left, and for the empty hold that of its parameters
- **TEST** `src/services/__tests__/calculation.test.ts` › `given the upper layer discharged`
- **TEST** `src/components/__tests__/DischargeForm.test.tsx` › `given layers of SF 1.226 and 1.5 in hold 2, when the upper one is discharged`

## ADDED Requirements

### Requirement: A mixed hold shows volume, not tons

A hold whose layers differ in SF MUST show every SF of its layers, the free volume at 98 % in m³ and the fill in percent.
It MUST NOT show an average SF, a capacity in tons or an empty space in tons. The totals of the voyage MUST give the empty
space in tons over the holds with one SF and, apart, the free volume of the mixed holds.

Sources: FR-05, FR-20, FR-10

#### Scenario: SF 1.3 and 1.5 on the screens

- **GIVEN** hold 1 of 10 000 m³ with 1000 t of SF 1.3 and 1000 t of SF 1.5, and hold 2 with one SF
- **WHEN** the Load Plan, the ship profile and the layers are shown
- **THEN** hold 1 reads SF 1.300 / 1.500, 7000.000 m³ free and 28.6 % filled, and it is not marked as a hold without an SF
- **TEST** `src/components/__tests__/MixedHold.test.tsx` › `when the hold table is shown`
- **TEST** `src/components/__tests__/MixedHold.test.tsx` › `when the ship profile is shown`
- **TEST** `src/components/__tests__/MixedHold.test.tsx` › `when the layers are shown`

#### Scenario: The totals of the voyage

- **GIVEN** a mixed hold and holds with one SF
- **WHEN** the voyage is calculated
- **THEN** the tons are of the holds with one SF and the m³ of the mixed one stand apart
- **TEST** `src/services/__tests__/calculation.test.ts` › `given a mixed hold and one with a single SF`

#### Scenario: The documents

- **GIVEN** the same voyage
- **WHEN** the print view and the workbook are made
- **THEN** they read as the hold table, and a sum over the column in tons does not take the m³
- **TEST** `src/components/__tests__/MixedHold.test.tsx` › `when the print view is shown`
- **TEST** `src/components/__tests__/MixedHold.test.tsx` › `when the workbook is exported`

#### Scenario: Before and after a discharge

- **GIVEN** layers of SF 1.226 and 1.5
- **WHEN** a part of the upper one is entered in the discharge form
- **THEN** the space before and after is in m³
- **TEST** `src/components/__tests__/DischargeForm.test.tsx` › `when part of the upper one is discharged`
