import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CargoLotService } from '../CargoLotService';
import { CraneShiftService } from '../CraneShiftService';
import { DocumentEngine, type PdfDocumentKind } from '../DocumentEngine';
import { HoldParametersService } from '../HoldParametersService';
import { OgvService } from '../OgvService';
import { SofService } from '../SofService';
import { SofTimeSheetService } from '../SofTimeSheetService';
import { VoyageService } from '../VoyageService';
import type { NodeDb } from '../db-node';
import { workbookShape, pdfShape } from './documentShape';
import { seedAppendixCVoyage, seedCraneShift, seedSofWithQuantities } from './documentSeeds';
import { NOOP_AUTO_BACKUP, openTestDb } from './helpers';

/**
 * The exported documents as a reviewable shape (acceptance-tests skill: «snapshot tests for exports
 * compare workbook → JSON shape, not raw bytes»). Every cell's value, number format, font, fill,
 * alignment and border, the merges, column widths, row heights and print setup of every sheet;
 * for the PDF the page sizes, the parsed text and the drawing operators of each page.
 *
 * A failing snapshot means the document changed: review the diff, then `npx vitest run -u` this file.
 * The clock is a fixed instant and the zone of the PC is pinned to UTC for this file, so the stamp
 * drawn in the PDF is the same on every machine; the rest of the tokens — documentShape.ts.
 */
const NOW = new Date(Date.UTC(2026, 4, 3, 14, 7, 0));
const LOADED_AT = '2026-04-30T08:00:00.000Z';

/** Appendix C (end of S-4) with ports, a time sheet header, SOF of every shape and two crane shifts. */
async function seedFullVoyage(db: NodeDb): Promise<string> {
  const { voyageId } = await seedAppendixCVoyage(db, {
    vesselName: 'NORD STAR',
    voyageNo: 'NS-07',
    sourceVessel: (h) => (h % 2 === 1 ? 'DIANA MARIA' : 'VELES'),
    dischargeDate: '2026-05-01',
    // The loading operation's event_date is a bare date the shape does not tokenise: without a pinned
    // loaded_at it is the day of the run, and the audit snapshot broke at midnight (14.12.2026).
    loadedAt: LOADED_AT,
  });
  await db.execute(`INSERT INTO ports (id, name) VALUES ('p-load', 'KAVKAZ ROAD'), ('p-disch', 'ALEXANDRIA')`);
  await db.execute(`UPDATE voyages SET loading_port_id = 'p-load', discharging_port_id = 'p-disch' WHERE id = ?`, [voyageId]);
  await db.execute(`UPDATE vessels SET owner = 'NORD SHIPPING LTD' WHERE name = 'NORD STAR'`);
  await new SofTimeSheetService(db).upsert(voyageId, {
    shipping_company: 'BLACK SEA AGENCY',
    cargo_description: null,
    cargo_documents_on_board: '2026-05-02 10:00',
    charter_party: 'GENCON 1994 dd 2026-04-01',
    bill_weight_tons: 2001.5,
    nor_accepted_note: 'as per C/P',
  });
  await db.execute(`UPDATE sof_event_types SET name = 'Rain stop' WHERE key = 'weather'`);
  const sof = new SofService(db);
  await sof.create({ voyage_id: voyageId, event_date: '2026-04-30', time_from: '18:00', category: 'arrival' });
  await sof.create({ voyage_id: voyageId, event_date: '2026-05-01', time_from: '06:00', category: 'nor_tendered', description: 'Notice of Readiness tendered' });
  await sof.create({ voyage_id: voyageId, event_date: '2026-05-01', time_from: '08:00', category: 'nor_accepted' });
  await seedSofWithQuantities(db, voyageId);
  await sof.create({ voyage_id: voyageId, event_date: '2026-05-02', time_from: '04:00', time_to: '06:00', category: 'weather', description: 'Hatches closed' });
  await sof.create({ voyage_id: voyageId, event_date: '2026-05-02', category: 'own_note_type', description: 'Draft survey' });

  await seedCraneShift(db, voyageId);
  const cranes = new Map(
    (await db.select<{ id: string; name: string }>(`SELECT id, name FROM cranes`)).map((c) => [c.name, c.id]),
  );
  const c1 = cranes.get('CRANE # 1')!;
  const c2 = cranes.get('CRANE # 2')!;
  const crane = new CraneShiftService(db);
  await crane.addMeasurement({ crane_id: c1, mode: 'from_own', vessel_name: 'LYDIA V', measured_on: '2025-09-01', coefficient: 0.9 });
  await crane.addMeasurement({ crane_id: c2, mode: 'from_own', vessel_name: 'VELES', measured_on: '2025-11-10', coefficient: 0.95 });
  await crane.addMeasurement({ crane_id: c2, mode: 'from_own', vessel_name: 'VELES', measured_on: '2025-11-11', coefficient: 0.97 });
  const outlier = await crane.addMeasurement({ crane_id: c2, mode: 'from_own', vessel_name: null, measured_on: '2025-11-12', coefficient: 1.4 });
  await crane.setMeasurementExcluded(outlier.id, true);
  await crane.setWorkingCoefficient({ crane_id: c1, mode: 'direct', coefficient: 1.1, valid_from: '2026-01-10', note: 'after survey' });
  // A working value with no measurement behind it: no average to print.
  await crane.setWorkingCoefficient({ crane_id: c2, mode: 'direct', coefficient: 1.05, valid_from: '2026-02-01' });

  const [hold1] = await db.select<{ id: string }>(
    `SELECT h.id FROM holds h JOIN voyages v ON v.vessel_id = h.vessel_id WHERE v.id = ? AND h.hold_no = 1`,
    [voyageId],
  );
  await new OgvService(db).discharge({
    voyage_id: voyageId,
    hold_id: hold1!.id,
    tons: 100.25,
    event_date: '2026-05-04',
    time_from: '06:00',
    time_to: '08:30',
    crane_id: c1,
    crane_mode: 'direct',
  });
  // Lots after the discharges: a top layer on hold 1 with a B/L, a graded wheat lot on hold 2 —
  // DIANA MARIA now lies in holds 1, 3, 5 and 2, listed by hold number in the origin report.
  const lots = new CargoLotService(db);
  const cargo = new Map((await db.select<{ id: string; name: string }>(`SELECT id, name FROM cargoes`)).map((c) => [c.name, c.id]));
  const [hold2] = await db.select<{ id: string }>(
    `SELECT h.id FROM holds h JOIN voyages v ON v.vessel_id = h.vessel_id WHERE v.id = ? AND h.hold_no = 2`,
    [voyageId],
  );
  await lots.add({ voyage_id: voyageId, source_vessel: 'VELES', cargo_id: cargo.get('SFM')!, hold_id: hold1!.id, sf: 1.44, planned_tons: 50, loaded_tons: 50, bl_no: 'BL-77', loaded_at: LOADED_AT });
  await lots.add({ voyage_id: voyageId, source_vessel: 'DIANA MARIA', cargo_id: cargo.get('WHEAT')!, hold_id: hold2!.id, sf: 1.226, protein_percent: 12.5, planned_tons: 30, loaded_tons: 30, loaded_at: LOADED_AT });
  await crane.recordShift({
    voyage_id: voyageId,
    shift_date: '2026-05-05',
    entries: [{ crane_id: c2, mode: 'from_own', scale_tons: 50, note: 'top-up' }],
  });
  return voyageId;
}

