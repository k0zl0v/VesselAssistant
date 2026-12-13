/**
 * Read models of the exported documents. XLSX and PDF are both rendered from these, so the two
 * formats carry the same values. No ExcelJS / pdf-lib here: the Documents preview imports this module
 * on the cold path.
 */
import { deriveTimeSheetMilestones, type SofMoment, type TimeSheetMilestone } from '../../calc/laytime';
import {
  averageOfIncluded,
  CRANE_MODES,
  CraneShiftService,
  summarizeShift,
  type CraneMode,
  type CraneShiftRecord,
  type ShiftTotals,
} from '../CraneShiftService';
import type { Db } from '../db';
import { SofService, type SofEvent } from '../SofService';
import { SofTimeSheetService, type SofTimeSheet } from '../SofTimeSheetService';
import type { Voyage } from '../types';

export interface DocHeader {
  voyage: Voyage;
  vessel: { name: string; flag: string | null; owner: string | null; imo: string | null };
  ports: { loading: string | null; discharging: string | null };
}

export async function loadDocHeader(db: Db, voyage_id: string): Promise<DocHeader> {
  const [voyage] = await db.select<Voyage>(`SELECT * FROM voyages WHERE id = ?`, [voyage_id]);
  if (!voyage) throw new Error(`Voyage ${voyage_id} not found`);
  const [vessel] = await db.select<DocHeader['vessel']>(`SELECT name, flag, owner, imo FROM vessels WHERE id = ?`, [
    voyage.vessel_id,
  ]);
  if (!vessel) throw new Error(`Vessel ${voyage.vessel_id} missing`);
  // One lookup per role: `IN (?, ?)` returns rows in key order, not in parameter order.
  const portName = async (id: string | null): Promise<string | null> => {
    if (!id) return null;
    const [row] = await db.select<{ name: string }>(`SELECT name FROM ports WHERE id = ?`, [id]);
    return row?.name ?? null;
  };
  return {
    voyage,
    vessel,
    ports: { loading: await portName(voyage.loading_port_id), discharging: await portName(voyage.discharging_port_id) },
  };
}

// ── Lots and the «Cargo / Protein» label ──────────────────────────────

/** One cargo lot of the voyage with what is left of it now (AT-10: protein is per lot). */
export interface LotLine {
  hold_id: string;
  hold_no: number;
  load_sequence: number;
  source_vessel: string;
  bl_no: string | null;
  cargo_name: string;
  protein_percent: number | null;
  loaded_tons: number;
  remaining_tons: number;
}

/** Lots of a voyage by hold, top of stack (highest load_sequence) first — the LIFO order. */
export async function loadLotLines(db: Db, voyage_id: string): Promise<LotLine[]> {
  return db.select<LotLine>(
    `SELECT lot.hold_id AS hold_id, h.hold_no AS hold_no, lot.load_sequence AS load_sequence,
            lot.source_vessel AS source_vessel, lot.bl_no AS bl_no, c.name AS cargo_name,
            lot.protein_percent AS protein_percent, lot.loaded_tons AS loaded_tons,
            COALESCE((SELECT SUM(cl.remaining_tons) FROM cargo_layers cl WHERE cl.cargo_lot_id = lot.id), 0)
              AS remaining_tons
       FROM cargo_lots lot
       JOIN holds h ON h.id = lot.hold_id
       JOIN cargoes c ON c.id = lot.cargo_id
      WHERE lot.voyage_id = ?
      ORDER BY h.hold_no, lot.load_sequence DESC`,
    [voyage_id],
  );
}

export const proteinText = (p: number | null): string => (p === null ? '' : `${p.toFixed(1)}%`);

/**
 * «WHEAT 11.5% / 12.5%»: every protein grade loaded into the hold, in load order, per cargo
 * (cargoes joined with « + »). The first lot alone used to decide the label (AT-10).
 */
export function cargoLabel(lots: readonly Pick<LotLine, 'cargo_name' | 'protein_percent' | 'load_sequence'>[]): string {
  const byCargo = new Map<string, number[]>();
  for (const l of [...lots].sort((a, b) => a.load_sequence - b.load_sequence)) {
    const grades = byCargo.get(l.cargo_name) ?? [];
    if (l.protein_percent !== null && !grades.includes(l.protein_percent)) grades.push(l.protein_percent);
    byCargo.set(l.cargo_name, grades);
  }
  return [...byCargo.entries()]
    .map(([name, grades]) => (grades.length === 0 ? name : `${name} ${grades.map(proteinText).join(' / ')}`))
    .join(' + ');
}

/**
 * Per-hold label as the Load Plan writes it. A hold with lots is labelled from its lots; a hold with
 * only `hold_cargo_parameters` (cargo set for the voyage, nothing loaded yet) from that row.
 */
