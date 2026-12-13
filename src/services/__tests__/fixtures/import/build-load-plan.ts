import ExcelJS from 'exceljs';
import { KAVKAZ_IV_HOLDS, KAVKAZ_IV_LOTS, KAVKAZ_IV_VESSEL_NAME } from '../../../../fixtures/kavkaz-iv';

/** Bottom-table columns per hold, as in the original sheet (holds 5..1 left to right). */
const BOTTOM_COLUMN_BY_HOLD: Readonly<Record<number, string>> = { 1: 'K', 2: 'I', 3: 'G', 4: 'E', 5: 'C' };
/** The source vessel of a lot stands left of its tonnage: B|C … J|K. */
const NAME_COLUMN_BY_HOLD: Readonly<Record<number, string>> = { 1: 'J', 2: 'H', 3: 'F', 4: 'D', 5: 'B' };
/** First lot row; the original keeps its lots in rows 22–23 under empty rows 14–21. */
const FIRST_LOT_ROW = 22;

/**
 * Rebuilds the Load St Plan workbook layout that ImportService.parseLoadPlan reads
 * (see the layout comment in src/services/ImportService.ts) from the Appendix C
 * values in src/fixtures/kavkaz-iv.ts, the lots of rows 22–23 included. Plain values only — no formula cells.
 * `appendix-c-load-plan.xlsx` is this workbook written by scripts/generate-import-fixture.ts.
 *
 * `formulas: true` builds the variant the operators' file really has: the hold volume (Q),
 * the remain (R, row 27) and the bottom-table Loaded / Discharged cells carry a formula with
 * its cached result. The formula text is a stand-in; only the cached result is the fixture value.
 */
export function buildLoadPlanWorkbook(opts: { formulas?: boolean } = {}): ExcelJS.Workbook {
  const computed = (formula: string, result: number): ExcelJS.CellValue => (opts.formulas ? { formula, result } : result);

  const wb = new ExcelJS.Workbook();
  wb.creator = 'scripts/generate-import-fixture.ts';
  wb.created = new Date('2026-01-01T00:00:00Z');
  wb.modified = wb.created;

  // The original file opens on its SOF tab; the load plan parser skips it, the SOF reader reads it.
  buildSofSheet(wb.addWorksheet('SOF'));

  const ws = wb.addWorksheet(KAVKAZ_IV_VESSEL_NAME);
  ws.getCell('B2').value = `m/v ${KAVKAZ_IV_VESSEL_NAME}`;
  ws.getCell('B25').value = 'Loaded';
  ws.getCell('B26').value = 'Discharged';
  ws.getCell('B27').value = 'Remain';

  KAVKAZ_IV_HOLDS.forEach((h, i) => {
    const row = 4 + i;
    ws.getCell(`O${row}`).value = h.sf;
    ws.getCell(`P${row}`).value = h.hold_no;
    ws.getCell(`Q${row}`).value = computed(`ROUND(${h.volume_m3},1)`, h.volume_m3);
    ws.getCell(`T${row}`).value = h.cargo;

    const col = BOTTOM_COLUMN_BY_HOLD[h.hold_no];
    if (!col) throw new Error(`no bottom-table column for hold ${h.hold_no}`);
    ws.getCell(`R${row}`).value = computed(`${col}27`, h.expected.remain_tons);
    (KAVKAZ_IV_LOTS[h.hold_no] ?? []).forEach((lot, j) => {
      ws.getCell(`${NAME_COLUMN_BY_HOLD[h.hold_no]}${FIRST_LOT_ROW + j}`).value = lot.source_vessel;
      ws.getCell(`${col}${FIRST_LOT_ROW + j}`).value = lot.tons;
    });
    ws.getCell(`${col}25`).value = computed(`SUM(${col}14:${col}23)`, h.loaded_tons);
    ws.getCell(`${col}26`).value = computed(`OGV!F${OGV_BLOCK_ROW[h.hold_no]}`, h.discharged_tons);
    ws.getCell(`${col}27`).value = computed(`${col}25-${col}26`, h.expected.remain_tons);
  });

  buildOgvSheet(wb.addWorksheet('OGV'));
  buildCraneSheet(wb.addWorksheet('CRANE CORR.'));
  return wb;
}

