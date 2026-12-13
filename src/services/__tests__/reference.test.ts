import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { KAVKAZ_IV_HOLDS } from '../../fixtures/kavkaz-iv';
import { CalculationService } from '../CalculationService';
import { CargoLotService } from '../CargoLotService';
import { ReferenceService } from '../ReferenceService';
import { VoyageService } from '../VoyageService';
import { NOOP_AUTO_BACKUP, openTestDb } from './helpers';
import type { NodeDb } from '../db-node';

/** The vessel of S-3: new to the catalogue, not the vessel of the Appendix C baseline. */
const VESSEL = 'NORD STAR';

describe('ReferenceService — S-3: a new vessel and its holds', () => {
  let db: NodeDb;
  let ref: ReferenceService;

  beforeEach(async () => {
    db = await openTestDb();
    ref = new ReferenceService(db);
  });

  afterEach(() => {
    db.close();
  });

  it('S-3: createVessel adds NORD STAR to a catalogue that had no such vessel', async () => {
    expect(await ref.listVessels()).toEqual([]);

    const vessel = await ref.createVessel({ name: VESSEL });

    expect(vessel.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(vessel).toMatchObject({ name: VESSEL, flag: null, owner: null, imo: null, default_fill_percent: 0.98 });
    expect((await ref.listVessels()).map((v) => [v.id, v.name])).toEqual([[vessel.id, VESSEL]]);
  });

  it('S-3: createHold saves holds 1–5 with the volumes of the scenario, listed in hold order', async () => {
    const vessel = await ref.createVessel({ name: VESSEL });
    // Entered out of order: the list must still come back as 1…5.
    for (const h of [...KAVKAZ_IV_HOLDS].reverse()) {
      const hold = await ref.createHold({ vessel_id: vessel.id, hold_no: h.hold_no, volume_m3: h.volume_m3 });
      expect(hold).toMatchObject({ vessel_id: vessel.id, hold_no: h.hold_no, volume_m3: h.volume_m3, notes: null });
    }

    expect((await ref.listHolds(vessel.id)).map((h) => [h.hold_no, h.volume_m3])).toEqual([
      [1, 10340.5],
      [2, 11187.3],
      [3, 10749.8],
      [4, 11187.3],
      [5, 10767.2],
    ]);
  });

  it('S-3: vessel, holds and voyage created through the services, one lot per hold → SF per hold, EmptySpace98 per hold, on board 25684.955, TotalEmpty98 13880.924', async () => {
    expect(await db.select(`SELECT id FROM voyages`)).toEqual([]);
    const cargoIds = {
      SFM: (await ref.createCargo({ name: 'SFM' })).id,
      WHEAT: (await ref.createCargo({ name: 'WHEAT' })).id,
    };
    const vessel = await ref.createVessel({ name: VESSEL });
    const holdIdByNo = new Map<number, string>();
    for (const h of KAVKAZ_IV_HOLDS) {
      holdIdByNo.set(h.hold_no, (await ref.createHold({ vessel_id: vessel.id, hold_no: h.hold_no, volume_m3: h.volume_m3 })).id);
    }

    const voyage = await new VoyageService(db, NOOP_AUTO_BACKUP).create({ vessel_id: vessel.id, voyage_no: 'NS-01' });
    expect(voyage.status).toBe('open');

    const lots = new CargoLotService(db);
    for (const h of KAVKAZ_IV_HOLDS) {
      await lots.add({
        voyage_id: voyage.id,
        hold_id: holdIdByNo.get(h.hold_no)!,
        cargo_id: cargoIds[h.cargo],
        source_vessel: `BARGE ${h.hold_no}`,
        protein_percent: h.cargo === 'WHEAT' ? 12.5 : null,
        sf: h.sf,
        planned_tons: h.loaded_tons,
        loaded_tons: h.loaded_tons,
      });
    }

    // «трюмы сохранены с SF по трюму»: one parameter row per hold, SF and cargo of that hold.
    expect(
      await db.select(
        `SELECT h.hold_no, p.sf, c.name AS cargo
           FROM hold_cargo_parameters p
           JOIN holds h ON h.id = p.hold_id
           JOIN cargoes c ON c.id = p.cargo_id
          WHERE p.voyage_id = ? ORDER BY h.hold_no`,
        [voyage.id],
      ),
    ).toEqual([
      { hold_no: 1, sf: 1.44, cargo: 'SFM' },
      { hold_no: 2, sf: 1.226, cargo: 'WHEAT' },
      { hold_no: 3, sf: 1.44, cargo: 'SFM' },
      { hold_no: 4, sf: 1.226, cargo: 'WHEAT' },
      { hold_no: 5, sf: 1.44, cargo: 'SFM' },
    ]);

    const calc = await new CalculationService(db).calculate(voyage.id);
    const empty98: Record<number, number> = { 1: 2955.285, 2: 1869.54, 3: 3313.836, 4: 2577.54, 5: 3164.723 };
    expect(calc.holds.map((h) => h.hold_no)).toEqual([1, 2, 3, 4, 5]);
    for (const h of calc.holds) {
      expect(h.empty_space_98!, `hold ${h.hold_no}`).toBeCloseTo(empty98[h.hold_no]!, 3);
    }
    expect(calc.totals.on_board).toBeCloseTo(25684.955, 3);
    expect(calc.totals.total_empty_98).toBeCloseTo(13880.924, 3);
  });
});

describe('ReferenceService — the wheat flag of a cargo (FR-19, PROJ-0021/04)', () => {
  let db: NodeDb;
  let ref: ReferenceService;

  beforeEach(async () => {
    db = await openTestDb();
    ref = new ReferenceService(db);
  });

  afterEach(() => db.close());

  it('is set when the cargo is created and changed with a reason; the name alone decides nothing', async () => {
    const wheat = await ref.createCargo({ name: 'ПШЕНИЦА', is_wheat: true });
    const sfm = await ref.createCargo({ name: 'WHEAT BRAN PELLETS' });
    expect([wheat.is_wheat, sfm.is_wheat]).toEqual([1, 0]);

    const edited = await ref.updateCargo(sfm.id, { is_wheat: true }, { reason: 'это пшеница' });
    expect(edited.is_wheat).toBe(1);
    const [row] = await db.select<{ reason: string; new_value: string }>(
      `SELECT reason, new_value FROM audit_log WHERE entity_type = 'cargoes' AND entity_id = ? AND action = 'update'`,
      [sfm.id],
    );
    expect(row!.reason).toBe('это пшеница');
    expect(JSON.parse(row!.new_value).is_wheat).toBe(1);
  });
});
