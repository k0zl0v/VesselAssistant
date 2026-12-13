import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CargoLotService } from '../CargoLotService';
import { CraneShiftService } from '../CraneShiftService';
import type { NodeDb } from '../db-node';
import { isAppError } from '../errors';
import { OgvService } from '../OgvService';
import { OgvVesselService } from '../OgvVesselService';
import { SessionService } from '../SessionService';
import { VoyageService } from '../VoyageService';
import { NOOP_AUTO_BACKUP, openTestDb, seedReferenceData, signInVerified } from './helpers';

// PROJ-0021/15 item 5 (UX H-6): a barge receipt of the OGV and a crane-shift line entered by
// mistake are reversed with a reason, by the storno rule of ADR-0007 — the audit log keeps every
// old value with the name, the role and the reason; a closed voyage takes a supervisor; a viewer
// is refused; a row that belongs to a discharge goes only with the storno of that discharge.

const code = async (p: Promise<unknown>) => {
  const e = await p.then(() => null, (x: unknown) => x);
  return isAppError(e) ? [e.code, e.params] : e;
};

interface AuditRow {
  action: string;
  old_value: string | null;
  new_value: string | null;
  user_id: string | null;
  user_role: string | null;
  reason: string | null;
}

describe('storno of a barge receipt and of a crane-shift line (UX H-6, ADR-0007)', () => {
  let db: NodeDb;
  let voyageId: string;
  let mainHold: string;
  let ogvHold7: string;
  let craneId: string;
  let ogv: OgvVesselService;
  let cranes: CraneShiftService;

  beforeEach(async () => {
    db = await openTestDb();
    const seed = await seedReferenceData(db, { vesselName: 'NORD STAR', holdNos: [3], cargoName: 'SFM' });
    mainHold = seed.holdIds[0]!;
    voyageId = (await new VoyageService(db, NOOP_AUTO_BACKUP).create({ vessel_id: seed.vesselId, voyage_no: 'NS-1' })).id;
    await new CargoLotService(db).add({
      voyage_id: voyageId, source_vessel: 'VLADIMIR', cargo_id: seed.cargoId, hold_id: mainHold, sf: 1.44, planned_tons: 2000, loaded_tons: 2000,
    });
    ogv = new OgvVesselService(db);
    const vessel = await ogv.create({ voyage_id: voyageId, name: 'AAI PRELUDE', holds: [{ hold_no: 7, planned_tons: 11079 }] });
    ogvHold7 = (await ogv.holds(vessel.id))[0]!.id;
    cranes = new CraneShiftService(db);
    craneId = crypto.randomUUID();
    await db.execute(`INSERT INTO cranes (id, name) VALUES (?, 'CRANE 1')`, [craneId]);
    await cranes.setWorkingCoefficient({ crane_id: craneId, mode: 'from_own', coefficient: 1.06, valid_from: '2026-01-01' });
  });
  afterEach(() => db.close());

  const audit = (table: string, id: string) =>
    db.select<AuditRow>(
      `SELECT action, old_value, new_value, user_id, user_role, reason FROM audit_log WHERE entity_type = ? AND entity_id = ? ORDER BY id`,
      [table, id],
    );
  const barge = (tons: number) => ogv.addBargeReceipt({ voyage_id: voyageId, ogv_hold_id: ogvHold7, source_name: 'KAVKAZ III', tons });
  const loaded7 = async () => (await ogv.summary(voyageId))!.holds[0]!.loaded_tons;
  const shiftLine = async (scale_tons: number) =>
    (await cranes.recordShift({ voyage_id: voyageId, shift_date: '2026-05-01', entries: [{ crane_id: craneId, mode: 'from_own', scale_tons }] }))[0]!;

  describe('a barge receipt', () => {
    it('given a barge receipt of 500 t into OGV hold 7 next to one of 300 t, when it is reversed with a reason, then the receipt is gone, hold 7 has 300 t and the audit log keeps the deleted row with the operator and the reason', async () => {
      const wrong = await barge(500);
      await barge(300);
      expect(await loaded7()).toBe(800);

      await ogv.reverseBargeReceipt(wrong, { reason: '  wrong barge  ' });

      expect(await db.select(`SELECT id FROM ogv_receipts WHERE id = ?`, [wrong])).toEqual([]);
      expect(await loaded7()).toBe(300);
      const rows = await audit('ogv_receipts', wrong);
      expect(rows.map((r) => [r.action, r.user_id, r.user_role, r.reason])).toEqual([
        ['insert', 'test-operator', 'operator', null],
        ['delete', 'test-operator', 'operator', 'wrong barge'],
      ]);
      expect(JSON.parse(rows[1]!.old_value!)).toMatchObject({ id: wrong, source_kind: 'barge', source_name: 'KAVKAZ III', tons: 500, ogv_hold_id: ogvHold7 });
      expect(rows[1]!.new_value).toBeNull();
      expect(await db.select(`SELECT override_reason FROM app_session`)).toEqual([{ override_reason: null }]);
    });

    it('given a receipt from a main-vessel hold, when it is reversed as a barge receipt, then ogv.receipt_of_discharge and it stays; given an unknown id, then ogv.receipt_not_found', async () => {
      await new OgvService(db).discharge({ voyage_id: voyageId, hold_id: mainHold, tons: 10, event_date: '2026-05-01', ogv_hold_id: ogvHold7 });
      const [main] = await db.select<{ id: string }>(`SELECT id FROM ogv_receipts WHERE source_kind = 'main_hold'`);

      expect(await code(ogv.reverseBargeReceipt(main!.id, { reason: 'r' }))).toEqual(['ogv.receipt_of_discharge', {}]);
      expect(await db.select(`SELECT id FROM ogv_receipts`)).toEqual([{ id: main!.id }]);
      expect(await code(ogv.reverseBargeReceipt('nope', { reason: 'r' }))).toEqual(['ogv.receipt_not_found', { receipt_id: 'nope' }]);
    });

    it('given a barge receipt, when the reason is blank or the role a viewer, then the storno is refused and the receipt stays', async () => {
      const id = await barge(500);
      expect(await code(ogv.reverseBargeReceipt(id, { reason: '   ' }))).toEqual(['correction.reason_required', {}]);
      await new SessionService(db).start({ operator_name: 'guest', operator_role: 'viewer' });
      expect(await code(ogv.reverseBargeReceipt(id, { reason: 'r' }))).toEqual(['role.read_only', {}]);
      expect(await db.select(`SELECT tons FROM ogv_receipts WHERE id = ?`, [id])).toEqual([{ tons: 500 }]);
    });

    it('given a closed voyage, when an operator reverses a barge receipt, then voyage.closed; when a verified supervisor does, then the delete carries the reason', async () => {
      const id = await barge(500);
      await new VoyageService(db, NOOP_AUTO_BACKUP).close(voyageId);
      expect(await code(ogv.reverseBargeReceipt(id, { reason: 'r' }))).toEqual(['voyage.closed', { voyage_no: 'NS-1' }]);
      expect(await db.select(`SELECT id FROM ogv_receipts WHERE id = ?`, [id])).toEqual([{ id }]);

      await signInVerified(db, { operator_name: 'chief-mate', operator_role: 'supervisor' });
      await ogv.reverseBargeReceipt(id, { reason: 'barge counted twice' });
      const [del] = (await audit('ogv_receipts', id)).filter((r) => r.action === 'delete');
      expect([del!.user_id, del!.user_role, del!.reason]).toEqual(['chief-mate', 'supervisor', 'barge counted twice']);
      expect(await db.select(`SELECT override_reason FROM app_session`)).toEqual([{ override_reason: null }]);
    });
  });

  describe('a crane-shift line', () => {
    it('given two shift lines of 1060 t and 530 t, when the 1060 t line is reversed with a reason, then it is gone, the shift totals keep 530 t and the audit log keeps the deleted line with the reason', async () => {
      const wrong = await shiftLine(1060);
      await shiftLine(530);

      await cranes.reverseShiftRecord(wrong.id, { reason: ' typed 1060 for 106 ' });

      const totals = await cranes.totals(voyageId, '2026-05-01');
      expect([totals.count, totals.scale_tons]).toEqual([1, 530]);
      const rows = await audit('crane_shift_records', wrong.id);
      expect(rows.map((r) => [r.action, r.user_id, r.reason])).toEqual([
        ['insert', 'test-operator', null],
        ['delete', 'test-operator', 'typed 1060 for 106'],
      ]);
      expect(JSON.parse(rows[1]!.old_value!)).toMatchObject({ id: wrong.id, crane_id: craneId, mode: 'from_own', scale_tons: 1060, shift_date: '2026-05-01' });
      expect(await db.select(`SELECT override_reason FROM app_session`)).toEqual([{ override_reason: null }]);
    });

    it('given a manual line linked to a discharge without a crane, when it is reversed, then the line goes and the discharge stays', async () => {
      const discharge = await new OgvService(db).discharge({ voyage_id: voyageId, hold_id: mainHold, tons: 100, event_date: '2026-05-01' });
      const [line] = await cranes.recordShift({
        voyage_id: voyageId, shift_date: '2026-05-01', entries: [{ crane_id: craneId, mode: 'from_own', scale_tons: 100, operation_id: discharge.operation_id }],
      });

      await cranes.reverseShiftRecord(line!.id, { reason: 'linked to the wrong discharge' });

      expect(await cranes.listShiftRecords(voyageId)).toEqual([]);
      expect(await db.select(`SELECT id FROM operations WHERE id = ?`, [discharge.operation_id])).toEqual([{ id: discharge.operation_id }]);
    });

    it('given the line a crane discharge wrote, when it is reversed alone, then crane.shift_of_discharge and it stays; given an unknown id, then crane.shift_not_found', async () => {
      await new OgvService(db).discharge({ voyage_id: voyageId, hold_id: mainHold, tons: 106, event_date: '2026-05-01', crane_id: craneId });
      const [line] = await cranes.listShiftRecords(voyageId);

      expect(await code(cranes.reverseShiftRecord(line!.id, { reason: 'r' }))).toEqual(['crane.shift_of_discharge', {}]);
      expect(await cranes.listShiftRecords(voyageId)).toHaveLength(1);
      expect(await code(cranes.reverseShiftRecord('nope', { reason: 'r' }))).toEqual(['crane.shift_not_found', { id: 'nope' }]);
    });

    it('given a shift line, when the reason is blank or the role a viewer, then the storno is refused and the line stays', async () => {
      const line = await shiftLine(530);
      expect(await code(cranes.reverseShiftRecord(line.id, { reason: '' }))).toEqual(['correction.reason_required', {}]);
      await new SessionService(db).start({ operator_name: 'guest', operator_role: 'viewer' });
      expect(await code(cranes.reverseShiftRecord(line.id, { reason: 'r' }))).toEqual(['role.read_only', {}]);
      expect(await cranes.listShiftRecords(voyageId)).toHaveLength(1);
    });

    it('given a closed voyage, when an operator reverses a shift line, then voyage.closed; when a verified supervisor does, then the delete carries the reason', async () => {
      const line = await shiftLine(530);
      await new VoyageService(db, NOOP_AUTO_BACKUP).close(voyageId);
      expect(await code(cranes.reverseShiftRecord(line.id, { reason: 'r' }))).toEqual(['voyage.closed', { voyage_no: 'NS-1' }]);

      await signInVerified(db, { operator_name: 'chief-mate', operator_role: 'supervisor' });
      await cranes.reverseShiftRecord(line.id, { reason: 'shift of another voyage' });
      const [del] = (await audit('crane_shift_records', line.id)).filter((r) => r.action === 'delete');
      expect([del!.user_id, del!.user_role, del!.reason]).toEqual(['chief-mate', 'supervisor', 'shift of another voyage']);
    });
  });
});