/** Excel keeps a wall-clock date-time as a UTC instant; ExcelJS reads it back the same way. */
const excelAt = (iso: string): Date => new Date(`${iso}Z`);

/**
 * «Details of Daily Working» as in the working file: the header row 22, a date in B carried down,
 * times in D / E as text, an Excel time and `20.10`, an event with only a To (E), an end of `00:00`.
 * `FIXTURE_SOF_EVENTS` is what the import makes of it, in the order `SofService.list` returns.
 */
function buildSofSheet(ws: ExcelJS.Worksheet): void {
  ws.getCell('B2').value = '1.  SHIPPING CO.';
  ws.getCell('F2').value = 'STANDARD  TIME  SHEET';
  ws.getCell('B6').value = KAVKAZ_IV_VESSEL_NAME;
  ws.getCell('B11').value = '8. Cargo';
  ws.getCell('C11').value = 'WHEAT IN BULK';
  ws.getCell('B15').value = '13. Charter Party: N/A';
  ws.getCell('B21').value = 'Details of Daily Working';
  ws.getCell('B22').value = 'Date:';
  ws.getCell('D22').value = 'From:';
  ws.getCell('E22').value = 'To:';
  ws.getCell('J22').value = 'Disch 24hrs';
  ws.getCell('K22').value = 'Totall disch';
  const rows: [number, ExcelJS.CellValue, ExcelJS.CellValue, ExcelJS.CellValue, string][] = [
    [23, excelAt('2026-04-30T00:00:00'), excelAt('1899-12-30T06:00:00'), null, 'ARRIVED AT ANCHORAGE'],
    [24, null, '07:30', null, 'DROPPED ANCHOR'],
    [25, null, '16:00', '17:00', 'INWARD FORMALITIES'],
    [26, null, '17:00', '24:00', 'AWAITING CUSTOM FORMALITIES'],
    [28, '01.05.2026', '00:00', '12:05', 'AWAITING COASTER'],
    [29, null, '12:05', '20.10', 'DISCHARGING FROM OWN HOLDS TO OGV'],
    [30, null, null, '21:00', 'OGV CAST OFF'],
    [31, null, '23:05', '00:00', 'AWAITING NEXT INSTRUCTION'],
  ];
  for (const [r, date, from, to, text] of rows) {
    if (date !== null) ws.getCell(`B${r}`).value = date;
    if (from !== null) ws.getCell(`D${r}`).value = from;
    if (to !== null) ws.getCell(`E${r}`).value = to;
    for (const c of ['F', 'G', 'H', 'I']) ws.getCell(`${c}${r}`).value = text;
  }
}

export const FIXTURE_SOF_EVENTS = [
  { event_date: '2026-04-30', time_from: '06:00', time_to: null, description: 'ARRIVED AT ANCHORAGE' },
  { event_date: '2026-04-30', time_from: '07:30', time_to: null, description: 'DROPPED ANCHOR' },
  { event_date: '2026-04-30', time_from: '16:00', time_to: '17:00', description: 'INWARD FORMALITIES' },
  { event_date: '2026-04-30', time_from: '17:00', time_to: '24:00', description: 'AWAITING CUSTOM FORMALITIES' },
  { event_date: '2026-05-01', time_from: '00:00', time_to: '12:05', description: 'AWAITING COASTER' },
  { event_date: '2026-05-01', time_from: '12:05', time_to: '20:10', description: 'DISCHARGING FROM OWN HOLDS TO OGV' },
  { event_date: '2026-05-01', time_from: '23:05', time_to: '24:00', description: 'AWAITING NEXT INSTRUCTION' },
  // Row 30, listed last of its day: SofService.list sorts an event without a From after the others.
  { event_date: '2026-05-01', time_from: null, time_to: '21:00', description: 'OGV CAST OFF' },
] as const;

/** OGV holds 7..1 in columns K..Q, as in the working file. */
const OGV_COLUMNS: readonly [string, number][] = [['K', 7], ['L', 6], ['M', 5], ['N', 4], ['O', 3], ['P', 2], ['Q', 1]];
/** First row of each main-vessel hold's block under «From Cargo Holds». */
const OGV_BLOCK_ROW: Readonly<Record<number, number>> = { 1: 20, 2: 27, 3: 32, 4: 39, 5: 45 };
const OGV_BLOCK_END = 51;

