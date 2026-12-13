import type ExcelJS from 'exceljs';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadCargoByHold } from '../../components/documents/cargoByHold';
import { CargoLotService } from '../CargoLotService';
import { DocumentEngine } from '../DocumentEngine';
import { formatLocalStamp } from '../documents/localTime';
import { OgvService } from '../OgvService';
import { SofService } from '../SofService';
import { SofTimeSheetService } from '../SofTimeSheetService';
import { VoyageService } from '../VoyageService';
import { KAVKAZ_IV_VESSEL_NAME } from '../../fixtures/kavkaz-iv';
import type { NodeDb } from '../db-node';
import { loadXlsx, seedAppendixCVoyage, seedCraneShift, seedSofWithQuantities } from './documentSeeds';
import { NOOP_AUTO_BACKUP, openTestDb, seedReferenceData } from './helpers';

/** A fixed clock: 2026-05-03 14:07:00 of the machine's own zone. */
const NOW = new Date(2026, 4, 3, 14, 7, 0);
const ISO_UTC = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?Z/;

function texts(sheet: ExcelJS.Worksheet): string[] {
  const out: string[] = [];
  sheet.eachRow((row) => row.eachCell((cell) => out.push(String(cell.value))));
  return out;
}

function rowOf(sheet: ExcelJS.Worksheet, firstCell: string): number {
  let found = 0;
  sheet.eachRow((row, n) => {
    if (!found && row.getCell(1).value === firstCell) found = n;
  });
  return found;
}

/** Text of every page of a PDF, as a parser reads it (pdf.js). Throws if the file does not open. */
async function pdfPages(bytes: Uint8Array): Promise<string[]> {
  const doc = await getDocument({ data: new Uint8Array(bytes), useSystemFonts: false }).promise;
  const pages: string[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const content = await (await doc.getPage(i)).getTextContent();
    pages.push(content.items.map((it) => ('str' in it ? it.str : '')).join(' '));
  }
  await doc.destroy();
  return pages;
}

describe('formatLocalStamp — «Generated» in local time with the offset, never UTC ISO', () => {
  const saved = process.env.TZ;
  afterEach(() => {
    process.env.TZ = saved;
  });

  it.each([
    ['Europe/Moscow', '2026-12-13 16:05 UTC+03:00'],
    ['UTC', '2026-12-13 13:05 UTC+00:00'],
    ['America/New_York', '2026-12-13 08:05 UTC−05:00'],
    ['Asia/Kolkata', '2026-12-13 18:35 UTC+05:30'],
  ])('%s → %s', (zone, expected) => {
    process.env.TZ = zone;
    expect(formatLocalStamp(new Date(Date.UTC(2026, 11, 13, 13, 5, 54)))).toBe(expected);
  });
});

