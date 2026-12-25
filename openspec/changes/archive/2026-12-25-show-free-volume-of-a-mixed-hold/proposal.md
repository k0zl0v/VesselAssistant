# Show the free volume of a mixed hold

## Why

A hold with layers of SF 1.3 and 1.5 read «SF 1.400» and «5000 t free». No cargo in the hold has SF 1.4, and the tons
that fit are unknown before the SF of the next cargo is known.

## What Changes

- A hold with layers of different SF shows every SF, the free volume at 98 % in m³ and the fill in percent.
- It has no capacity and no empty space in tons. The totals of the voyage give the tons of the holds with one SF and,
  apart, the m³ of the mixed ones.
- The screens, the print view, the XLSX and the PDF read alike.

## Non-goals

- Holds with one SF and the control values do not change.
- The check of an overload does not change: the SF of the cargo being added is known there.

## Decision of the owner, 25.12.2026

Tons say nothing before the next cargo is known; the volume left and the fill in percent matter.

## Impact

`CalculationService`, `src/calc/capacity.ts`, the hold table, ship profile, layers, discharge form, documents.
