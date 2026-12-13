import ExcelJS from 'exceljs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AuditLogService, type AuditEntry } from '../AuditLogService';
import { CargoLotService } from '../CargoLotService';
import { CraneShiftService } from '../CraneShiftService';
import { DocumentEngine } from '../DocumentEngine';
import { AppError } from '../errors';
import { OgvService } from '../OgvService';
import { ReferenceService } from '../ReferenceService';
import { SofService } from '../SofService';
import { VoyageService } from '../VoyageService';
import { seedKavkazDemo } from '../../seedDemo';
import { NOOP_AUTO_BACKUP, openTestDb, seedReferenceData, signInVerified, TEST_SESSION } from './helpers';
import type { NodeDb } from '../db-node';

async function loadXlsx(bytes: Uint8Array): Promise<ExcelJS.Workbook> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
  return wb;
}

/** Every entity id that belongs to a voyage, read from the live tables. */
async function voyageEntityIds(db: NodeDb, voyageId: string): Promise<Set<string>> {
  const rows = await db.select<{ id: string }>(
    `SELECT id FROM voyages WHERE id = ?
     UNION SELECT id FROM cargo_lots WHERE voyage_id = ?
     UNION SELECT id FROM cargo_layers WHERE voyage_id = ?
     UNION SELECT id FROM hold_cargo_parameters WHERE voyage_id = ?
     UNION SELECT id FROM operations WHERE voyage_id = ?
     UNION SELECT id FROM sof_events WHERE voyage_id = ?
     UNION SELECT da.id FROM discharge_allocations da
             JOIN operations o ON o.id = da.operation_id WHERE o.voyage_id = ?
     UNION SELECT vessel_id FROM voyages WHERE id = ?
     UNION SELECT h.id FROM holds h JOIN voyages v ON v.vessel_id = h.vessel_id WHERE v.id = ?
     UNION SELECT cargo_id FROM cargo_lots WHERE voyage_id = ?`,
    Array(10).fill(voyageId),
  );
  return new Set(rows.map((r) => r.id));
}