describe('SOF sheet as a Standard Time Sheet for signature (Research/06 H-23…H-26)', () => {
  let db: NodeDb;
  let voyageId: string;

  beforeEach(async () => {
    db = await openTestDb();
    const seed = await seedReferenceData(db, { vesselName: 'NORD STAR', holdNos: [1], cargoName: 'WHEAT' });
    await db.execute(`UPDATE vessels SET owner = 'NORD SHIPPING LTD', flag = 'PANAMA' WHERE id = ?`, [seed.vesselId]);
    await db.execute(`INSERT INTO ports (id, name) VALUES ('p-load', 'KAVKAZ ROAD'), ('p-disch', 'ALEXANDRIA')`);
    voyageId = (
      await new VoyageService(db, NOOP_AUTO_BACKUP).create({
        vessel_id: seed.vesselId,
        voyage_no: 'NS-07',
        loading_port_id: 'p-load',
        discharging_port_id: 'p-disch',
      })
    ).id;
    await new SofTimeSheetService(db).upsert(voyageId, {
      shipping_company: 'BLACK SEA AGENCY',
      cargo_description: 'WHEAT IN BULK',
      cargo_documents_on_board: '2026-05-02 10:00',
      charter_party: 'GENCON 1994 dd 2026-04-01',
      bill_weight_tons: 2001.5,
      nor_accepted_note: 'as per C/P',
    });
    const sof = new SofService(db);
    await sof.create({ voyage_id: voyageId, event_date: '2026-05-01', time_from: '06:00', category: 'nor_tendered', description: 'Notice of Readiness tendered' });
    await sof.create({ voyage_id: voyageId, event_date: '2026-05-01', time_from: '22:00', time_to: '24:00', category: 'loading_commenced', description: 'Loading operations commenced', daily_qty: 1177, total_qty: 1177 });
    await sof.create({ voyage_id: voyageId, event_date: '2026-05-02', time_from: '00:00', time_to: '04:00', category: 'weather', description: 'Rain, hatches closed' });
  });

  afterEach(() => db.close());

  async function sofSheet(lang: 'en' | 'ru' = 'en'): Promise<ExcelJS.Worksheet> {
    const wb = await loadXlsx(await new DocumentEngine(db).generateLoadPlan(voyageId, { lang, now: NOW }));
    return wb.getWorksheet('SOF')!;
  }

  it('the header names the document, the vessel, the voyage and the port', async () => {
    const sheet = await sofSheet();
    expect(sheet.getCell('A1').value).toBe('STATEMENT OF FACTS / STANDARD TIME SHEET');
    expect(sheet.getCell('A2').value).toBe('m/v NORD STAR · Voyage No NS-07');
    const all = texts(sheet);
    expect(all).toContain('1. Shipping Co');
    expect(all).toContain('BLACK SEA AGENCY');
    expect(all).toContain('3. Port');
    expect(all).toContain('KAVKAZ ROAD');
    expect(all).toContain('4. Owners');
    expect(all).toContain('NORD SHIPPING LTD');
    expect(all).toContain('13. Charter Party');
    expect(all).toContain('GENCON 1994 dd 2026-04-01');
    // Field 15 comes from the journal; 18 carries the note of the header.
    expect(sheet.getCell(rowOf(sheet, '15. NOR tendered'), 4).value).toBe('2026-05-01 06:00');
    expect(sheet.getCell(rowOf(sheet, '18. NOR accepted'), 4).value).toBe('as per C/P');
    const weight = sheet.getCell(rowOf(sheet, '14. Bill of discharge weight'), 4);
    expect(weight.value).toBe(2001.5);
    expect(weight.numFmt).toBe('0.000');
  });

  it('categories are printed as words, not as keys like nor_tendered', async () => {
    const sheet = await sofSheet();
    const head = rowOf(sheet, 'Date');
    const categories = [1, 2, 3].map((i) => sheet.getRow(head + i).getCell(4).value);
    expect(categories).toEqual(['NOR tendered', 'Loading commenced', 'Weather']);
    expect(texts(sheet).filter((v) => /^(nor_tendered|loading_commenced)$/.test(v))).toEqual([]);
  });

  it('times stay the local wall-clock time as entered (24:00 kept, nothing converted); «Generated» is local with the offset', async () => {
    const sheet = await sofSheet();
    const head = rowOf(sheet, 'Date');
    const second = sheet.getRow(head + 2);
    expect([second.getCell(1).value, second.getCell(2).value, second.getCell(3).value]).toEqual(['2026-05-01', '22:00', '24:00']);
    expect(sheet.getCell('A3').value).toBe(`Generated: ${formatLocalStamp(NOW)}`);
    expect(texts(sheet).filter((v) => ISO_UTC.test(v))).toEqual([]);
    expect(texts(sheet)).toContain('All times are the local time of the port as entered in the log; no time zone conversion.');
  });

  it('a signature block for the Master and the Agent closes the sheet', async () => {
    const sheet = await sofSheet();
    const master = rowOf(sheet, 'Master');
    expect(master).toBeGreaterThan(rowOf(sheet, 'Remarks'));
    expect(sheet.getCell(master, 5).value).toBe('Agent');
    const lines = [1, 2, 3, 4].map((i) => [sheet.getCell(master + i, 1).value, sheet.getCell(master + i, 5).value]);
    expect(lines).toEqual([
      ['Name:', 'Name:'],
      ['Signature:', 'Signature:'],
      ['Date:', 'Date:'],
      ['Stamp:', 'Stamp:'],
    ]);
    expect(sheet.getCell(master + 2, 2).border?.bottom?.style).toBe('thin');
  });

  it('prints on A4, one page wide, the journal header repeated on every page, page numbers in the footer', async () => {
    const sheet = await sofSheet();
    const head = rowOf(sheet, 'Date');
    expect(sheet.pageSetup).toMatchObject({ paperSize: 9, orientation: 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0 });
    expect(sheet.pageSetup.printTitlesRow).toBe(`${head}:${head}`);
    expect(sheet.headerFooter.oddFooter).toBe(`&LGenerated: ${formatLocalStamp(NOW)}&RPage &P of &N`);
  });

  it('NFR-13: in Russian the same sheet reads «Капитан / Агент», «NOR вручён», Russian field names', async () => {
    const sheet = await sofSheet('ru');
    expect(String(sheet.getCell('A1').value)).toMatch(/^АКТ УЧЁТА СТОЯНОЧНОГО ВРЕМЕНИ/);
    expect(sheet.getCell('A2').value).toBe('т/х NORD STAR · рейс № NS-07');
    const all = texts(sheet);
    expect(all).toContain('15. NOR вручён');
    expect(all).toContain('Капитан');
    expect(all).toContain('Агент');
    const head = rowOf(sheet, 'Дата');
    expect(sheet.getRow(head + 3).getCell(4).value).toBe('Погода');
    expect(sheet.headerFooter.oddFooter).toBe(`&LСформирован: ${formatLocalStamp(NOW)}&RСтр. &P из &N`);
  });
});

