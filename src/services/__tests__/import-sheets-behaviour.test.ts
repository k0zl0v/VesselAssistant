import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { isAppError } from '../errors';
import {
  asNumber,
  asString,
  cellValue,
  excelDate,
  excelDateTime,
  excelTime,
  parseCraneSheet,
  parseOgvSheet,
  parseSofSheet,
  type ImportRowError,
} from '../importSheets';

/**
 * Behaviour of the sheet readers of FR-12 (`importSheets.ts`), cell by cell: what a value of the
 * operators' workbook becomes, and which cell is refused with which code. Mutation tests of
 * PROJ-0021/14 showed these rules were exercised only through the one committed fixture.
 */

function sheet(name = 'S'): ExcelJS.Worksheet {
  return new ExcelJS.Workbook().addWorksheet(name);
}

const refused = (rows: ImportRowError[]) => rows.map((r) => [r.sheet, r.cell, r.hold_no, isAppError(r.error) && r.error.code, isAppError(r.error) && r.error.params]);

describe('cellValue: a cell as the operator sees it', () => {
  it('given empty, formula-with-result, rich text, hyperlink and bare formula cells, when read, then each yields its visible value', () => {
    const ws = sheet();
    ws.getCell('A1').value = { formula: 'B1*2', result: 42 } as ExcelJS.CellFormulaValue;
    ws.getCell('A2').value = { richText: [{ text: 'DIANA ' }, { text: 'MARIA' }] };
    ws.getCell('A3').value = { text: 'VELES', hyperlink: 'https://x' };
    ws.getCell('A4').value = { formula: 'B1*2' } as ExcelJS.CellFormulaValue;
    ws.getCell('A5').value = { sharedFormula: 'A4' } as unknown as ExcelJS.CellValue;
    ws.getCell('A6').value = new Date(Date.UTC(2026, 4, 1));
    ws.getCell('A7').value = 12.5;
    ws.getCell('A8').value = { formula: 'X', result: undefined } as unknown as ExcelJS.CellValue;
    expect(cellValue(ws, 'A1')).toBe(42);
    expect(cellValue(ws, 'A2')).toBe('DIANA MARIA');
    expect(cellValue(ws, 'A3')).toBe('VELES');
    expect(cellValue(ws, 'A4')).toBeNull();
    expect(cellValue(ws, 'A5')).toBeNull();
    expect(cellValue(ws, 'A6')).toEqual(new Date(Date.UTC(2026, 4, 1)));
    expect(cellValue(ws, 'A7')).toBe(12.5);
    expect(cellValue(ws, 'A8')).toBeNull();
    expect(cellValue(ws, 'Z99')).toBeNull();
    ws.getCell('A9').value = { error: '#N/A' } as ExcelJS.CellErrorValue;
    expect(cellValue(ws, 'A9')).toEqual({ error: '#N/A' });
  });
});

describe('asNumber / asString: tonnage and names from cells', () => {
  it('given numbers and number texts, when read as a number, then comma decimals and padding are accepted and junk is null', () => {
    expect(asNumber(1177)).toBe(1177);
    expect(asNumber(' 1177,5 ')).toBe(1177.5);
    expect(asNumber('824.25')).toBe(824.25);
    expect(asNumber('0')).toBe(0);
    expect(asNumber(Infinity)).toBeNull();
    expect(asNumber(NaN)).toBeNull();
    expect(asNumber('')).toBeNull();
    expect(asNumber('   ')).toBeNull();
    expect(asNumber(null)).toBeNull();
    expect(asNumber(undefined)).toBeNull();
    expect(asNumber(new Date(0))).toBeNull();
    expect(asNumber('12 t')).toBeNull();
    expect(asNumber(true)).toBeNull();
  });

  it('given texts with runs of whitespace, when read as a string, then they collapse to single spaces and blank is null', () => {
    expect(asString('  DIANA \n\t MARIA  ')).toBe('DIANA MARIA');
    expect(asString('   ')).toBeNull();
    expect(asString('')).toBeNull();
    expect(asString(null)).toBeNull();
    expect(asString(undefined)).toBeNull();
    expect(asString(new Date(0))).toBeNull();
    expect(asString(12.5)).toBe('12.5');
    expect(asString('A')).toBe('A');
  });
});

