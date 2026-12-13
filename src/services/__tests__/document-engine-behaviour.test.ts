import { PDFDocument } from 'pdf-lib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DocumentEngine, PDF_DOCUMENTS } from '../DocumentEngine';
import { VoyageService } from '../VoyageService';
import type { NodeDb } from '../db-node';
import { loadXlsx } from './documentSeeds';
import { NOOP_AUTO_BACKUP, openTestDb } from './helpers';

const NOW = new Date(Date.UTC(2026, 4, 3, 14, 7, 0));

async function voyageOf(db: NodeDb, vesselName: string): Promise<string> {
  const vesselId = crypto.randomUUID();
  await db.execute(`INSERT INTO vessels (id, name) VALUES (?, ?)`, [vesselId, vesselName]);
  await db.execute(`INSERT INTO holds (id, vessel_id, hold_no, volume_m3) VALUES (?, ?, 1, 1000)`, [crypto.randomUUID(), vesselId]);
  return (await new VoyageService(db, NOOP_AUTO_BACKUP).create({ vessel_id: vesselId, voyage_no: 'V-1' })).id;
}

describe('DocumentEngine — titles and sheet names', () => {
  let db: NodeDb;
  beforeEach(async () => {
    db = await openTestDb();
  });
  afterEach(() => db.close());

  it('given the PDF documents, when listed, then they are Load Plan, SOF, OGV and crane correction in the workbook order', () => {
    expect(PDF_DOCUMENTS).toEqual(['load_plan', 'sof', 'ogv', 'crane']);
  });

  it('given a PDF of SOF alone, when exported, then its title is the SOF; any other choice is titled as the Load Plan', async () => {
    const id = await voyageOf(db, 'NORD STAR');
    const engine = new DocumentEngine(db);
    const title = async (documents: Parameters<DocumentEngine['generatePdf']>[1]) =>
      (await PDFDocument.load(await engine.generatePdf(id, { now: NOW, ...documents }))).getTitle();
    expect(await title({ documents: ['sof'] })).toBe('STATEMENT OF FACTS / STANDARD TIME SHEET — NORD STAR V-1');
    expect(await title({ documents: ['ogv'] })).toBe('LOAD / STOWAGE PLAN — NORD STAR V-1');
    expect(await title({ documents: ['sof', 'ogv'] })).toBe('LOAD / STOWAGE PLAN — NORD STAR V-1');
    expect(await title({})).toBe('LOAD / STOWAGE PLAN — NORD STAR V-1');
  });

  it('given a vessel name Excel refuses as a sheet name, when the workbook is exported, then the Load Plan sheet is named safely and in full up to 31 characters', async () => {
    const id = await voyageOf(db, 'NORD/STAR [II]: A*B?C\\D VERY LONG VESSEL NAME');
    const wb = await loadXlsx(await new DocumentEngine(db).generateLoadPlan(id, { now: NOW }));
    expect(wb.worksheets.map((s) => s.name)).toEqual(['NORD_STAR _II__ A_B_C_D VERY LO', 'SOF', 'OGV', 'CRANE CORR.']);
  });
});