/** Barge receipts (row 4) and the sequence plan (row 54) of the working file, by OGV hold. */
export const FIXTURE_OGV = {
  name: 'AAI PRELUDE',
  barge: 'KAVKAZ III',
  barge_tons: { 7: 11017.974, 6: 10869, 5: 6938.661, 4: 7904.14, 3: 10456, 1: 9567.27 } as Record<number, number>,
  plan_tons: { 7: 11079, 6: 10869, 5: 8324, 4: 7900, 3: 10456, 2: 10869, 1: 9503 } as Record<number, number>,
  /** Main-vessel hold → the OGV hold its discharge went into (excel-reference §1). */
  discharge_to: { 3: 2, 5: 5 } as Record<number, number>,
  discharged_at: '2026-05-01T12:05',
} as const;

function buildOgvSheet(ws: ExcelJS.Worksheet): void {
  for (const [c, label] of [['B', '№'], ['C', 'Vessels'], ['D', 'Name of Cargo'], ['E', 'Cargo'], ['F', 'Loaded'], ['G', 'Remain'], ['H', 'Protein'], ['I', 'Commenced '], ['J', 'Completed']]) {
    ws.getCell(`${c}2`).value = label;
  }
  for (const [c, no] of OGV_COLUMNS) {
    ws.getCell(`${c}2`).value = `Hold № ${no}`;
    ws.getCell(`${c}17`).value = `Hold № ${no}`;
    ws.getCell(`${c}52`).value = `Hold № ${no}`;
    const plan = FIXTURE_OGV.plan_tons[no];
    if (plan !== undefined) ws.getCell(`${c}54`).value = plan;
    const barge = FIXTURE_OGV.barge_tons[no];
    if (barge !== undefined) ws.getCell(`${c}4`).value = barge;
  }
  ws.getCell('B3').value = `${KAVKAZ_IV_VESSEL_NAME} Transshipment from barges`;
  ws.getCell('B4').value = 1;
  ws.getCell('C4').value = FIXTURE_OGV.barge;
  ws.getCell('R17').value = 'SHIFTING CARGO BETWEEN OUR CARGO HOLDS';
  ws.getCell('E18').value = 'In hold';
  ws.getCell('F18').value = 'Discharged';
  ws.getCell('I19').value = `From Cargo Holds m/v  ${KAVKAZ_IV_VESSEL_NAME}`;
  const blocks = Object.entries(OGV_BLOCK_ROW).map(([no, row]) => [Number(no), row] as const);
  blocks.forEach(([holdNo, first], i) => {
    const last = i + 1 < blocks.length ? blocks[i + 1]![1] - 1 : OGV_BLOCK_END;
    const hold = KAVKAZ_IV_HOLDS.find((h) => h.hold_no === holdNo)!;
    for (let r = first; r <= last; r++) {
      ws.getCell(`B${r}`).value = holdNo;
      ws.getCell(`C${r}`).value = `Hold №${holdNo}`;
      ws.getCell(`D${r}`).value = hold.cargo;
      ws.getCell(`E${r}`).value = hold.loaded_tons;
    }
    const ogvHold = FIXTURE_OGV.discharge_to[holdNo];
    if (ogvHold !== undefined && hold.discharged_tons > 0) {
      ws.getCell(`I${first}`).value = excelAt(`${FIXTURE_OGV.discharged_at}:00`);
      ws.getCell(`${OGV_COLUMNS.find(([, no]) => no === ogvHold)![0]}${first}`).value = hold.discharged_tons;
    }
  });
  ws.getCell('B52').value = 'Total';
  ws.getCell('T54').value = 'TOTAL NEED TO LOAD ACCORDING SEQUENCE PLAN';
  ws.getCell('F58').value = 'CARGO PLAN';
  ws.getCell('I58').value = `m/v " ${FIXTURE_OGV.name}  "   `;
}

/**
 * CRANE CORR. of the working file (excel-reference §2): four mode blocks, the names of the
 * measured vessels above each date row, two cranes per mode, red = excluded.
 */