describe('excelDate / excelTime / excelDateTime', () => {
  it('given date cells and texts, when read, then DD.MM.YYYY, D/M/YYYY and ISO become YYYY-MM-DD; impossible dates are invalid', () => {
    expect(excelDate(new Date(Date.UTC(2026, 4, 1, 23, 0)))).toBe('2026-05-01');
    expect(excelDate(new Date(NaN))).toBe('invalid');
    expect(excelDate('01.05.2026')).toBe('2026-05-01');
    expect(excelDate('1/5/2026')).toBe('2026-05-01');
    expect(excelDate('2026-05-01')).toBe('2026-05-01');
    expect(excelDate('2026-05-01T10:00')).toBe('2026-05-01');
    expect(excelDate(' 2026-12-31 ')).toBe('2026-12-31');
    expect(excelDate('31.02.2026')).toBe('invalid');
    expect(excelDate('2026-13-01')).toBe('invalid');
    expect(excelDate('2026-02-30')).toBe('invalid');
    expect(excelDate('29.02.2027')).toBe('invalid');
    expect(excelDate('29.02.2028')).toBe('2028-02-29');
    expect(excelDate('x01.05.2026')).toBe('invalid');
    expect(excelDate('01.05.2026x')).toBe('invalid');
    expect(excelDate('x2026-05-01')).toBe('invalid');
    expect(excelDate('2026-5-01')).toBe('invalid');
    expect(excelDate('2026-05-1')).toBe('invalid');
    expect(excelDate('20260-05-01')).toBe('invalid');
    expect(excelDate('2026-ab-01')).toBe('invalid');
    expect(excelDate('tomorrow')).toBe('invalid');
    expect(excelDate('')).toBeNull();
    expect(excelDate('   ')).toBeNull();
    expect(excelDate(null)).toBeNull();
    expect(excelDate(undefined)).toBeNull();
  });

  it('given time cells, when read, then Excel times, day fractions, 16:00, 20.10 and 24:00 become HH:MM; the rest is invalid', () => {
    expect(excelTime(new Date(Date.UTC(1899, 11, 30, 8, 5)))).toBe('08:05');
    expect(excelTime(new Date(NaN))).toBe('invalid');
    expect(excelTime(0.5)).toBe('12:00');
    expect(excelTime(0)).toBe('00:00');
    expect(excelTime(1)).toBe('24:00');
    expect(excelTime(0.75 + 10 / 1440)).toBe('18:10');
    expect(excelTime(1.01)).toBe('invalid');
    expect(excelTime(-0.01)).toBe('invalid');
    expect(excelTime(NaN)).toBe('invalid');
    expect(excelTime('16:00')).toBe('16:00');
    expect(excelTime(' 8:30 ')).toBe('08:30');
    expect(excelTime('20.10')).toBe('20:10');
    expect(excelTime('24:00')).toBe('24:00');
    expect(excelTime('24:30')).toBe('invalid');
    expect(excelTime('25:00')).toBe('invalid');
    expect(excelTime('16:00x')).toBe('invalid');
    expect(excelTime('x16:00')).toBe('invalid');
    expect(excelTime('16:0')).toBe('invalid');
    expect(excelTime('   ')).toBeNull();
    expect(excelTime('')).toBeNull();
    expect(excelTime(null)).toBeNull();
    expect(excelTime(undefined)).toBeNull();
  });

  it('given a date-time cell, when read, then its UTC wall clock is the date and the time; anything else is null', () => {
    expect(excelDateTime(new Date(Date.UTC(2026, 0, 9, 7, 3)))).toEqual({ date: '2026-01-09', time: '07:03' });
    expect(excelDateTime(new Date(NaN))).toBeNull();
    expect(excelDateTime('2026-01-09 07:03')).toBeNull();
  });
});