describe('«Generated» of the Load Plan and the audit log is local time, not UTC ISO (H-25)', () => {
  let db: NodeDb;
  let voyageId: string;

  beforeEach(async () => {
    db = await openTestDb();
    ({ voyageId } = await seedAppendixCVoyage(db, {
      vesselName: 'NORD STAR', voyageNo: 'NS-01', sourceVessel: () => 'AGG', dischargeDate: '2026-05-03',
    }));
  });

  afterEach(() => db.close());

  it('Load Plan F4 and every footer carry the local stamp', async () => {
    const wb = await loadXlsx(await new DocumentEngine(db).generateLoadPlan(voyageId, { now: NOW }));
    expect(wb.worksheets[0]!.getCell('F4').value).toBe(`Generated: ${formatLocalStamp(NOW)}`);
    for (const sheet of wb.worksheets) {
      expect(texts(sheet).filter((v) => ISO_UTC.test(v))).toEqual([]);
      expect(sheet.headerFooter.oddFooter).toContain(formatLocalStamp(NOW));
      expect(sheet.pageSetup.paperSize).toBe(9);
    }
  });

  it('the audit log stamp is local too', async () => {
    const wb = await loadXlsx(await new DocumentEngine(db).generateAuditLog(voyageId, { now: NOW }));
    expect(wb.worksheets[0]!.getCell('A2').value).toBe(`Generated: ${formatLocalStamp(NOW)}`);
  });
});

describe('AT-10: protein of every lot reaches the documents, not only the first lot of the hold', () => {
  let db: NodeDb;
  let voyageId: string;

  beforeEach(async () => {
    db = await openTestDb();
    const seed = await seedReferenceData(db, { vesselName: 'NORD STAR', holdNos: [1], cargoName: 'WHEAT' });
    voyageId = (await new VoyageService(db, NOOP_AUTO_BACKUP).create({ vessel_id: seed.vesselId, voyage_no: 'P-2' })).id;
    const lots = new CargoLotService(db);
    for (const [source_vessel, protein_percent, bl_no] of [['DIANA MARIA', 11.5, 'BL-1'], ['VELES', 12.5, 'BL-2']] as const) {
      await lots.add({
        voyage_id: voyageId, hold_id: seed.holdIds[0]!, cargo_id: seed.cargoId, source_vessel,
        protein_percent, bl_no, sf: 1.25, planned_tons: 1000, loaded_tons: 1000,
      });
    }
  });

  afterEach(() => db.close());

  it('the hold label lists both grades in load order, the preview shows the same text', async () => {
    const wb = await loadXlsx(await new DocumentEngine(db).generateLoadPlan(voyageId));
    expect(wb.worksheets[0]!.getCell(7, 2).value).toBe('WHEAT 11.5% / 12.5%');
    expect([...(await loadCargoByHold(db, voyageId)).values()]).toEqual(['WHEAT 11.5% / 12.5%']);
  });

  it('the Load Plan sheet lists each lot with its protein, top layer first', async () => {
    const sheet = (await loadXlsx(await new DocumentEngine(db).generateLoadPlan(voyageId))).worksheets[0]!;
    const title = rowOf(sheet, 'Cargo lots');
    expect(sheet.getRow(title + 1).getCell(6).value).toBe('Protein');
    const lots = [2, 3].map((i) => {
      const r = sheet.getRow(title + i);
      return [r.getCell(1).value, r.getCell(2).value, r.getCell(3).value, r.getCell(4).value, r.getCell(6).value, r.getCell(7).value];
    });
    expect(lots).toEqual([
      ['№1', '2', 'VELES', 'BL-2', '12.5%', 1000],
      ['№1', '1', 'DIANA MARIA', 'BL-1', '11.5%', 1000],
    ]);
    expect(sheet.getRow(title + 2).getCell(7).numFmt).toBe('0.000');
  });

  it('the PDF Load Plan prints both grades too', async () => {
    const [page] = await pdfPages(await new DocumentEngine(db).generatePdf(voyageId, { documents: ['load_plan'] }));
    expect(page).toContain('WHEAT 11.5% / 12.5%');
    expect(page).toContain('VELES');
    expect(page).toContain('12.5%');
    expect(page).toContain('11.5%');
  });
});

