import ExcelJS from 'exceljs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AuditLogService } from '../AuditLogService';
import { CalculationService } from '../CalculationService';
import { CargoLotService } from '../CargoLotService';
import type { NodeDb } from '../db-node';
import { DocumentEngine } from '../DocumentEngine';
import { isAppError } from '../errors';
import { OgvService } from '../OgvService';
import { OperationService } from '../OperationService';
import { SessionService } from '../SessionService';
import { VoyageService } from '../VoyageService';
import { NOOP_AUTO_BACKUP, openTestDb, seedReferenceData, signInVerified } from './helpers';
import { pdfPages } from './pdfText';

// PROJ-0021/13 items 1 and 2: the Load Plan of a shifted hold balances, and a shifting is reversed
// with a reason by the rule of the discharge storno (ADR-0007): the last one first.

const code = async (p: Promise<unknown>) => {
  const e = await p.then(() => null, (x: unknown) => x);
  return isAppError(e) ? [e.code, e.params] : e;
};

describe('shifting: the Load Plan balances and the storno reverses it, last first', () => {
  let db: NodeDb;
  let voyageId: string;
  let holds: string[];
  let cargoId: string;
  let lots: CargoLotService;
  let ops: OperationService;

  beforeEach(async () => {
    db = await openTestDb();
    const seed = await seedReferenceData(db, { vesselName: 'NORD STAR', holdNos: [1, 2, 3], holdVolumeM3: 4000 });
    holds = seed.holdIds;
    cargoId = seed.cargoId;
    voyageId = (await new VoyageService(db, NOOP_AUTO_BACKUP).create({ vessel_id: seed.vesselId, voyage_no: 'NS-1' })).id;
    lots = new CargoLotService(db);
    ops = new OperationService(db);
  });
  afterEach(() => db.close());

  const addLot = (hold: number, source: string, tons: number) =>
    lots.add({
      voyage_id: voyageId, source_vessel: source, cargo_id: cargoId, hold_id: holds[hold - 1]!,
      sf: 1.25, planned_tons: tons, loaded_tons: tons, loaded_at: '2026-05-01T08:00:00.000Z',
    });
  const shift = (from: number, to: number, tons: number) =>
    ops.shift({ voyage_id: voyageId, source_hold_id: holds[from - 1]!, target_hold_id: holds[to - 1]!, tons, event_date: '2026-05-02' });
  const layers = async () =>
    db.select<{ hold_no: number; source_vessel: string; loaded_tons: number; remaining_tons: number; load_sequence: number }>(
      `SELECT h.hold_no, l.source_vessel, l.loaded_tons, l.remaining_tons, l.load_sequence
         FROM cargo_layers l JOIN holds h ON h.id = l.hold_id ORDER BY h.hold_no, l.load_sequence`,
    );
  const loadPlanRows = async () => {
    const wb = new ExcelJS.Workbook();
    const bytes = await new DocumentEngine(db).generateLoadPlan(voyageId);
    await wb.xlsx.load(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
    const sheet = wb.worksheets[0]!;
    return { sheet, holds: [7, 8, 9].map((n) => sheet.getRow(n)), total: sheet.getRow(10) };
  };

  it('given a shifting 1 → 2 and a discharge, when the Load Plan XLSX is exported, then every hold row holds Loaded − Discharged + Shifted = Remain', async () => {
    await addLot(1, 'DIANA MARIA', 1000);
    await addLot(1, 'VELES', 500);
    await addLot(2, 'ALISA V', 300);
    await shift(1, 2, 700);
    await new OgvService(db).discharge({ voyage_id: voyageId, hold_id: holds[1]!, tons: 100, event_date: '2026-05-03' });

    const { sheet, holds: rows, total } = await loadPlanRows();
    expect(sheet.getRow(6).getCell(11).value).toBe('Shifted ±');
    const value = (r: ExcelJS.Row, c: number) => Number(r.getCell(c).value ?? 0);
    expect(rows.map((r) => [r.getCell(1).value, value(r, 5), value(r, 6), value(r, 11), value(r, 7)])).toEqual([
      ['№1', 1500, 0, -700, 800],
      ['№2', 300, 100, 700, 900],
      ['№3', 0, 0, 0, 0],
    ]);
    for (const r of rows) expect(value(r, 5) - value(r, 6) + value(r, 11)).toBeCloseTo(value(r, 7), 9);
    // Within the vessel the shiftings cancel out: the totals row balances without them.
    expect(value(total, 11)).toBe(0);
    expect(value(total, 5) - value(total, 6)).toBeCloseTo(value(total, 7), 9);
  });

  it('given a shifting of 400 t, when the Load Plan PDF is exported, then it carries the Shifted ± column with −400 and 400', async () => {
    await addLot(1, 'DIANA MARIA', 1000);
    await shift(1, 2, 400);
    const [page] = await pdfPages(await new DocumentEngine(db).generatePdf(voyageId, { documents: ['load_plan'] }));
    expect(page).toContain('Shifted ±');
    expect(page).toContain('-400.000');
    expect(page).toContain('400.000');
  });

  it('S-23: given «открытый рейс, из трюма 1 в трюм 2 перештивлено 700 т», when «Сторно» is confirmed with the reason «wrong target hold», then «слои трюма 1 получают 700 т обратно, слои перештивки в трюме 2 удалены», the Load Plan has the remains of before and «Shifted ±» 0, and «журнал аудита хранит удалённые строки с причиной»', async () => {
    await addLot(1, 'DIANA MARIA', 1000);
    await addLot(1, 'VELES', 500);
    await addLot(2, 'ALISA V', 300);
    const before = await layers();
    const calcBefore = await new CalculationService(db).calculate(voyageId);
    const { operation_id } = await shift(1, 2, 700);

    await ops.reverse(operation_id, { reason: 'wrong target hold' });

    expect(await layers()).toEqual(before);
    expect(await new CalculationService(db).calculate(voyageId)).toEqual(calcBefore);
    // Step 3: Load Plan — remains of holds 1 and 2 as before the shifting, «Shifted ±» 0 at both.
    const { holds: rows } = await loadPlanRows();
    const value = (r: ExcelJS.Row, c: number) => Number(r.getCell(c).value ?? 0);
    expect(rows.slice(0, 2).map((r) => [r.getCell(1).value, value(r, 7), value(r, 11)])).toEqual([
      ['№1', 1500, 0],
      ['№2', 300, 0],
    ]);
    expect(await db.select(`SELECT id FROM shift_allocations`)).toEqual([]);
    expect(await db.select(`SELECT id FROM operations WHERE type = 'shifting'`)).toEqual([]);
    const audit = await new AuditLogService(db).listForVoyage(voyageId);
    const storno = audit.filter((r) => r.reason === 'wrong target hold');
    expect(new Set(storno.map((r) => `${r.entity_type}:${r.action}`))).toEqual(
      new Set(['cargo_layers:update', 'cargo_layers:delete', 'shift_allocations:delete', 'operations:delete']),
    );
    // The lots of the shifting can be corrected again (`lot.shifted` no longer applies).
    const [veles] = await db.select<{ id: string }>(`SELECT id FROM cargo_lots WHERE source_vessel = 'VELES'`);
    await expect(lots.correct(veles!.id, { bl_no: 'BL-7' }, { reason: 'bill number' })).resolves.toMatchObject({ bl_no: 'BL-7' });
  });

  it('S-23: given «после перештивки была выгрузка из трюма 2», when the shifting is reversed, then «отказ „не последняя операция трюма 2“, пока не сторнирована выгрузка» (shift.not_last); when the discharge is reversed first, then the shifting goes', async () => {
    await addLot(1, 'DIANA MARIA', 1000);
    const first = await shift(1, 2, 300);
    const discharge = await new OgvService(db).discharge({ voyage_id: voyageId, hold_id: holds[1]!, tons: 100, event_date: '2026-05-03' });
    expect(await code(ops.reverse(first.operation_id, { reason: 'r' }))).toEqual(['shift.not_last', { hold_no: 2 }]);

    await new OgvService(db).reverse(discharge.operation_id, { reason: 'discharge first' });
    await ops.reverse(first.operation_id, { reason: 'then the shifting' });
    expect(await layers()).toEqual([{ hold_no: 1, source_vessel: 'DIANA MARIA', loaded_tons: 1000, remaining_tons: 1000, load_sequence: 1 }]);
  });

  it('given a later shifting into the source hold, when the earlier shifting is reversed, then shift.not_last until the later one is reversed', async () => {
    await addLot(1, 'DIANA MARIA', 1000);
    await addLot(3, 'VELES', 500);
    const a = await shift(1, 2, 300);
    await shift(3, 1, 0.5).then(() => undefined);
    expect(await code(ops.reverse(a.operation_id, { reason: 'r' }))).toEqual(['shift.not_last', { hold_no: 1 }]);

    const [lastOp] = await db.select<{ id: string }>(`SELECT id FROM operations WHERE type = 'shifting' ORDER BY rowid DESC LIMIT 1`);
    await ops.reverse(lastOp!.id, { reason: 'r' });
    await ops.reverse(a.operation_id, { reason: 'r' });
    expect((await layers()).map((l) => [l.hold_no, l.source_vessel, l.remaining_tons])).toEqual([
      [1, 'DIANA MARIA', 1000],
      [3, 'VELES', 500],
    ]);
  });

  it('S-23: given a shifting, when «причина пустая», the storno names another operation or comes from «наблюдатель», then «отказ» and nothing changes', async () => {
    await addLot(1, 'DIANA MARIA', 1000);
    const { operation_id } = await shift(1, 2, 300);
    expect(await code(ops.reverse(operation_id, { reason: '  ' }))).toEqual(['correction.reason_required', {}]);
    expect(await code(ops.reverse('nope', { reason: 'r' }))).toEqual(['operation.not_found', { operation_id: 'nope' }]);
    const [loading] = await db.select<{ id: string }>(`SELECT id FROM operations WHERE type = 'loading'`);
    expect(await code(ops.reverse(loading!.id, { reason: 'r' }))).toEqual(['operation.not_found', { operation_id: loading!.id }]);
    await new SessionService(db).start({ operator_name: 'guest', operator_role: 'viewer' });
    expect(await code(ops.reverse(operation_id, { reason: 'r' }))).toEqual(['role.read_only', {}]);
  });

  it('S-23: given a closed voyage, when «оператор на закрытом рейсе» reverses a shifting, then «отказ» (voyage.closed); when «супервайзер с PIN и причиной», then «сторно проходит» and every row carries the reason', async () => {
    await addLot(1, 'DIANA MARIA', 1000);
    const { operation_id } = await shift(1, 2, 300);
    await new VoyageService(db, NOOP_AUTO_BACKUP).close(voyageId);
    expect(await code(ops.reverse(operation_id, { reason: 'r' }))).toEqual(['voyage.closed', { voyage_no: 'NS-1' }]);

    await signInVerified(db, { operator_name: 'chief-mate', operator_role: 'supervisor' });
    await ops.reverse(operation_id, { reason: 'shifted on paper only' });
    const rows = await db.select<{ reason: string | null }>(
      `SELECT reason FROM audit_log WHERE entity_type IN ('cargo_layers', 'shift_allocations', 'operations') AND user_id = 'chief-mate'`,
    );
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.reason === 'shifted on paper only')).toBe(true);
    expect(await db.select(`SELECT override_reason FROM app_session`)).toEqual([{ override_reason: null }]);
  });
});