describe('parseSofSheet: Details of Daily Working', () => {
  function sof(rows: [unknown, unknown, unknown, unknown][], headerRow = 5): ExcelJS.Worksheet {
    const ws = sheet('SOF');
    ws.getCell(`B${headerRow}`).value = 'Date:';
    ws.getCell(`D${headerRow}`).value = 'From:';
    ws.getCell(`E${headerRow}`).value = 'To:';
    rows.forEach(([b, d, e, f], i) => {
      const r = headerRow + 1 + i;
      if (b !== undefined) ws.getCell(`B${r}`).value = b as ExcelJS.CellValue;
      if (d !== undefined) ws.getCell(`D${r}`).value = d as ExcelJS.CellValue;
      if (e !== undefined) ws.getCell(`E${r}`).value = e as ExcelJS.CellValue;
      if (f !== undefined) ws.getCell(`F${r}`).value = f as ExcelJS.CellValue;
    });
    return ws;
  }

  it('given events under the header, when parsed, then the date carries down, 00:00 after a start is 24:00 and each event keeps its cell', () => {
    const out = parseSofSheet(
      sof([
        ['01.05.2026', '22:00', '23:05', 'NOR tendered'],
        [undefined, '23:05', '00:00', 'Free pratique'],
        [undefined, undefined, '24:00', 'C/O IN PROGRESS'],
        ['02.05.2026', '00:00', '00:00', 'Nothing'],
        [undefined, '06:00', undefined, 'Commenced'],
        [undefined, undefined, '00:00', 'Ends at midnight, no start'],
        [undefined, undefined, undefined, undefined],
      ]),
    );
    expect(out.sheet_name).toBe('SOF');
    expect(out.rejected).toEqual([]);
    expect(out.events).toEqual([
      { cell: 'F6', event_date: '2026-05-01', time_from: '22:00', time_to: '23:05', description: 'NOR tendered' },
      { cell: 'F7', event_date: '2026-05-01', time_from: '23:05', time_to: '24:00', description: 'Free pratique' },
      { cell: 'F8', event_date: '2026-05-01', time_from: null, time_to: '24:00', description: 'C/O IN PROGRESS' },
      { cell: 'F9', event_date: '2026-05-02', time_from: '00:00', time_to: '00:00', description: 'Nothing' },
      { cell: 'F10', event_date: '2026-05-02', time_from: '06:00', time_to: null, description: 'Commenced' },
      { cell: 'F11', event_date: '2026-05-02', time_from: null, time_to: '00:00', description: 'Ends at midnight, no start' },
    ]);
  });

  it('given bad rows, when parsed, then each is refused with its cell and value, and an invalid date stops the carry-down', () => {
    const out = parseSofSheet(
      sof([
        [undefined, '01:00', '02:00', 'before any date'],
        ['01.05.2026', 'xx', '02:00', 'bad from'],
        [undefined, '01:00', 'yy', 'bad to'],
        [undefined, '05:00', '04:00', 'ends before it starts'],
        [undefined, '24:00', undefined, 'starts at 24:00'],
        ['31.02.2026', '01:00', '02:00', 'impossible date'],
        [undefined, '01:00', '02:00', 'after the impossible date'],
        ['03.05.2026', '04:00', '04:00', 'zero-length is fine'],
      ]),
    );
    expect(refused(out.rejected)).toEqual([
      ['SOF', 'B6', null, 'import.sof_row_invalid', { value: '' }],
      ['SOF', 'D7', null, 'import.sof_row_invalid', { value: 'xx' }],
      ['SOF', 'E8', null, 'import.sof_row_invalid', { value: 'yy' }],
      ['SOF', 'D9', null, 'import.sof_row_invalid', { value: '05:00–04:00' }],
      ['SOF', 'D10', null, 'import.sof_row_invalid', { value: '24:00–' }],
      ['SOF', 'B11', null, 'import.sof_row_invalid', { value: '31.02.2026' }],
      ['SOF', 'B12', null, 'import.sof_row_invalid', { value: '' }],
    ]);
    expect(out.events).toEqual([{ cell: 'F13', event_date: '2026-05-03', time_from: '04:00', time_to: '04:00', description: 'zero-length is fine' }]);
  });

  it('given the header at row 80, when parsed, then it is found; at row 81 or with only one of Date/From, no event is read', () => {
    expect(parseSofSheet(sof([['01.05.2026', '01:00', '02:00', 'x']], 80)).events).toHaveLength(1);
    expect(parseSofSheet(sof([['01.05.2026', '01:00', '02:00', 'x']], 81)).events).toEqual([]);
    const onlyDate = sheet();
    onlyDate.getCell('B5').value = 'Date:';
    onlyDate.getCell('D5').value = 'Start';
    onlyDate.getCell('B6').value = '01.05.2026';
    onlyDate.getCell('F6').value = 'x';
    expect(parseSofSheet(onlyDate).events).toEqual([]);
    const notAtStart = sheet();
    notAtStart.getCell('B5').value = 'Update';
    notAtStart.getCell('D5').value = 'From:';
    notAtStart.getCell('B6').value = '01.05.2026';
    notAtStart.getCell('F6').value = 'x';
    expect(parseSofSheet(notAtStart).events).toEqual([]);
    const fromNotAtStart = sheet();
    fromNotAtStart.getCell('B5').value = 'Date:';
    fromNotAtStart.getCell('D5').value = 'Time from';
    fromNotAtStart.getCell('B6').value = '01.05.2026';
    fromNotAtStart.getCell('F6').value = 'x';
    expect(parseSofSheet(fromNotAtStart).events).toEqual([]);
  });

  it('given the first header row, when a later row also reads Date/From, then events start under the first one and the later header row is a bad date', () => {
    const ws = sof([['01.05.2026', '01:00', '02:00', 'first']]);
    ws.getCell('B8').value = 'Date:';
    ws.getCell('D8').value = 'From:';
    ws.getCell('F8').value = 'header text with a description';
    const out = parseSofSheet(ws);
    expect(out.events.map((e) => e.cell)).toEqual(['F6']);
    expect(refused(out.rejected)).toEqual([['SOF', 'B8', null, 'import.sof_row_invalid', { value: 'Date:' }]]);
  });

  it('given the Time Sheet header cells, when parsed, then company drops its number, cargo needs its label and charter party its label', () => {
    const ws = sof([]);
    ws.getCell('B2').value = '12. NORD SHIPPING LTD';
    ws.getCell('B11').value = 'Cargo:';
    ws.getCell('C11').value = 'WHEAT 12.5';
    ws.getCell('B15').value = 'Charter party: GENCON 94: amended';
    expect(parseSofSheet(ws).time_sheet).toEqual({
      shipping_company: 'NORD SHIPPING LTD',
      cargo_description: 'WHEAT 12.5',
      charter_party: 'GENCON 94: amended',
    });

    const other = sof([]);
    other.getCell('B2').value = 'NORD 1. SHIPPING';
    other.getCell('B11').value = 'Remarks';
    other.getCell('C11').value = 'WHEAT';
    other.getCell('B15').value = 'Laytime: 3 days';
    expect(parseSofSheet(other).time_sheet).toEqual({ shipping_company: 'NORD 1. SHIPPING', cargo_description: null, charter_party: null });

    const bare = sof([]);
    bare.getCell('B2').value = '1.';
    bare.getCell('B15').value = 'Charter party:';
    expect(parseSofSheet(bare).time_sheet).toEqual({ shipping_company: null, cargo_description: null, charter_party: null });

    const spaced = sof([]);
    spaced.getCell('B2').value = '1.NORD';
    spaced.getCell('B15').value = 'Charter party';
    expect(parseSofSheet(spaced).time_sheet.shipping_company).toBe('NORD');
    expect(parseSofSheet(spaced).time_sheet.charter_party).toBeNull();
    const many = sof([]);
    many.getCell('B2').value = '123.  NORD';
    expect(parseSofSheet(many).time_sheet.shipping_company).toBe('NORD');
    expect(parseSofSheet(sof([])).time_sheet).toEqual({ shipping_company: null, cargo_description: null, charter_party: null });
  });
});