describe('S-9: PDF of Load/Stowage Plan, SOF, OGV, Crane Correction (FR-09, AT-06, AT-13)', () => {
  let db: NodeDb;
  let voyageId: string;

  beforeEach(async () => {
    db = await openTestDb();
    ({ voyageId } = await seedAppendixCVoyage(db, {
      vesselName: 'NORD STAR', voyageNo: 'NS-01', sourceVessel: (h) => `BARGE ${h}`, dischargeDate: '2026-05-03',
    }));
    await seedSofWithQuantities(db, voyageId);
    await seedCraneShift(db, voyageId);
  });

  afterEach(() => db.close());

  it('S-9: the PDF opens in a parser; each document starts on its own page with its own page numbers', async () => {
    const bytes = await new DocumentEngine(db).generatePdf(voyageId, { now: NOW });
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe('%PDF-');
    const pages = await pdfPages(bytes);
    expect(pages.length).toBeGreaterThanOrEqual(4);
    const titles = ['LOAD / STOWAGE PLAN', 'STATEMENT OF FACTS / STANDARD TIME SHEET', 'OGV — DISCHARGES', 'CRANE CORRECTION'];
    const starts = titles.map((title) => pages.findIndex((p) => p.startsWith(title)));
    expect(starts.every((i) => i >= 0)).toBe(true);
    expect([...starts].sort((a, b) => a - b)).toEqual(starts);
    for (const i of starts) expect(pages[i]).toContain('Page 1 of');
    for (const p of pages) expect(p).toContain(`Generated: ${formatLocalStamp(NOW)}`);
  });

  it('S-9: the PDF carries the same totals as the workbook with three decimals; NORD STAR, never the demo vessel', async () => {
    const all = (await pdfPages(await new DocumentEngine(db).generatePdf(voyageId))).join('\n');
    for (const v of ['23683.955', '15881.924', '2001.000', '1177.000', '824.000', '858.333', '1906.195', '2764.528']) {
      expect(all).toContain(v);
    }
    expect(all).toContain('m/v NORD STAR · Voyage No NS-01');
    expect(all).not.toContain(KAVKAZ_IV_VESSEL_NAME);
    // No tonnage printed with fewer than three decimals.
    expect(all.match(/\b\d+\.\d{1,2}\b(?!%)/g)?.filter((n) => !/^\d+\.\d$/.test(n)) ?? []).toEqual([]);
  });

  it('S-9: the SOF of the PDF is signable — categories in words, Master and Agent blocks', async () => {
    const pages = await pdfPages(await new DocumentEngine(db).generatePdf(voyageId, { documents: ['sof'] }));
    const sof = pages.join('\n');
    expect(sof).toContain('Loading commenced');
    expect(sof).not.toContain('loading_commenced');
    expect(sof).toContain('24:00');
    for (const word of ['Remarks', 'Master', 'Agent', 'Name', 'Signature', 'Stamp']) expect(sof).toContain(word);
  });

  it('NFR-13: the Russian PDF is drawn with the embedded Cyrillic font', async () => {
    const all = (await pdfPages(await new DocumentEngine(db).generatePdf(voyageId, { lang: 'ru' }))).join('\n');
    for (const word of ['ГРУЗОВОЙ ПЛАН', 'Капитан', 'Агент', 'Подпись', 'Погрузка начата', 'ИТОГО', 'Стр. 1 из']) {
      expect(all).toContain(word);
    }
    expect(all).toContain('23683.955');
  });

  it('a long journal flows onto more pages and repeats the table header', async () => {
    const sof = new SofService(db);
    for (let d = 10; d < 28; d++) {
      for (const [from, to] of [['00:00', '06:00'], ['06:00', '12:00'], ['12:00', '18:00'], ['18:00', '24:00']]) {
        await sof.create({ voyage_id: voyageId, event_date: `2026-05-${d}`, time_from: from, time_to: to, category: 'waiting', description: 'Vessel waiting for barges' });
      }
    }
    const pages = await pdfPages(await new DocumentEngine(db).generatePdf(voyageId, { documents: ['sof'] }));
    expect(pages.length).toBeGreaterThan(1);
    expect(pages[1]).toContain('Description');
    expect(pages[pages.length - 1]).toContain(`Page ${pages.length} of ${pages.length}`);
  });
});

