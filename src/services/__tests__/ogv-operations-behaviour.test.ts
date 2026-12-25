import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CargoLotService } from '../CargoLotService';
import { AppError } from '../errors';
import { HoldParametersService } from '../HoldParametersService';
import { OgvService } from '../OgvService';
import { OgvVesselService } from '../OgvVesselService';
import { OperationService } from '../OperationService';
import { VoyageService } from '../VoyageService';
import type { NodeDb } from '../db-node';
import { NOOP_AUTO_BACKUP, openTestDb, seedReferenceData } from './helpers';

/**
 * OGV discharge, its storno, and shifting hold → hold: rules the PROJ-0021/14 mutation run found unpinned.
 * Hold 1 (10 000 m³): DIANA MARIA 1600 t (№ 1), VELES 1200 t (№ 2), SF 1.25. Hold 2 (10 000 m³) empty.
 * Hold 9 (1000 m³) empty, added for the overload check of shifting.
 */
async function rejects(p: Promise<unknown>, code: string, params?: Record<string, unknown>): Promise<void> {
  const e = await p.then(
    () => null,
    (x: unknown) => x,
  );
  expect(e, `expected ${code}`).toBeInstanceOf(AppError);
  expect((e as AppError).code).toBe(code);
  if (params) expect((e as AppError).params).toEqual(params);
}