export async function loadCargoLabels(db: Db, voyage_id: string, lots?: readonly LotLine[]): Promise<Map<string, string>> {
  const lines = lots ?? (await loadLotLines(db, voyage_id));
  const out = new Map<string, string>();
  const params = await db.select<{ hold_id: string; cargo_name: string; protein_percent: number | null }>(
    `SELECT hp.hold_id AS hold_id, c.name AS cargo_name, hp.protein_percent
       FROM hold_cargo_parameters hp
       JOIN cargoes c ON c.id = hp.cargo_id
      WHERE hp.voyage_id = ?`,
    [voyage_id],
  );
  for (const p of params) out.set(p.hold_id, cargoLabel([{ ...p, load_sequence: 0 }]));
  const byHold = new Map<string, LotLine[]>();
  for (const l of lines) byHold.set(l.hold_id, [...(byHold.get(l.hold_id) ?? []), l]);
  for (const [hold_id, holdLots] of byHold) out.set(hold_id, cargoLabel(holdLots));
  return out;
}

// ── SOF ───────────────────────────────────────────────────────────────

export interface SofDoc {
  events: SofEvent[];
  sheet: SofTimeSheet | null;
  milestones: Record<TimeSheetMilestone, SofMoment | null>;
  /** Cargo names of the loaded lots — field 8 while the header has no cargo description (as on screen). */
  loadedCargo: string[];
  /** The operator's names of typical events by key (FR-02); a built-in type without one is translated. */
  typeNames: ReadonlyMap<string, string>;
}

export async function loadSofDoc(db: Db, voyage_id: string): Promise<SofDoc> {
  const events = await new SofService(db).list(voyage_id);
  const sheet = await new SofTimeSheetService(db).get(voyage_id);
  const cargo = await db.select<{ name: string }>(
    `SELECT DISTINCT c.name AS name FROM cargo_lots l JOIN cargoes c ON c.id = l.cargo_id WHERE l.voyage_id = ? ORDER BY c.name`,
    [voyage_id],
  );
  const named = await db.select<{ key: string; name: string }>(`SELECT key, name FROM sof_event_types WHERE name IS NOT NULL`);
  return {
    events,
    sheet,
    milestones: deriveTimeSheetMilestones(events),
    loadedCargo: cargo.map((c) => c.name),
    typeNames: new Map(named.map((n) => [n.key, n.name])),
  };
}

/** Field order of the printed Standard Time Sheet header (the form has no field 17). */
export const SHEET_FACT_FIELDS = [1, 2, 3, 4, 8, 13, 14] as const;
export const SHEET_TIME_FIELDS: readonly { no: number; milestone: TimeSheetMilestone | null }[] = [
  { no: 16, milestone: 'arrived' },
  { no: 15, milestone: 'nor_tendered' },
  { no: 18, milestone: 'nor_accepted' },
  { no: 5, milestone: 'berthed' },
  { no: 6, milestone: 'loading_commenced' },
  { no: 7, milestone: 'loading_completed' },
  { no: 9, milestone: 'discharging_commenced' },
  { no: 10, milestone: 'discharging_completed' },
  { no: 11, milestone: null },
  { no: 12, milestone: 'sailed' },
];

export const momentText = (m: SofMoment | null): string | null => (m ? `${m.date} ${m.time ?? ''}`.trim() : null);

// ── OGV ───────────────────────────────────────────────────────────────

export interface OgvRow {
  event_date: string;
  time_from: string | null;
  time_to: string | null;
  source_vessel: string;
  hold_no: number;
  discharged_tons: number;
}

export async function loadOgvRows(db: Db, voyage_id: string): Promise<OgvRow[]> {
  return db.select<OgvRow>(
    `SELECT o.event_date    AS event_date,
            o.time_from     AS time_from,
            o.time_to       AS time_to,
            da.source_vessel AS source_vessel,
            h.hold_no       AS hold_no,
            da.discharged_tons AS discharged_tons
       FROM discharge_allocations da
       JOIN operations o ON o.id = da.operation_id
       JOIN holds      h ON h.id = da.hold_id
      WHERE o.voyage_id = ?
      ORDER BY o.event_date,
               da.source_vessel,
               CASE WHEN o.time_from IS NULL THEN 1 ELSE 0 END,
               o.time_from,
               h.hold_no`,
    [voyage_id],
  );
}

// ── Crane correction ──────────────────────────────────────────────────

export interface CraneLine {
  record: CraneShiftRecord;
  crane_name: string;
  /** `2026-05-01 · 06:00 · Hold 3` parts of the linked discharge, empty without one. */
  operation: { event_date: string; time_from: string | null; hold_no: number | null } | null;
}

export interface CraneShift {
  date: string;
  lines: CraneLine[];
  totals: ShiftTotals;
}

export interface WorkingLine {
  crane_name: string;
  mode: CraneMode;
  coefficient: number;
  valid_from: string;
  average: number | null;
  included: number;
  measured: number;
}

export interface CraneDoc {
  shifts: CraneShift[];
  working: WorkingLine[];
}