describe('parseOgvSheet: cargo plan, barges and the main holds', () => {
  it('given barges and main-hold rows, when parsed, then each non-empty hold cell is a part with its tonnage, source and times', () => {
    const ws = sheet('OGV');
    ws.getCell('B1').value = 'CARGO PLAN';
    ws.getCell('D1').value = 'm/v "AAI   PRELUDE"';
    ws.getCell('K2').value = 'Hold № 3';
    ws.getCell('L2').value = 'Hold №1';
    ws.getCell('M2').value = 'HOLD № 12';
    ws.getCell('B3').value = 'Transshipment from barges';
    ws.getCell('C4').value = 'VELES';
    ws.getCell('K4').value = 1000;
    ws.getCell('L4').value = '500,5';
    ws.getCell('M4').value = 0;
    ws.getCell('I4').value = new Date(Date.UTC(2026, 4, 1, 8, 0));
    ws.getCell('J4').value = new Date(Date.UTC(2026, 4, 1, 20, 30));
    ws.getCell('C5').value = 'NO TONS';
    ws.getCell('K5').value = '   ';
    ws.getCell('B6').value = 'From Cargo Holds';
    ws.getCell('B7').value = 3;
    ws.getCell('M7').value = 1177;
    ws.getCell('B8').value = '5';
    ws.getCell('K8').value = 824;
    ws.getCell('I8').value = new Date(Date.UTC(2026, 4, 2, 6, 0));
    ws.getCell('B9').value = 'TOTAL';
    ws.getCell('K9').value = 2001;
    ws.getCell('B10').value = 'TOTAL NEED TO LOAD ACCORDING SEQUENCE PLAN';
    ws.getCell('K10').value = 7000;
    ws.getCell('L10').value = 'n/a';
    const out = parseOgvSheet(ws);
    expect(out.sheet_name).toBe('OGV');
    expect(out.name).toBe('AAI PRELUDE');
    expect(out.rejected).toEqual([]);
    expect(out.holds).toEqual([
      { hold_no: 1, planned_tons: 0 },
      { hold_no: 3, planned_tons: 7000 },
      { hold_no: 12, planned_tons: 0 },
    ]);
    expect(out.barges).toEqual([
      { cell: 'K4', ogv_hold_no: 3, tons: 1000, source_name: 'VELES', started: { date: '2026-05-01', time: '08:00' }, completed: { date: '2026-05-01', time: '20:30' } },
      { cell: 'L4', ogv_hold_no: 1, tons: 500.5, source_name: 'VELES', started: { date: '2026-05-01', time: '08:00' }, completed: { date: '2026-05-01', time: '20:30' } },
    ]);
    expect(out.discharges).toEqual([
      { cell: 'M7', ogv_hold_no: 12, tons: 1177, hold_no: 3, started: null, completed: null },
      { cell: 'K8', ogv_hold_no: 3, tons: 824, hold_no: 5, started: { date: '2026-05-02', time: '06:00' }, completed: null },
    ]);
  });

  it('given negative or text tonnage, a barge without a source and a main row without a hold, when parsed, then each cell is refused', () => {
    const ws = sheet('OGV');
    ws.getCell('K2').value = 'Hold № 1';
    ws.getCell('B3').value = 'Transshipment from barges';
    ws.getCell('C4').value = 'VELES';
    ws.getCell('K4').value = -5;
    ws.getCell('K5').value = 100; // no source in C5
    ws.getCell('C6').value = 'DIANA';
    ws.getCell('K6').value = 'lots';
    ws.getCell('B7').value = 'From Cargo Holds';
    ws.getCell('B8').value = 'hold?';
    ws.getCell('K8').value = 50;
    ws.getCell('B9').value = 2;
    ws.getCell('K9').value = -1;
    ws.getCell('K10').value = 70; // a main row with no hold in B
    const out = parseOgvSheet(ws);
    expect(refused(out.rejected)).toEqual([
      ['OGV', 'K4', null, 'import.ogv_row_invalid', { value: '-5' }],
      ['OGV', 'C5', null, 'import.ogv_row_invalid', { value: '' }],
      ['OGV', 'K6', null, 'import.ogv_row_invalid', { value: 'lots' }],
      ['OGV', 'B8', null, 'import.ogv_row_invalid', { value: 'hold?' }],
      ['OGV', 'K9', 2, 'import.ogv_row_invalid', { value: '-1' }],
      ['OGV', 'B10', null, 'import.ogv_row_invalid', { value: '' }],
    ]);
    expect(out.barges).toEqual([]);
    expect(out.discharges).toEqual([]);
    expect(out.name).toBeNull();
  });

  it('given hold headers in row 5 (not row 6) and a repeated header row, when parsed, then holds are found and a header row ends the barge block', () => {
    const ws = sheet('OGV');
    ws.getCell('K5').value = 'Hold № 2';
    ws.getCell('B6').value = 'Transshipment from barges';
    ws.getCell('C7').value = 'VELES';
    ws.getCell('K7').value = 10;
    ws.getCell('K8').value = 'Hold № 2';
    ws.getCell('C9').value = 'AFTER HEADER';
    ws.getCell('K9').value = 20;
    const out = parseOgvSheet(ws);
    expect(out.holds).toEqual([{ hold_no: 2, planned_tons: 0 }]);
    expect(out.barges.map((b) => [b.cell, b.tons])).toEqual([['K7', 10]]);

    const late = sheet('OGV');
    late.getCell('K6').value = 'Hold № 2';
    expect(parseOgvSheet(late).holds).toEqual([]);

    const twoRows = sheet('OGV');
    twoRows.getCell('K1').value = 'Hold № 1';
    twoRows.getCell('K2').value = 'Hold № 9';
    expect(parseOgvSheet(twoRows).holds).toEqual([{ hold_no: 1, planned_tons: 0 }]);
  });

  it('given two hold columns and a row naming only one of them as a hold, when parsed, then the row is a header, not a barge row', () => {
    const ws = sheet('OGV');
    ws.getCell('K2').value = 'Hold№1';
    ws.getCell('L2').value = 'Hold№2';
    ws.getCell('B3').value = 'Transshipment from barges';
    ws.getCell('C4').value = 'VELES';
    ws.getCell('K4').value = 'Hold№1';
    ws.getCell('L4').value = 5;
    const out = parseOgvSheet(ws);
    expect(out.rejected).toEqual([]);
    expect(out.barges).toEqual([]);
  });

  it('given a header repeated inside the main block, when parsed, then the main block continues after it', () => {
    const ws = sheet('OGV');
    ws.getCell('K2').value = 'Hold № 1';
    ws.getCell('B3').value = 'From Cargo Holds';
    ws.getCell('K4').value = 'Hold № 1';
    ws.getCell('B5').value = 4;
    ws.getCell('K5').value = 30;
    expect(parseOgvSheet(ws).discharges.map((d) => [d.cell, d.hold_no, d.tons])).toEqual([['K5', 4, 30]]);
  });

  it('given a sub-total row named «Total of barges» and another vessel line later, when parsed, then only an exact TOTAL ends the block and the first m/v wins', () => {
    const ws = sheet('OGV');
    ws.getCell('B1').value = 'CARGO PLAN m/v ALPHA';
    ws.getCell('K2').value = 'Hold № 1';
    ws.getCell('B3').value = 'From Cargo Holds';
    ws.getCell('B4').value = 'Total of barges';
    ws.getCell('K4').value = 5;
    ws.getCell('B5').value = 2;
    ws.getCell('K5').value = 6;
    ws.getCell('B6').value = 'Sub total';
    ws.getCell('B7').value = 3;
    ws.getCell('K7').value = 7;
    ws.getCell('B8').value = 'CARGO PLAN';
    ws.getCell('C8').value = 'm/v BETA';
    const out = parseOgvSheet(ws);
    expect(out.name).toBe('ALPHA');
    expect(out.discharges.map((d) => [d.cell, d.hold_no])).toEqual([['K5', 2], ['K7', 3]]);
    expect(refused(out.rejected)).toEqual([['OGV', 'B4', null, 'import.ogv_row_invalid', { value: 'Total of barges' }]]);
  });

  it('given m/v names with and without quotes and spacing, when parsed, then the name is trimmed and inner spaces collapse', () => {
    const name = (v: string) => {
      const ws = sheet('OGV');
      ws.getCell('B1').value = 'CARGO PLAN';
      ws.getCell('C1').value = v;
      return parseOgvSheet(ws).name;
    };
    expect(name('m/v "AAI   PRELUDE"')).toBe('AAI PRELUDE');
    expect(name('m/v AAI PRELUDE')).toBe('AAI PRELUDE');
    expect(name('M/V"AAI PRELUDE" ')).toBe('AAI PRELUDE');
    expect(name('m/v  " AAI PRELUDE "')).toBe('AAI PRELUDE');
    expect(name('m/vAAI')).toBe('AAI');
    expect(name('plan of AAI')).toBeNull();
    const noPlan = sheet('OGV');
    noPlan.getCell('C1').value = 'm/v ALPHA';
    expect(parseOgvSheet(noPlan).name).toBeNull();
  });

  it('given multi-digit hold numbers and odd spacing in the headers, when parsed, then the hold number is the whole number', () => {
    const ws = sheet('OGV');
    ws.getCell('K2').value = 'Hold  №  10';
    ws.getCell('L2').value = 'hold№11';
    expect(parseOgvSheet(ws).holds.map((h) => h.hold_no)).toEqual([10, 11]);
  });
});