describe('FR-10 — voyage audit log export', () => {
  let db: NodeDb;
  let audit: AuditLogService;
  let voyageA: string;
  let voyageB: string;
  let craneCoefficientId: string;
  let operationA: string;
  let allocationsA: string[];

  beforeEach(async () => {
    db = await openTestDb();
    const seed = await seedReferenceData(db, { vesselName: 'NORD STAR', holdNos: [1] });
    const holdId = seed.holdIds[0]!;
    const voyages = new VoyageService(db, NOOP_AUTO_BACKUP);
    const lots = new CargoLotService(db);
    const ogv = new OgvService(db);
    const sof = new SofService(db);
    audit = new AuditLogService(db);

    voyageA = (await voyages.create({ vessel_id: seed.vesselId, voyage_no: 'VY-A' })).id;
    voyageB = (await voyages.create({ vessel_id: seed.vesselId, voyage_no: 'VY-B' })).id;
    for (const voyage_id of [voyageA, voyageB]) {
      await lots.add({
        voyage_id,
        source_vessel: 'DIANA MARIA',
        cargo_id: seed.cargoId,
        hold_id: holdId,
        sf: 1.25,
        planned_tons: 1000,
        loaded_tons: 1000,
      });
    }
    operationA = (
      await ogv.discharge({ voyage_id: voyageA, hold_id: holdId, tons: 300, event_date: '2026-05-01' })
    ).operation_id;
    await ogv.discharge({ voyage_id: voyageB, hold_id: holdId, tons: 100, event_date: '2026-05-01' });
    allocationsA = (
      await db.select<{ id: string }>(`SELECT id FROM discharge_allocations WHERE operation_id = ?`, [operationA])
    ).map((r) => r.id);

    const crane = await new ReferenceService(db).createCrane({ name: 'CRANE 1' });
    craneCoefficientId = (
      await new CraneShiftService(db).addMeasurement({
        crane_id: crane.id,
        mode: 'from_own',
        vessel_name: 'BETA',
        measured_on: '2026-01-01',
        coefficient: 1.01,
      })
    ).id;

    await sof.create({ voyage_id: voyageA, event_date: '2026-05-01', category: 'nor_tendered', description: 'NOR tendered' });
    await voyages.close(voyageA);
    await signInVerified(db, { operator_name: 'chief-mate', operator_role: 'supervisor' });
    await sof.create(
      { voyage_id: voyageA, event_date: '2026-05-02', category: 'berthed', description: 'Berthed late' },
      { closed_voyage_reason: 'late NOR correction' },
    );
  });

  afterEach(() => {
    db.close();
  });

  it('exports exactly the audit rows of the voyage and its entities, including discharge allocations', async () => {
    const rows = await audit.listForVoyage(voyageA);
    const ids = await voyageEntityIds(db, voyageA);
    const [{ n }] = await db.select<{ n: number }>(
      `SELECT COUNT(*) AS n FROM audit_log WHERE entity_id IN (${[...ids].map(() => '?').join(', ')})`,
      [...ids],
    );

    expect(rows).toHaveLength(n);
    expect(new Set(rows.map((r) => r.entity_id))).toEqual(ids);
    expect(new Set(rows.map((r) => r.entity_type))).toEqual(
      new Set([
        'voyages', 'cargo_lots', 'cargo_layers', 'hold_cargo_parameters', 'operations', 'discharge_allocations', 'sof_events',
        // The reference rows the voyage uses (PROJ-0021/13); the crane of the measurement is not one of them.
        'vessels', 'holds', 'cargoes',
      ]),
    );
    expect(allocationsA.length).toBeGreaterThan(0);
    for (const id of allocationsA) {
      expect(rows.some((r) => r.entity_type === 'discharge_allocations' && r.entity_id === id)).toBe(true);
    }
  });

  it('leaks neither another voyage nor shared crane reference data', async () => {
    const rows = await audit.listForVoyage(voyageA);
    const idsA = await voyageEntityIds(db, voyageA);
    // The vessel, its hold and the cargo are shared by both voyages: they belong to each export.
    const idsB = new Set([...(await voyageEntityIds(db, voyageB))].filter((id) => !idsA.has(id)));

    expect(rows.some((r) => r.entity_type === 'crane_measurements')).toBe(false);
    expect(rows.some((r) => r.entity_id === craneCoefficientId)).toBe(false);
    expect(rows.filter((r) => idsB.has(r.entity_id))).toEqual([]);
    expect((await audit.listForVoyage(voyageB)).some((r) => r.entity_id === voyageA)).toBe(false);
  });

  it('carries operator, role, reason, timestamp and entity on every row, in chronological order', async () => {
    const rows = await audit.listForVoyage(voyageA);

    for (const r of rows) {
      expect(r.entity_type).not.toBe('');
      expect(r.entity_id).not.toBe('');
      expect(r.user_id).not.toBeNull();
      expect(r.user_role).not.toBeNull();
      expect(r.created_at).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
    }
    expect(rows.map((r) => r.id)).toEqual([...rows.map((r) => r.id)].sort((a, b) => a - b));

    const close = rows.find((r) => r.entity_type === 'voyages' && r.action === 'update')!;
    expect(JSON.parse(close.new_value!).status).toBe('closed');
    expect(close).toMatchObject({ user_id: TEST_SESSION.operator_name, user_role: 'operator', reason: null });

    const correction = rows.find((r) => r.entity_type === 'sof_events' && r.reason !== null)!;
    expect(correction).toMatchObject<Partial<AuditEntry>>({
      action: 'insert',
      user_id: 'chief-mate',
      user_role: 'supervisor',
      reason: 'late NOR correction',
    });
  });

  it('keeps discharge allocation rows after their operation is deleted, as a backup restore does', async () => {
    await db.execute(`DELETE FROM discharge_allocations WHERE operation_id = ?`, [operationA]);
    await db.execute(`DELETE FROM operations WHERE id = ?`, [operationA]);

    const rows = await audit.listForVoyage(voyageA);

    for (const id of allocationsA) {
      const actions = rows.filter((r) => r.entity_id === id).map((r) => r.action);
      expect(actions).toEqual(['insert', 'delete']);
    }
    expect(rows.some((r) => r.entity_id === operationA && r.action === 'delete')).toBe(true);
  });

  it('caps rows only when a limit is passed', async () => {
    const all = await audit.listForVoyage(voyageA);
    expect(all.length).toBeGreaterThan(3);
    expect(await audit.listForVoyage(voyageA, { limit: 3 })).toEqual(all.slice(0, 3));
    expect(await audit.listForVoyage(crypto.randomUUID())).toEqual([]);
  });

  it('FR-11: given a closed voyage corrected by a supervisor, when the audit log is exported in English, then every label is English and the values are verbatim', async () => {
    const rows = await audit.listForVoyage(voyageA);
    const wb = await loadXlsx(await new DocumentEngine(db).generateAuditLog(voyageA, { lang: 'en' }));

    expect(wb.worksheets.map((s) => s.name)).toEqual(['AUDIT LOG']);
    const sheet = wb.worksheets[0]!;
    expect(sheet.getCell('A1').value).toBe('Audit log — m/v NORD STAR, Voyage No VY-A');

    const HEADER = 4;
    expect((sheet.getRow(HEADER).values as unknown[]).slice(1)).toEqual([
      'Time', 'Entity', 'Entity ID', 'Action', 'Operator', 'Role', 'Reason', 'Old value', 'New value',
    ]);
    expect(sheet.rowCount).toBe(HEADER + rows.length);

    const correctionIdx = rows.findIndex((r) => r.reason === 'late NOR correction');
    const cells = (sheet.getRow(HEADER + 1 + correctionIdx).values as unknown[]).slice(1);
    const entry = rows[correctionIdx]!;
    expect(cells).toEqual([
      entry.created_at, 'SOF event', entry.entity_id, 'created', 'chief-mate', 'Supervisor',
      'late NOR correction', '', entry.new_value,
    ]);

    sheet.eachRow((row) => {
      row.eachCell((cell) => {
        expect(typeof cell.value === 'object' && cell.value !== null && 'formula' in cell.value).toBe(false);
      });
    });
  });

  it('DocumentEngine.generateAuditLog exports a voyage of 10 500 rows whole, the newest entry included (P1-2)', async () => {
    const before = (await audit.listForVoyage(voyageA)).length;
    // Supervisor session from beforeEach; voyage A is closed, so the rows go in directly as audited SOF inserts.
    const batch = Array.from({ length: 10_500 - before }, (_, i) => ({
      sql: `INSERT INTO sof_events (id, voyage_id, event_date, category, description) VALUES (?, ?, '2026-05-03', 'other', ?)`,
      params: [crypto.randomUUID(), voyageA, `bulk ${i}`],
    }));
    await db.executeBatch(batch);
    const rows = await audit.listForVoyage(voyageA);
    expect(rows).toHaveLength(10_500);

    const sheet = (await loadXlsx(await new DocumentEngine(db).generateAuditLog(voyageA))).worksheets[0]!;

    const HEADER = 4;
    expect(sheet.rowCount).toBe(HEADER + 10_500);
    expect(sheet.getCell(HEADER + 10_500, 3).value).toBe(rows[rows.length - 1]!.entity_id);
    expect(JSON.parse(String(sheet.getCell(HEADER + 10_500, 9).value)).description).toBe(`bulk ${batch.length - 1}`);
  });

  it('FR-11: given a discharge reversed with a reason, when the audit log is exported in Russian, then title, columns, entities, actions and roles are Russian and the reason is as typed', async () => {
    await new OgvService(db).reverse(operationA, { reason: 'не тот трюм' });
    const rows = await audit.listForVoyage(voyageA);
    const wb = await loadXlsx(await new DocumentEngine(db).generateAuditLog(voyageA, { lang: 'ru', now: new Date(Date.UTC(2026, 11, 14, 9, 30)) }));

    expect(wb.worksheets.map((s) => s.name)).toEqual(['ЖУРНАЛ АУДИТА']);
    const sheet = wb.worksheets[0]!;
    expect(sheet.getCell('A1').value).toBe('Журнал аудита — т/х NORD STAR, рейс № VY-A');
    expect(String(sheet.getCell('A2').value)).toMatch(/^Сформирован: 2026-12-14 /);

    const HEADER = 4;
    expect((sheet.getRow(HEADER).values as unknown[]).slice(1)).toEqual([
      'Время', 'Объект', 'ID объекта', 'Действие', 'Оператор', 'Роль', 'Причина', 'Было', 'Стало',
    ]);
    expect(sheet.rowCount).toBe(HEADER + rows.length);

    const cellsOf = (i: number) => (sheet.getRow(HEADER + 1 + i).values as unknown[]).slice(1);
    const storno = rows.findIndex((r) => r.reason === 'не тот трюм' && r.entity_type === 'operations' && r.action === 'delete');
    expect(storno).toBeGreaterThanOrEqual(0);
    expect(cellsOf(storno)).toEqual([
      rows[storno]!.created_at, 'Операция', operationA, 'удаление', 'chief-mate', 'Супервайзер',
      'не тот трюм', rows[storno]!.old_value, '',
    ]);
    const allocation = rows.findIndex((r) => r.entity_type === 'discharge_allocations' && r.action === 'delete');
    expect(cellsOf(allocation).slice(1, 4)).toEqual(['Списание', rows[allocation]!.entity_id, 'удаление']);
    const layerUpdate = rows.findIndex((r) => r.entity_type === 'cargo_layers' && r.action === 'update');
    expect(cellsOf(layerUpdate).slice(1, 4)).toEqual(['Слой', rows[layerUpdate]!.entity_id, 'изменение']);
    const first = cellsOf(0);
    expect(first.slice(3, 7)).toEqual(['создание', TEST_SESSION.operator_name, 'Оператор', '']);

    // No English label is left in the label columns of any row.
    const english = new Set(['created', 'changed', 'deleted', 'Operator', 'Supervisor', 'SOF event', 'Operation', 'Voyage']);
    sheet.eachRow((row, n) => {
      if (n <= HEADER) return;
      for (const c of [2, 4, 6]) expect(english.has(String(row.getCell(c).value)), `row ${n} col ${c}`).toBe(false);
    });
  });

  it('FR-11: given an entry written with no operator at the desk, when the audit log is exported in Russian, then operator and role are empty cells', async () => {
    await db.execute(`DELETE FROM app_session`);
    await db.execute(
      `INSERT INTO sof_events (id, voyage_id, event_date, category, description) VALUES (?, ?, '2026-05-03', 'other', 'no desk')`,
      [crypto.randomUUID(), voyageA],
    );
    const rows = await audit.listForVoyage(voyageA);
    const last = rows[rows.length - 1]!;
    expect([last.user_id, last.user_role]).toEqual([null, null]);

    const sheet = (await loadXlsx(await new DocumentEngine(db).generateAuditLog(voyageA, { lang: 'ru' }))).worksheets[0]!;
    const cells = (sheet.getRow(4 + rows.length).values as unknown[]).slice(1);
    expect(cells.slice(1, 7)).toEqual(['Событие SOF', last.entity_id, 'создание', '', '', '']);
  });

  it('FR-11: given no language, when the audit log is exported, then it is English as every document by default', async () => {
    const sheet = (await loadXlsx(await new DocumentEngine(db).generateAuditLog(voyageA))).worksheets[0]!;
    expect(sheet.name).toBe('AUDIT LOG');
    expect(sheet.getCell('D4').value).toBe('Action');
  });

  it('DocumentEngine.generateAuditLog rejects an unknown voyage', async () => {
    await expect(new DocumentEngine(db).generateAuditLog('nope')).rejects.toBeInstanceOf(AppError);
  });
});

