---
name: excel-export
description: Use when generating XLSX or PDF exports (Load Plan, OGV, SOF, Crane Correction, cargo origin report), parsing xlsx in ImportService, modifying DocumentEngine or src/services/documents/, working with `templates/`, or when matching the structure of the original `Kavkaz IV_ Load St Plan+SOF.xlsx`. Triggers on edits to src/services/DocumentEngine.ts, src/services/documents/**, src/services/ImportService.ts, scripts/inspect-xlsx.mjs, or any code that imports `exceljs` or `pdf-lib`.
---

# Document export — structure and rules

The application must reproduce the structure of the original Excel template `Kavkaz IV_ Load St Plan+SOF.xlsx` as the **primary** export mode (TZ §13). `DocumentEngine` (ADR 0009):

| Method | Output | Revision kind |
|---|---|---|
| `generateLoadPlan(voyage_id, { lang, now })` | four-sheet workbook: Load Plan + SOF + OGV + Crane Correction | `load_plan` |
| `generatePdf(voyage_id, { lang, now, documents })` | the same four documents in one PDF, each from a new page with its own page numbers; `documents: ['sof']` — the SOF alone for signature | `documents_pdf` / `sof_pdf` |
| `generateCargoOriginXlsx` / `generateCargoOriginPdf` | FR-18 report: remains by source vessel (+ TOTAL = on board), layers by hold, write-offs per operation | `cargo_origin_xlsx` / `cargo_origin_pdf` |
| `generateAuditLog(voyage_id, { lang, now })` | the audit trail, one sheet; sheet name, title, columns, tables, actions and roles in the document language, reason and operator as typed (ADR-0018) | `audit_log` |

Both formats render from one read model, `src/services/documents/model.ts` — never query the DB twice in two shapes. `lang` defaults to `'en'` in the engine; the UI passes the language picked on the Documents screen (default: UI language). Strings: `docT(lang, key)` over `src/i18n/parts/docExport.ts` + `sof.category.*`, `sof.sheet.field.*`, `cranes.mode.*`.

## Sheet ordering (UX rule, learned the hard way)

| Order | Sheet name | Source |
|---:|---|---|
| 1 | **(vessel name)** — Load Plan | `CalculationService` + `cargoes` |
| 2 | `SOF` | `SofService.list` |
| 3 | `OGV` | `discharge_allocations` JOIN `operations` |
| 4 | `CRANE CORR.` | `crane_shift_records` (scale ÷ k = corrected, TOTAL per shift) + `crane_working_coefficients` with the average of included `crane_measurements` |

Sheet names `SOF`, `OGV`, `CRANE CORR.` stay English in a Russian document too: they are the template's names and the import finds those sheets by name (ADR-0018). Only the single-sheet reports nobody imports translate their sheet name — cargo origin and audit log.

⚠ **Load Plan goes first**, NOT SOF (which the original Excel had as sheet 1). Excel and Numbers open the first sheet by default; an empty SOF (no events recorded yet) makes the file *look* broken to a fresh user. Load Plan always has data, so it's the safe default view. This was a real bug fix — see commit `ebc7f65`.

## Hard rules for any export

1. **Numbers formatted as `numFmt = "0.000"`** (3 decimals) in every cell with a tonnage, volume, capacity, empty space, SF, coefficient or corrected weight. Use `"0.0"` for percentages (Empty Vol %) and `"0"` for integer hold numbers (OGV Hold #) — the only two exceptions (owner-default decision, Tasks/05; S-9 / AT-13 note in `docs/testing/scenario-traceability.md`). Protein and layer numbers are text (`12.5%`, `2`). The PDF prints numbers as text with the same decimals (`fixed3`, `fixed1`).
2. **No Excel formulas** (TZ §6 FR-22, §8 rule 16). Only `cell.value = number`, never `cell.formula = "..."`. The user must open the file on another machine and see frozen, deterministic numbers.
3. **Vessel name is a parameter.** Never hardcode `KAVKAZ IV` in sheet names, header text, file-name templates, or constants. Read from `voyages.vessel_id → vessels.name`.
4. **Sheet name = sanitized vessel name** (≤31 chars, strip `[ ] : * ? / \`). Helper `safeSheetName` exists in `DocumentEngine.ts`.
5. **All four sheets** present, even if empty (preserve template shape — keep at least the header row).
6. **Date strings stay as `YYYY-MM-DD`**; times as `HH:MM` (24:00 allowed). Don't convert to Date objects. They are the port's local wall-clock time as entered — never converted to UTC. «Generated» is `formatLocalStamp(now)`: `2026-12-13 16:05 UTC+03:00`, never `toISOString()`.
7. **Every sheet has a print setup**: A4, `fitToWidth: 1`, `fitToHeight: 0`, `printTitlesRow` on the table header, footer «Generated … · Page &P of &N» (`printSetup`).
8. **SOF is a document for signature**: title, vessel/voyage, the numbered fields of the Standard Time Sheet (1, 2, 3, 4, 8, 13, 14, then 16, 15, 18, 5, 6, 7, 9, 10, 11, 12 from the journal), the local-time note, the journal with categories as words, Remarks, Master and Agent blocks (Name, Signature, Date, Stamp). Real signed SOF samples were not collected yet (Research/06, interview question 2).

9. **Load Plan hold table — eleven columns**: Hold, Cargo / Protein, SF, Volume, Loaded, Discharged, Remain, Capacity 98 %, Empty 98 %, Empty Vol %, then **Shifted ±** (shifted in − shifted out, FR-04). Each hold row holds `Loaded − Discharged + Shifted = Remain`; the vessel total of Shifted is 0. The column is last so columns 1–10 keep their places (ADR-0013); the PDF has the same column set.

## Defensive sweep at end of generateLoadPlan

The current implementation walks every sheet × every row × every cell at the end and throws if any `cell.value` is an object with a `formula` key. Keep this sweep — it's the last-line defense against an accidental formula leak via copy-paste from the Excel original. There's a test (`contains no formula cells across all sheets`) verifying this.

## Lazy import — mandatory

`exceljs` weighs ~940 KB minified (~270 KB gzipped). Loading it on app start blows the initial JS bundle from 285 KB to 1.2 MB. Strict rule:

- `DocumentEngine` and `ImportService` are imported via `await import('../services/DocumentEngine')` from UI components (`ExportButton`, `ImportPanel`).
- Tests can `import { DocumentEngine } from '../DocumentEngine'` directly — Vitest doesn't ship to users.
- If you add a new service that needs `exceljs`, the corresponding UI component MUST lazy-load it.

After modifying anything in this area, run `npm run build` and check the `dist/assets/index-*.js` size — should stay around 280 KB. If it jumped to >500 KB, you have an eager `exceljs` import somewhere.

## DocumentEngine internals

```ts
async generateLoadPlan(voyage_id: string): Promise<Uint8Array> {
  // Load voyage / vessel / ports / cargo metadata
  // Run CalculationService.calculate
  const wb = new ExcelJS.Workbook();

  // 4 sheets, in order
  this.buildLoadPlanSheet(...);   // sheet 1 — must be first
  await this.buildSofSheet(...);  // sheet 2
  await this.buildOgvSheet(...);  // sheet 3
  await this.buildCraneCorrSheet(...);  // sheet 4

  // Defensive sweep — throw on any formula cell
  wb.eachSheet((s) => s.eachRow((r) => r.eachCell((c) => { ... })));

  return new Uint8Array(await wb.xlsx.writeBuffer());
}
```

Sub-builders are private methods on the class. Each:
- Runs SQL via `this.db.select<T>` to get rows.
- Calls `sheet.columns = [{ width: ... }]` for layout.
- Sets bold/fill on header row.
- Iterates rows, sets `cell.value` and `cell.numFmt`.

## Recommended libraries

| Need | Library | Notes |
|---|---|---|
| XLSX read/write | `exceljs` (already a dep) | Full styling support; no formula APIs needed for write side |
| PDF | `pdf-lib` + `@pdf-lib/fontkit` (in use) | `PdfLayout` in `src/services/documents/pdf.ts`; IBM Plex WOFF inline (`fonts.ts`) — no `fetch`, no remote font (CSP); separate lazy chunks |
| DOCX | `docx` | Out of scope currently |
| Cell layout exploration | `scripts/inspect-xlsx.mjs <path> <sheet>` | Dumps all non-empty cells of a sheet — useful for understanding new client templates |

## Project-level safeguards

`src/services/__tests__/document-print.test.ts` covers the SOF time sheet (header, fields, categories as words, signatures, page setup, RU), the local «Generated» stamp, protein per lot (AT-10), the PDF of the four documents (the `unpdf` parser opens it; totals with three decimals; page breaks repeat the header; RU with Cyrillic) and the cargo origin report (S-6). `pdf-csp.test.ts` keeps pdf-lib/fontkit/pako free of `eval` and the font local. The tests in `src/services/__tests__/document-engine.test.ts` cover:
- Valid XLSX byte stream (PK ZIP magic).
- Sheet ordering (Load Plan first).
- Vessel name not hardcoded.
- Per-hold values match `CalculationService` output.
- Totals row equals Appendix C aggregates from `src/fixtures/kavkaz-iv.ts`.
- Every numeric cell uses `0.000` / `0.0` / `0` numFmt (AT-13).
- Every sheet has zero formula cells.
- SOF sheet has events that were inserted via `SofService`.
- OGV sheet shows discharges for this voyage, then a TOTAL row.
- CRANE CORR. sheet has header even when empty.
- Throws on unknown voyage id.

When extending the export (new column, new sheet, new format), add a test in this file. The `loadXlsx(bytes)` helper at the top of the file uses ExcelJS in reader mode — pattern to follow.

## Common pitfalls

- **Embedding `=SUM(...)`** to mimic the Excel original. Forbidden. The defensive sweep will throw.
- **Hardcoding sheet name `KAVKAZ IV`.** Read from voyage.
- **Forgetting to round / using `0.00` instead of `0.000`.** AT-13 fails.
- **Naming the export file `Load Plan KAVKAZ IV.xlsx` regardless of vessel.** Use `Load Plan ${vesselName} ${voyageNo}.xlsx` (helper `sanitize` in `ExportButton`).
- **Eager `exceljs` import** somewhere on the cold path. Run `npm run build` and check chunk sizes after any new export feature.
- **Putting SOF first.** Don't.
- **Forgetting to mirror new SOF event categories** — the typical events are the `sof_event_types` reference (FR-02, `0014`); the export prints `sofCategoryText(lang, key, names)`: the operator's own name from the reference, else `sof.category.<key>` (en + ru) of a built-in key, else the key as stored.
- **Reading protein from column N of the load plan.** N is the SF in ft³/t (51, 44), the pair of O in m³/t. Protein comes only from the «Груз / Протеин» cell T when it carries one (`WHEAT / 12.5`); the operators' working file has none (PROJ-0021/10).

## Import of the working file (`ImportService`, `importSheets.ts`)

All four sheets are read; the layout is in `docs/ui/excel-reference.md`. The load plan sheet is found by content (`P4` hold number, `O4` SF), the others by name (`SOF`, `OGV`, `CRANE*`).

- **SOF** — rows under the `Date: / From: / To:` header with a description in F; the date in B carries down; D and E as the file has them (an event with only a To is common further down), `20.10` and an Excel time read, an end of `00:00` read as `24:00`.
- **OGV** — `Hold № N` columns of row 2; the barge block and the «From Cargo Holds» block give one part per hold cell; Commenced (I) is the discharge date; «TOTAL NEED TO LOAD ACCORDING SEQUENCE PLAN» the plan; `m/v "…"` next to «CARGO PLAN» the vessel.
- **CRANE CORR.** — a block per mode (`ИЗ СЕБЯ`, `ПРЯМАЯ`, `В СЕБЯ` + `port side`/`st. side` in A), vessel names in the row above the dates, a red coefficient (`FFFF0000`) is excluded; C scale weight, F the coefficient in work.
- Limits before ExcelJS inflates the bytes: 20 MB packed, 100 MB declared unpacked (zip central directory), 20 000 rows per sheet (`src/services/xlsxLimits.ts`).
- The committed fixture `appendix-c-load-plan.xlsx` rebuilds the layout of all four sheets from `src/fixtures/kavkaz-iv.ts` and `build-load-plan.ts`; the working file itself is not committed (public repository, third-party business data).
- **A glyph the font lacks** — `PdfLayout` prints `?` instead of a blank box; IBM Plex Sans covers Latin, Cyrillic, `№`, `·`, `—`, `³`.

## Document snapshots

Every exported document has a text snapshot: `src/services/__tests__/document-snapshot.test.ts` → `__snapshots__/documents/*.txt` (every XLSX cell's value, numFmt, font, fill, alignment, border; merges, widths, print setup; PDF text and drawing operators; clock pinned to UTC, UUIDs replaced). A change to a document fails it on purpose: review the snapshot diff, then `npx vitest run -u src/services/__tests__/document-snapshot.test.ts` and commit the snapshot with the code. Under `CI=true` a missing snapshot fails instead of being written.
