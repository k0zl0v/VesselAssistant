import ExcelJS from 'exceljs';
import { CargoLotService } from '../CargoLotService';
import { CraneShiftService } from '../CraneShiftService';
import { OgvService } from '../OgvService';
import { SofService } from '../SofService';
import { VoyageService } from '../VoyageService';
import { KAVKAZ_IV_HOLDS } from '../../fixtures/kavkaz-iv';
import { NOOP_AUTO_BACKUP } from './helpers';
import type { NodeDb } from '../db-node';

/** Seeds shared by the DocumentEngine tests (XLSX workbook, PDF, cargo origin). */
export async function loadXlsx(bytes: Uint8Array): Promise<ExcelJS.Workbook> {
  const wb = new ExcelJS.Workbook();
  // ExcelJS expects ArrayBuffer (or buffer-like).
  await wb.xlsx.load(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
  return wb;
}

/**
 * Appendix C on a vessel of the given name: holds 1–5, one lot per hold, then the two
 * discharges (1177 t from hold 3, 824 t from hold 5) — the state at the end of S-4.
 */
export async function seedAppendixCVoyage(
  db: NodeDb,
  opts: {
    vesselName: string;
    voyageNo: string;
    sourceVessel: (holdNo: number) => string;
    dischargeDate: string;
    /** Pins `loaded_at` and with it the loading operation's `event_date`; default: the clock. */
    loadedAt?: string;
  },
): Promise<{ vesselId: string; voyageId: string }> {
  const vesselId = crypto.randomUUID();
  await db.execute(`INSERT INTO vessels (id, name, flag) VALUES (?, ?, ?)`, [vesselId, opts.vesselName, 'PANAMA']);

  const cargoIds: Record<string, string> = {};
  for (const c of ['SFM', 'WHEAT']) {
    const id = crypto.randomUUID();
    cargoIds[c] = id;
    await db.execute(`INSERT INTO cargoes (id, name) VALUES (?, ?)`, [id, c]);
  }

  const holdIds: Record<number, string> = {};
  for (const h of KAVKAZ_IV_HOLDS) {
    const id = crypto.randomUUID();
    holdIds[h.hold_no] = id;
    await db.execute(`INSERT INTO holds (id, vessel_id, hold_no, volume_m3) VALUES (?, ?, ?, ?)`, [
      id, vesselId, h.hold_no, h.volume_m3,
    ]);
  }

  const voyage = await new VoyageService(db, NOOP_AUTO_BACKUP).create({ vessel_id: vesselId, voyage_no: opts.voyageNo });
  const lots = new CargoLotService(db);
  const ogv = new OgvService(db);
  for (const h of KAVKAZ_IV_HOLDS) {
    await lots.add({
      voyage_id: voyage.id,
      source_vessel: opts.sourceVessel(h.hold_no),
      cargo_id: cargoIds[h.cargo]!,
      hold_id: holdIds[h.hold_no]!,
      sf: h.sf,
      planned_tons: h.loaded_tons,
      loaded_tons: h.loaded_tons,
      ...(opts.loadedAt ? { loaded_at: opts.loadedAt } : {}),
    });
    if (h.discharged_tons > 0) {
      await ogv.discharge({
        voyage_id: voyage.id,
        hold_id: holdIds[h.hold_no]!,
        tons: h.discharged_tons,
        event_date: opts.dischargeDate,
      });
    }
  }
  return { vesselId, voyageId: voyage.id };
}

/** Two SOF events with quantities, so the SOF sheet carries numeric cells. */
export async function seedSofWithQuantities(db: NodeDb, voyageId: string): Promise<void> {
  const sof = new SofService(db);
  await sof.create({
    voyage_id: voyageId, event_date: '2026-05-01', time_from: '22:00', time_to: '24:00',
    category: 'loading_commenced', description: 'Loading operations commenced', daily_qty: 1177, total_qty: 1177,
  });
  await sof.create({
    voyage_id: voyageId, event_date: '2026-05-02', time_from: '00:00', time_to: '04:00',
    category: 'loading_commenced', description: 'Loading operations commenced', daily_qty: 824, total_qty: 2001,
  });
}

/** Two cranes with a working coefficient, a measurement and one shift line each. */
export async function seedCraneShift(db: NodeDb, voyageId: string): Promise<void> {
  const c1 = crypto.randomUUID();
  const c2 = crypto.randomUUID();
  await db.execute(`INSERT INTO cranes (id, name) VALUES (?, 'CRANE # 1'), (?, 'CRANE # 2')`, [c1, c2]);
  const cranes = new CraneShiftService(db);
  await cranes.setWorkingCoefficient({ crane_id: c1, mode: 'direct', coefficient: 1.13, valid_from: '2025-10-19' });
  await cranes.setWorkingCoefficient({ crane_id: c2, mode: 'from_own', coefficient: 0.96, valid_from: '2025-11-17' });
  await cranes.addMeasurement({ crane_id: c1, mode: 'direct', vessel_name: 'LYDIA V', measured_on: '2025-08-28', coefficient: 1.13 });
  await cranes.recordShift({
    voyage_id: voyageId,
    shift_date: '2026-05-03',
    entries: [
      { crane_id: c2, mode: 'from_own', scale_tons: 824 },
      { crane_id: c1, mode: 'direct', scale_tons: 2154 },
    ],
  });
}