describe('AuditLogService.listForVoyage — voyage tables of 0006–0009', () => {
  it('includes the voyage OGV with its holds and receipts, shift records and time sheet; not another voyage', async () => {
    const db = await openTestDb();
    try {
      const { voyage_id } = await seedKavkazDemo(db);
      const rows = await new AuditLogService(db).listForVoyage(voyage_id);
      const types = new Set(rows.map((r) => r.entity_type));
      for (const t of ['ogv_vessels', 'ogv_holds', 'ogv_receipts', 'crane_shift_records']) {
        expect(types.has(t), t).toBe(true);
      }
      expect(types.has('crane_measurements')).toBe(false);
      expect(types.has('crane_working_coefficients')).toBe(false);
      const other = await new VoyageService(db, NOOP_AUTO_BACKUP).create({
        vessel_id: (await db.select<{ id: string }>(`SELECT id FROM vessels LIMIT 1`))[0]!.id,
        voyage_no: 'OTHER',
      });
      const otherTypes = new Set((await new AuditLogService(db).listForVoyage(other.id)).map((r) => r.entity_type));
      expect(otherTypes.has('ogv_receipts')).toBe(false);
      expect(otherTypes.has('crane_shift_records')).toBe(false);
    } finally {
      db.close();
    }
  });
});