describe('S-6 step 3: the cargo origin report exports to XLSX and PDF (FR-18)', () => {
  let db: NodeDb;
  let voyageId: string;

  /** End of S-5: DIANA MARIA 1600 t (layer 1), VELES 1200 t on top, then discharges of 500 t and 900 t. */
  beforeEach(async () => {
    db = await openTestDb();
    const seed = await seedReferenceData(db, { vesselName: 'NORD STAR', holdNos: [1], cargoName: 'WHEAT' });
    voyageId = (await new VoyageService(db, NOOP_AUTO_BACKUP).create({ vessel_id: seed.vesselId, voyage_no: 'NS-S6' })).id;
    const lots = new CargoLotService(db);
    for (const [source_vessel, tons] of [['DIANA MARIA', 1600], ['VELES', 1200]] as const) {
      await lots.add({
        voyage_id: voyageId, hold_id: seed.holdIds[0]!, cargo_id: seed.cargoId, source_vessel,
        protein_percent: 12.5, sf: 1.25, planned_tons: tons, loaded_tons: tons,
      });
    }
    const ogv = new OgvService(db);
    await ogv.discharge({ voyage_id: voyageId, hold_id: seed.holdIds[0]!, tons: 500, event_date: '2026-05-01', time_from: '08:00', time_to: '10:00' });
    await ogv.discharge({ voyage_id: voyageId, hold_id: seed.holdIds[0]!, tons: 900, event_date: '2026-05-02' });
  });

  afterEach(() => db.close());

  it('S-6: the XLSX holds the screen values — DIANA MARIA 1400.000, VELES 0.000; total equals the hold remainder', async () => {
    const wb = await loadXlsx(await new DocumentEngine(db).generateCargoOriginXlsx(voyageId, { now: NOW }));
    expect(wb.worksheets.map((s) => s.name)).toEqual(['CARGO ORIGIN']);
    const sheet = wb.worksheets[0]!;
    expect(sheet.getCell('A1').value).toBe('CARGO ORIGIN REPORT');
    const head = rowOf(sheet, 'Source Vessel');
    const rows = [1, 2, 3].map((i) => [1, 2, 3, 4, 5].map((c) => sheet.getRow(head + i).getCell(c).value));
    expect(rows).toEqual([
      ['DIANA MARIA', '№1', 1600, 200, 1400],
      ['VELES', '', 1200, 1200, 0],
      ['TOTAL', null, 2800, 1400, 1400],
    ]);
    sheet.eachRow((row) =>
      row.eachCell((cell) => {
        if (typeof cell.value === 'number') expect(cell.numFmt).toBe('0.000');
      }),
    );
  });

  it('S-6: the XLSX lists the write-offs per operation — #1 VELES 500.000; #2 VELES 700.000, DIANA MARIA 200.000', async () => {
    const sheet = (await loadXlsx(await new DocumentEngine(db).generateCargoOriginXlsx(voyageId))).worksheets[0]!;
    const head = rowOf(sheet, 'Operation');
    const rows = [1, 2, 3].map((i) => [1, 2, 3, 4, 5, 6].map((c) => sheet.getRow(head + i).getCell(c).value));
    expect(rows).toEqual([
      ['#1', '2026-05-01', '08:00–10:00', '№1', 'VELES', 500],
      ['#2', '2026-05-02', '', '№1', 'VELES', 700],
      ['#2', '2026-05-02', '', '№1', 'DIANA MARIA', 200],
    ]);
    // Layers: the only non-zero one is DIANA MARIA 1400.
    const layers = rowOf(sheet, 'Hold');
    expect([1, 2].map((i) => [sheet.getRow(layers + i).getCell(3).value, sheet.getRow(layers + i).getCell(7).value])).toEqual([
      ['VELES', 0],
      ['DIANA MARIA', 1400],
    ]);
  });

  it('S-6: the PDF opens and carries the same values; in Russian too', async () => {
    const en = (await pdfPages(await new DocumentEngine(db).generateCargoOriginPdf(voyageId))).join('\n');
    expect(en).toContain('CARGO ORIGIN REPORT');
    for (const v of ['DIANA MARIA', 'VELES', '1400.000', '0.000', '500.000', '700.000', '200.000', 'WHEAT 12.5%']) {
      expect(en).toContain(v);
    }
    const ru = (await pdfPages(await new DocumentEngine(db).generateCargoOriginPdf(voyageId, { lang: 'ru' }))).join('\n');
    expect(ru).toContain('ОТЧЁТ О ПРОИСХОЖДЕНИИ ГРУЗА');
    expect(ru).toContain('Остаток на борту по судам-источникам');
    expect(ru).toContain('1400.000');
  });
});