describe('parseCraneSheet: measurements, working coefficients and the shift', () => {
  function crane(): ExcelJS.Worksheet {
    const ws = sheet('CRANE CORR.');
    ws.getCell('G1').value = 'VELES';
    ws.getCell('H1').value = 'DIANA';
    ws.getCell('B2').value = 'ИЗ СЕБЯ';
    ws.getCell('C2').value = 'ВЕСЫ';
    ws.getCell('G2').value = '01.05.2026';
    ws.getCell('H2').value = new Date(Date.UTC(2026, 4, 2));
    ws.getCell('I2').value = 'not a date';
    ws.getCell('B3').value = 'Кран 1';
    ws.getCell('C3').value = 2154;
    ws.getCell('F3').value = 1.13;
    ws.getCell('G3').value = 1.1;
    ws.getCell('H3').value = '1,2';
    ws.getCell('H3').font = { color: { argb: 'FFFF0000' } };
    ws.getCell('I3').value = 1.3; // under a header that is not a date
    ws.getCell('J3').value = 1.4; // under no header
    ws.getCell('B4').value = 'Crane 2';
    ws.getCell('C4').value = 0;
    ws.getCell('G4').value = 1.05;
    ws.getCell('G4').font = { color: { argb: 'FF0000' } };
    ws.getCell('B5').value = 'remarks';
    ws.getCell('G5').value = 9;
    return ws;
  }

  it('given a block of two cranes, when parsed, then shifts, working k and measurements with vessel, date and red exclusion are read', () => {
    const out = parseCraneSheet(crane());
    expect(out.sheet_name).toBe('CRANE CORR.');
    expect(out.rejected).toEqual([]);
    expect(out.shifts).toEqual([{ cell: 'C3', crane: 'Кран 1', mode: 'from_own', scale_tons: 2154 }]);
    expect(out.working).toEqual([{ cell: 'F3', crane: 'Кран 1', mode: 'from_own', coefficient: 1.13 }]);
    expect(out.measurements).toEqual([
      { cell: 'G3', crane: 'Кран 1', mode: 'from_own', vessel_name: 'VELES', measured_on: '2026-05-01', coefficient: 1.1, excluded: false },
      { cell: 'H3', crane: 'Кран 1', mode: 'from_own', vessel_name: 'DIANA', measured_on: '2026-05-02', coefficient: 1.2, excluded: true },
      { cell: 'G4', crane: 'Crane 2', mode: 'from_own', vessel_name: 'VELES', measured_on: '2026-05-01', coefficient: 1.05, excluded: true },
    ]);
  });

  it('given bad scale, working and measured values, when parsed, then each is refused with its cell', () => {
    const ws = sheet('CRANE CORR.');
    ws.getCell('B1').value = 'ПРЯМОЙ ВАРИАНТ';
    ws.getCell('C1').value = 'весы';
    ws.getCell('G1').value = '01.05.2026';
    ws.getCell('B2').value = 'Кран 1';
    ws.getCell('C2').value = -1;
    ws.getCell('F2').value = 0;
    ws.getCell('G2').value = 0;
    ws.getCell('B3').value = 'Кран 2';
    ws.getCell('C3').value = 'x';
    ws.getCell('F3').value = 'k';
    ws.getCell('G3').value = -0.5;
    ws.getCell('B4').value = 'Кран 3';
    ws.getCell('F4').value = -1;
    ws.getCell('G4').value = 'n';
    const out = parseCraneSheet(ws);
    expect(refused(out.rejected)).toEqual([
      ['CRANE CORR.', 'C2', null, 'import.crane_row_invalid', { value: '-1' }],
      ['CRANE CORR.', 'F2', null, 'import.crane_row_invalid', { value: '0' }],
      ['CRANE CORR.', 'G2', null, 'import.crane_row_invalid', { value: '0' }],
      ['CRANE CORR.', 'C3', null, 'import.crane_row_invalid', { value: 'x' }],
      ['CRANE CORR.', 'F3', null, 'import.crane_row_invalid', { value: 'k' }],
      ['CRANE CORR.', 'G3', null, 'import.crane_row_invalid', { value: '-0.5' }],
      ['CRANE CORR.', 'F4', null, 'import.crane_row_invalid', { value: '-1' }],
      ['CRANE CORR.', 'G4', null, 'import.crane_row_invalid', { value: 'n' }],
    ]);
    expect(out.measurements).toEqual([]);
    expect(out.working).toEqual([]);
    expect(out.shifts).toEqual([]);
  });

  it('given the four mode labels and sides, when parsed, then each block gets its mode; an unknown label is refused', () => {
    const ws = sheet('CRANE CORR.');
    const block = (r: number, a: string, b: string) => {
      ws.getCell(`A${r}`).value = a;
      ws.getCell(`B${r}`).value = b;
      ws.getCell(`C${r}`).value = 'ВЕСЫ';
      ws.getCell(`B${r + 1}`).value = 'Кран 1';
      ws.getCell(`F${r + 1}`).value = 1 + r / 100;
    };
    block(1, '', 'из себя');
    block(3, '', 'Прямой');
    block(5, 'port side', 'В СЕБЯ');
    block(7, 'st. side', 'В СЕБЯ');
    block(9, 'bow', 'В СЕБЯ');
    block(11, '', 'ДРУГОЙ');
    block(13, 'port side', 'В СЕБЯ ЕЩЁ');
    block(15, '', 'В СЕБЯ');
    block(17, '', '');
    const out = parseCraneSheet(ws);
    expect(out.working.map((w) => [w.cell, w.mode])).toEqual([
      ['F2', 'from_own'],
      ['F4', 'direct'],
      ['F6', 'into_own_port'],
      ['F8', 'into_own_starboard'],
    ]);
    expect(refused(out.rejected)).toEqual([
      ['CRANE CORR.', 'B9', null, 'import.crane_row_invalid', { value: 'В СЕБЯ' }],
      ['CRANE CORR.', 'B11', null, 'import.crane_row_invalid', { value: 'ДРУГОЙ' }],
      ['CRANE CORR.', 'B13', null, 'import.crane_row_invalid', { value: 'В СЕБЯ ЕЩЁ' }],
      ['CRANE CORR.', 'B15', null, 'import.crane_row_invalid', { value: 'В СЕБЯ' }],
      ['CRANE CORR.', 'B17', null, 'import.crane_row_invalid', { value: '' }],
    ]);
  });

  it('given a header in row 1, more than four crane rows and a «ВЕСЫ» that is not alone, when parsed, then no vessel row, at most four cranes, and only an exact ВЕСЫ opens a block', () => {
    const ws = sheet('CRANE CORR.');
    ws.getCell('B1').value = 'ИЗ СЕБЯ';
    ws.getCell('C1').value = 'ВЕСЫ';
    ws.getCell('G1').value = '01.05.2026';
    for (let c = 2; c <= 6; c++) {
      ws.getCell(`B${c}`).value = `Кран ${c - 1}`;
      ws.getCell(`G${c}`).value = 1 + c / 100;
    }
    ws.getCell('B10').value = 'ИЗ СЕБЯ';
    ws.getCell('C10').value = 'ВЕСЫ, т';
    ws.getCell('B11').value = 'Кран 9';
    ws.getCell('F11').value = 1.5;
    ws.getCell('B12').value = 'ИЗ СЕБЯ';
    ws.getCell('C12').value = 'ИТОГО ВЕСЫ';
    ws.getCell('B13').value = 'Кран 8';
    ws.getCell('F13').value = 1.6;
    const out = parseCraneSheet(ws);
    expect(out.measurements.map((m) => [m.cell, m.vessel_name])).toEqual([
      ['G2', null],
      ['G3', null],
      ['G4', null],
      ['G5', null],
    ]);
    expect(out.working).toEqual([]);
  });

  it('given a block on the last row of the sheet, when parsed, then the block is read and nothing past the end is', () => {
    const ws = sheet('CRANE CORR.');
    ws.getCell('B1').value = 'ИЗ СЕБЯ';
    ws.getCell('C1').value = 'ВЕСЫ';
    ws.getCell('B2').value = 'Кран 1';
    ws.getCell('C2').value = 100;
    expect(parseCraneSheet(ws).shifts).toEqual([{ cell: 'C2', crane: 'Кран 1', mode: 'from_own', scale_tons: 100 }]);
  });

  it('given colours that are not pure red, when parsed, then the measurement is not excluded', () => {
    const ws = sheet('CRANE CORR.');
    ws.getCell('B1').value = 'ИЗ СЕБЯ';
    ws.getCell('C1').value = 'ВЕСЫ';
    ws.getCell('G1').value = '01.05.2026';
    ws.getCell('H1').value = '01.05.2026';
    ws.getCell('I1').value = '01.05.2026';
    ws.getCell('J1').value = '01.05.2026';
    ws.getCell('B2').value = 'Кран 1';
    ws.getCell('G2').value = 1.1;
    ws.getCell('G2').font = { color: { argb: 'FFFF00001' } };
    ws.getCell('H2').value = 1.1;
    ws.getCell('H2').font = { color: { argb: 'AAFF0000' } };
    ws.getCell('I2').value = 1.1;
    ws.getCell('I2').font = { bold: true };
    ws.getCell('J2').value = 1.1;
    ws.getCell('J2').font = { color: { argb: 'ffff0000' } };
    expect(parseCraneSheet(ws).measurements.map((m) => [m.cell, m.excluded])).toEqual([
      ['G2', false],
      ['H2', false],
      ['I2', false],
      ['J2', true],
    ]);
  });
});