describe('OGV discharge and shifting', () => {
  let db: NodeDb;
  let voyageId: string;
  let holds: string[];
  let smallHold: string;
  let cargoId: string;
  let craneId: string;
  let veles: string;
  let ogv: OgvService;
  let ops: OperationService;

  beforeEach(async () => {
    db = await openTestDb();
    const seed = await seedReferenceData(db, { vesselName: 'NORD STAR', holdNos: [1, 2], holdVolumeM3: 10_000 });
    holds = seed.holdIds;
    cargoId = seed.cargoId;
    smallHold = crypto.randomUUID();
    await db.execute(`INSERT INTO holds (id, vessel_id, hold_no, volume_m3) VALUES (?, ?, 9, 1000)`, [smallHold, seed.vesselId]);
    craneId = crypto.randomUUID();
    await db.execute(`INSERT INTO cranes (id, name) VALUES (?, 'Crane 1')`, [craneId]);
    voyageId = (await new VoyageService(db, NOOP_AUTO_BACKUP).create({ vessel_id: seed.vesselId, voyage_no: 'NS-01' })).id;
    const lots = new CargoLotService(db);
    const add = (source_vessel: string, tons: number) =>
      lots.add({ voyage_id: voyageId, hold_id: holds[0]!, cargo_id: cargoId, source_vessel, sf: 1.25, planned_tons: tons, loaded_tons: tons });
    await add('DIANA MARIA', 1600);
    veles = (await add('VELES', 1200)).id;
    ogv = new OgvService(db);
    ops = new OperationService(db);
  });
  afterEach(() => db.close());

  const layerOf = async (lot: string) =>
    (await db.select<{ remaining_tons: number; layer_status: string }>(
      `SELECT remaining_tons, layer_status FROM cargo_layers WHERE cargo_lot_id = ? ORDER BY rowid LIMIT 1`,
      [lot],
    ))[0]!;

  describe('OgvService', () => {
    it.each([0, -5])('given %s t, when discharged, then discharge.tons_invalid and nothing is written', async (tons) => {
      await rejects(ogv.discharge({ voyage_id: voyageId, hold_id: holds[0]!, tons, event_date: '2026-05-01' }), 'discharge.tons_invalid');
      expect(await db.select(`SELECT id FROM operations WHERE type = 'discharge'`)).toEqual([]);
    });

    it('given an unknown hold, when discharged, then hold.not_found names it', async () => {
      await rejects(ogv.discharge({ voyage_id: voyageId, hold_id: 'nope', tons: 1, event_date: '2026-05-01' }), 'hold.not_found', {
        hold_id: 'nope',
      });
    });

    it('given a discharge into an OGV hold with a description, when written, then the operation and the receipt keep it and the cargo', async () => {
      const vessel = await new OgvVesselService(db).create({ voyage_id: voyageId, name: 'AAI PRELUDE', holds: [{ hold_no: 1, planned_tons: 5000 }] });
      const [oh] = await new OgvVesselService(db).holds(vessel.id);
      const { operation_id } = await ogv.discharge({
        voyage_id: voyageId, hold_id: holds[0]!, tons: 500, event_date: '2026-05-01', ogv_hold_id: oh!.id, description: 'night shift',
      });
      expect(await db.select(`SELECT description FROM operations WHERE id = ?`, [operation_id])).toEqual([{ description: 'night shift' }]);
      expect(await db.select(`SELECT cargo_id, note, tons FROM ogv_receipts WHERE operation_id = ?`, [operation_id])).toEqual([
        { cargo_id: cargoId, note: 'night shift', tons: 500 },
      ]);
      await rejects(
        ogv.discharge({ voyage_id: voyageId, hold_id: holds[0]!, tons: 1, event_date: '2026-05-01', ogv_hold_id: 'nope' }),
        'ogv.hold_not_found',
        { ogv_hold_id: 'nope' },
      );
    });

    it('given a discharge that emptied the top layer, when it is reversed, then the layer is active again with its tons', async () => {
      const { operation_id } = await ogv.discharge({ voyage_id: voyageId, hold_id: holds[0]!, tons: 1200, event_date: '2026-05-01' });
      expect(await layerOf(veles)).toEqual({ remaining_tons: 0, layer_status: 'depleted' });
      await ogv.reverse(operation_id, { reason: 'wrong hold' });
      expect(await layerOf(veles)).toEqual({ remaining_tons: 1200, layer_status: 'active' });
      await rejects(ogv.reverse('nope', { reason: 'r' }), 'operation.not_found', { operation_id: 'nope' });
    });
  });

  describe('OperationService.shift', () => {
    const shift = (over: Partial<Parameters<OperationService['shift']>[0]> = {}) =>
      ops.shift({ voyage_id: voyageId, source_hold_id: holds[0]!, target_hold_id: holds[1]!, tons: 100, event_date: '2026-05-02', ...over });

    it('given an unknown source or target hold, when shifted, then hold.not_found names it', async () => {
      await rejects(shift({ source_hold_id: 'nope' }), 'hold.not_found', { hold_id: 'nope' });
      await rejects(shift({ target_hold_id: 'nope' }), 'hold.not_found', { hold_id: 'nope' });
    });

    it('given a crane and a padded description, when shifted, then the operation keeps the crane and the trimmed text', async () => {
      const { operation_id } = await shift({ crane_id: craneId, description: '  trim the ship  ' });
      expect(await db.select(`SELECT crane_id, description FROM operations WHERE id = ?`, [operation_id])).toEqual([
        { crane_id: craneId, description: 'trim the ship' },
      ]);
      const second = await shift({ description: '   ' });
      expect(await db.select(`SELECT crane_id, description FROM operations WHERE id = ?`, [second.operation_id])).toEqual([
        { crane_id: null, description: null },
      ]);
    });

    it('AT-05: given a target hold with SF 1.0, when cargo of SF 1.25 is shifted into its 1000 m³, then the SF of the moved cargo decides the 98 % check', async () => {
      // 800 t × 1.25 = 1000 m³ over the 980 m³ limit; the SF 1.0 of the hold form would have let 980 t in.
      await new HoldParametersService(db).set({ voyage_id: voyageId, hold_id: smallHold, cargo_id: cargoId, sf: 1.0 });
      await rejects(shift({ target_hold_id: smallHold, tons: 800 }), 'shift.overload', { hold_no: 9, overshoot_tons: 16 });
      const r = await shift({ target_hold_id: smallHold, tons: 784 });
      expect(r.allocations.map((a) => [a.source_vessel, a.tons])).toEqual([['VELES', 784]]);
      await rejects(shift({ target_hold_id: smallHold, tons: 1 }), 'shift.overload');
    });

    it('given an operation with no allocations, when the history is read, then it lists no source vessels', async () => {
      await db.execute(
        `INSERT INTO operations (id, voyage_id, type, event_date, source_hold, tons) VALUES ('op-x', ?, 'discharge', '2026-05-03', ?, 5)`,
        [voyageId, holds[0]!],
      );
      const h = await ops.history(voyageId);
      expect(h.find((o) => o.id === 'op-x')!.source_vessels).toEqual([]);
      expect(h.filter((o) => o.type === 'loading').map((o) => o.source_vessels)).toEqual([['DIANA MARIA'], ['VELES']]);
    });
  });
});