/** A voyage with no flag, no ports, no lots, no SOF, no crane work (every «nothing» branch); hold 1 has its cargo set. */
async function seedEmptyVoyage(db: NodeDb): Promise<string> {
  const vesselId = crypto.randomUUID();
  await db.execute(`INSERT INTO vessels (id, name) VALUES (?, 'EMPTY STAR')`, [vesselId]);
  const holdWithCargo = crypto.randomUUID();
  await db.execute(`INSERT INTO holds (id, vessel_id, hold_no, volume_m3) VALUES (?, ?, 1, 1000), (?, ?, 2, 800)`, [
    holdWithCargo, vesselId, crypto.randomUUID(), vesselId,
  ]);
  const cargoId = crypto.randomUUID();
  await db.execute(`INSERT INTO cargoes (id, name) VALUES (?, 'CORN')`, [cargoId]);
  const id = (await new VoyageService(db, NOOP_AUTO_BACKUP).create({ vessel_id: vesselId, voyage_no: 'E-1' })).id;
  // Cargo and SF set for hold 1 before anything is loaded: the Load Plan labels it from that row.
  await new HoldParametersService(db).set({ voyage_id: id, hold_id: holdWithCargo, cargo_id: cargoId, sf: 1.3 });
  return id;
}

describe('exported documents, whole shape', () => {
  let db: NodeDb;
  let engine: DocumentEngine;
  // The PDF draws the «Generated» stamp as glyphs, which the token in the text cannot hide:
  // the PC's zone is pinned for this file so the drawing is the same on every machine and in CI.
  const savedTz = process.env.TZ;
  beforeAll(() => {
    process.env.TZ = 'UTC';
  });
  afterAll(() => {
    process.env.TZ = savedTz;
  });

  beforeEach(async () => {
    db = await openTestDb();
    engine = new DocumentEngine(db);
  });
  afterEach(() => db.close());

  it('given the full voyage, when the workbook is exported in English, then every sheet matches the reviewed shape', async () => {
    const id = await seedFullVoyage(db);
    const shape = await workbookShape(await engine.generateLoadPlan(id, { lang: 'en', now: NOW }));
    await expect(shape).toMatchFileSnapshot('__snapshots__/documents/workbook-full-en.txt');
  });

  it('given the full voyage, when the workbook is exported in Russian, then every sheet matches the reviewed shape', async () => {
    const id = await seedFullVoyage(db);
    const shape = await workbookShape(await engine.generateLoadPlan(id, { lang: 'ru', now: NOW }));
    await expect(shape).toMatchFileSnapshot('__snapshots__/documents/workbook-full-ru.txt');
  });

  it('given an empty voyage, when the workbook is exported, then every sheet matches the reviewed shape', async () => {
    const id = await seedEmptyVoyage(db);
    const shape = await workbookShape(await engine.generateLoadPlan(id, { now: NOW }));
    await expect(shape).toMatchFileSnapshot('__snapshots__/documents/workbook-empty-en.txt');
  });

  it('given the full voyage, when the cargo origin report is exported as XLSX, then it matches the reviewed shape', async () => {
    const id = await seedFullVoyage(db);
    const shape = await workbookShape(await engine.generateCargoOriginXlsx(id, { lang: 'en', now: NOW }));
    await expect(shape).toMatchFileSnapshot('__snapshots__/documents/origin-full-en.txt');
  });

  it('given an empty voyage, when the cargo origin report is exported as XLSX in Russian, then it matches the reviewed shape', async () => {
    const id = await seedEmptyVoyage(db);
    const shape = await workbookShape(await engine.generateCargoOriginXlsx(id, { lang: 'ru', now: NOW }));
    await expect(shape).toMatchFileSnapshot('__snapshots__/documents/origin-empty-ru.txt');
  });

  it('given the full voyage, when its audit trail is exported, then the sheet matches the reviewed shape', async () => {
    const id = await seedFullVoyage(db);
    const shape = await workbookShape(await engine.generateAuditLog(id, { lang: 'en', now: NOW }));
    await expect(shape).toMatchFileSnapshot('__snapshots__/documents/audit-full-en.txt');
  });

  it('given the full voyage, when its audit trail is exported in Russian, then the sheet matches the reviewed shape', async () => {
    const id = await seedFullVoyage(db);
    const shape = await workbookShape(await engine.generateAuditLog(id, { lang: 'ru', now: NOW }));
    await expect(shape).toMatchFileSnapshot('__snapshots__/documents/audit-full-ru.txt');
  });

  it('given the full voyage, when the four documents are exported as one PDF, then pages, text and drawing match', async () => {
    const id = await seedFullVoyage(db);
    const shape = await pdfShape(await engine.generatePdf(id, { lang: 'en', now: NOW }));
    await expect(shape).toMatchFileSnapshot('__snapshots__/documents/pdf-full-en.txt');
  });

  it('given the full voyage, when SOF alone and then OGV with crane are exported as PDF in Russian, then they match', async () => {
    const id = await seedFullVoyage(db);
    const sof = await pdfShape(await engine.generatePdf(id, { lang: 'ru', now: NOW, documents: ['sof'] }));
    await expect(sof).toMatchFileSnapshot('__snapshots__/documents/pdf-sof-ru.txt');
    const kinds: PdfDocumentKind[] = ['crane', 'ogv'];
    const two = await pdfShape(await engine.generatePdf(id, { lang: 'ru', now: NOW, documents: kinds }));
    await expect(two).toMatchFileSnapshot('__snapshots__/documents/pdf-ogv-crane-ru.txt');
  });

  it('given an empty voyage, when the four documents are exported as PDF, then they match', async () => {
    const id = await seedEmptyVoyage(db);
    const shape = await pdfShape(await engine.generatePdf(id, { now: NOW }));
    await expect(shape).toMatchFileSnapshot('__snapshots__/documents/pdf-empty-en.txt');
  });

  it('given the full and the empty voyage, when the cargo origin report is exported as PDF, then both match', async () => {
    const full = await seedFullVoyage(db);
    await expect(await pdfShape(await engine.generateCargoOriginPdf(full, { now: NOW }))).toMatchFileSnapshot(
      '__snapshots__/documents/origin-pdf-full-en.txt',
    );
    const empty = await seedEmptyVoyage(db);
    await expect(await pdfShape(await engine.generateCargoOriginPdf(empty, { lang: 'ru', now: NOW }))).toMatchFileSnapshot(
      '__snapshots__/documents/origin-pdf-empty-ru.txt',
    );
  });
});