export async function loadCraneDoc(db: Db, voyage_id: string): Promise<CraneDoc> {
  const service = new CraneShiftService(db);
  const records = await service.listShiftRecords(voyage_id);
  const cranes = new Map(
    (await db.select<{ id: string; name: string }>(`SELECT id, name FROM cranes`)).map((c) => [c.id, c.name]),
  );
  const operations = new Map((await service.listDischargeOperations(voyage_id)).map((o) => [o.id, o]));

  const shifts: CraneShift[] = [];
  for (const r of records) {
    let shift = shifts[shifts.length - 1];
    if (!shift || shift.date !== r.shift_date) {
      shift = { date: r.shift_date, lines: [], totals: { scale_tons: 0, corrected_tons: 0, delta_tons: 0, count: 0 } };
      shifts.push(shift);
    }
    const op = r.operation_id ? operations.get(r.operation_id) : undefined;
    shift.lines.push({
      record: r,
      crane_name: cranes.get(r.crane_id) ?? '',
      operation: op ? { event_date: op.event_date, time_from: op.time_from, hold_no: op.hold_no } : null,
    });
  }
  for (const s of shifts) {
    const { scale_tons, corrected_tons, delta_tons, count } = summarizeShift(s.lines.map((l) => l.record));
    s.totals = { scale_tons, corrected_tons, delta_tons, count };
  }

  // One row per (crane, mode) value ever accepted, newest first.
  const measurements = await service.listMeasurements();
  const working = (await service.listWorkingCoefficients())
    .sort(
      (a, b) =>
        (cranes.get(a.crane_id) ?? '').localeCompare(cranes.get(b.crane_id) ?? '') ||
        CRANE_MODES.indexOf(a.mode) - CRANE_MODES.indexOf(b.mode) ||
        b.valid_from.localeCompare(a.valid_from),
    )
    .map((w): WorkingLine => {
      const own = measurements.filter((m) => m.crane_id === w.crane_id && m.mode === w.mode);
      return {
        crane_name: cranes.get(w.crane_id) ?? '',
        mode: w.mode,
        coefficient: w.coefficient,
        valid_from: w.valid_from,
        average: averageOfIncluded(own),
        included: own.filter((m) => !m.excluded).length,
        measured: own.length,
      };
    });
  return { shifts, working };
}

// ── Cargo origin (FR-18, S-6) ─────────────────────────────────────────

export interface OriginSource {
  source_vessel: string;
  /** Holds where the source still has cargo. */
  hold_nos: number[];
  loaded_tons: number;
  discharged_tons: number;
  remaining_tons: number;
}

export interface OriginWriteOff {
  /** 1-based chronological number among the voyage's discharges. */
  seq: number;
  event_date: string;
  time_from: string | null;
  time_to: string | null;
  hold_no: number;
  source_vessel: string;
  tons: number;
}

export interface CargoOriginDoc {
  sources: OriginSource[];
  lots: LotLine[];
  writeOffs: OriginWriteOff[];
  on_board: number;
}

/** Remains by source vessel (every source, a written-off one at zero), the layers, and the write-offs. */
export async function loadCargoOrigin(db: Db, voyage_id: string, lots?: readonly LotLine[]): Promise<CargoOriginDoc> {
  const lines = [...(lots ?? (await loadLotLines(db, voyage_id)))];
  const bySource = new Map<string, OriginSource>();
  for (const l of lines) {
    const s = bySource.get(l.source_vessel) ?? {
      source_vessel: l.source_vessel,
      hold_nos: [],
      loaded_tons: 0,
      discharged_tons: 0,
      remaining_tons: 0,
    };
    s.loaded_tons += l.loaded_tons;
    s.remaining_tons += l.remaining_tons;
    if (l.remaining_tons > 0 && !s.hold_nos.includes(l.hold_no)) s.hold_nos.push(l.hold_no);
    bySource.set(l.source_vessel, s);
  }
  const ops = await db.select<Omit<OriginWriteOff, 'seq'> & { operation_id: string }>(
    `SELECT op.id AS operation_id, op.event_date AS event_date, op.time_from AS time_from, op.time_to AS time_to,
            h.hold_no AS hold_no, da.source_vessel AS source_vessel, da.discharged_tons AS tons
       FROM discharge_allocations da
       JOIN operations op ON op.id = da.operation_id
       JOIN holds h ON h.id = da.hold_id
       JOIN cargo_layers cl ON cl.id = da.cargo_layer_id
      WHERE op.voyage_id = ? AND op.type = 'discharge'
      ORDER BY op.event_date, op.created_at, op.rowid, cl.load_sequence DESC`,
    [voyage_id],
  );
  const seqOf = new Map<string, number>();
  const writeOffs = ops.map(({ operation_id, ...w }) => {
    if (!seqOf.has(operation_id)) seqOf.set(operation_id, seqOf.size + 1);
    const s = bySource.get(w.source_vessel);
    if (s) s.discharged_tons += w.tons;
    return { seq: seqOf.get(operation_id)!, ...w };
  });
  for (const s of bySource.values()) s.hold_nos.sort((a, b) => a - b);
  const sources = [...bySource.values()].sort((a, b) => a.source_vessel.localeCompare(b.source_vessel));
  return { sources, lots: lines, writeOffs, on_board: sources.reduce((sum, s) => sum + s.remaining_tons, 0) };
}