export const FIXTURE_CRANE = {
  blocks: [
    { header: 2, side: null, label: 'ИЗ СЕБЯ', mode: 'from_own', vessels: [null, null, 'Beta', null, null], dates: ['2024-10-24', '2025-01-15', '2025-08-06', '2025-11-09', '2025-11-17'],
      cranes: [{ scale: 1177, k: 1.06, measured: [1.02, 1.129, 1.06, 1.06, null] }, { scale: 824, k: 0.96, measured: [0.999, 1.068, 1.17, null, 0.96] }] },
    { header: 6, side: null, label: 'ПРЯМАЯ', mode: 'direct', vessels: ['GAMMA', 'Lubov', 'Шилайняй', 'AnastasiaV', 'Lydia V', 'I. VIKULOV'], dates: ['2025-02-14', '2025-08-09', '2025-08-17', '2025-08-27', '2025-08-28', '2025-10-19'],
      cranes: [{ scale: 2154, k: 1.13, measured: [1.07, 1.1, 1.1, 1.178, 1.13, 1.39], red: [5] }, { scale: 610, k: 1.04, measured: [1.04, 1.245, 0.82, 0.875, 0.9, 1.04] }] },
    { header: 10, side: 'port side', label: 'В СЕБЯ', mode: 'into_own_port', vessels: ['Lydia V', 'Bravo', 'Delta', 'Vladimir', 'I.Vikulov', 'Diana Maria', 'Beta'], dates: ['2025-09-03', '2025-09-04', '2025-09-05', '2025-09-06', '2025-10-03', '2025-11-04', '2025-11-08'],
      cranes: [{ scale: 1387, k: 1.06, measured: [1.1, 1.11, 1.07, 1.06, 1.06, null, 1.09] }, { scale: 604, k: 1.01, measured: [0.99, 0.89, 0.88, 0.94, 0.9, 1.01, null] }] },
    { header: 14, side: 'st. side', label: 'В СЕБЯ', mode: 'into_own_starboard', vessels: ['Beta', 'C.I.Vikulov', 'ALISA V'], dates: ['2025-08-05', '2025-09-09', '2025-10-14'],
      cranes: [{ scale: 1269, k: 0.98, measured: [0.967, 0.98, 1.1] }, { scale: 810, k: 1.09, measured: [1.25, 1.09, 1.11], red: [0] }] },
  ],
} as const;

function buildCraneSheet(ws: ExcelJS.Worksheet): void {
  const cols = ['G', 'H', 'I', 'J', 'K', 'L', 'M'];
  for (const b of FIXTURE_CRANE.blocks) {
    if (b.side) ws.getCell(`A${b.header}`).value = b.side;
    ws.getCell(`B${b.header}`).value = b.label;
    ws.getCell(`C${b.header}`).value = 'ВЕСЫ';
    ws.getCell(`D${b.header}`).value = 'КОРР';
    b.dates.forEach((d, i) => {
      ws.getCell(`${cols[i]}${b.header}`).value = excelAt(`${d}T00:00:00`);
      const vessel = b.vessels[i];
      if (vessel) ws.getCell(`${cols[i]}${b.header - 1}`).value = vessel;
    });
    b.cranes.forEach((c, j) => {
      const r = b.header + 1 + j;
      ws.getCell(`B${r}`).value = `КРАН ${j + 1}`;
      ws.getCell(`C${r}`).value = c.scale;
      ws.getCell(`F${r}`).value = c.k;
      c.measured.forEach((k, i) => {
        if (k === null) return;
        const cell = ws.getCell(`${cols[i]}${r}`);
        cell.value = k;
        if ('red' in c && (c.red as readonly number[]).includes(i)) cell.font = { color: { argb: 'FFFF0000' } };
      });
      // The file keeps its own average in S; the reader does not take it.
      ws.getCell(`S${r}`).value = 1;
    });
  }
  ws.getCell('B18').value = 'Kavkaz I';
  ws.getCell('C18').value = 'До обнул.';
}

export type CellDump = Record<string, string | number | boolean | null>;

/** Sheet name → non-empty cell values by address; what "same fixture" means for the freshness test. */
export function dumpWorkbook(wb: ExcelJS.Workbook): Record<string, CellDump> {
  const out: Record<string, CellDump> = {};
  for (const ws of wb.worksheets) {
    const cells: CellDump = {};
    ws.eachRow((row) => {
      row.eachCell((cell) => {
        const v = cell.value;
        cells[cell.address] =
          v === null || typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean'
            ? v
            : JSON.stringify(v);
      });
    });
    out[ws.name] = cells;
  }
  return out;
}
