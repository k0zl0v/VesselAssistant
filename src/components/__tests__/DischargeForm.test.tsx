/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DischargeForm } from '../DischargeForm';
import { KAVKAZ_IV_HOLDS } from '../../fixtures/kavkaz-iv';
import { formatTons } from '../../calc/round';
import { __resetForTests, setLang } from '../../i18n';
import { ru } from '../../i18n/ru';
import { CalculationService } from '../../services/CalculationService';
import { CargoLotService } from '../../services/CargoLotService';
import { OgvService } from '../../services/OgvService';
import { OgvVesselService, type OgvHoldView } from '../../services/OgvVesselService';
import type { Crane } from '../../services/ReferenceService';
import { VoyageService } from '../../services/VoyageService';
import { loadVoyageOverview } from '../../services/VoyageOverview';
import { NOOP_AUTO_BACKUP, openTestDb } from '../../services/__tests__/helpers';
import type { NodeDb } from '../../services/db-node';

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-/i;

interface Seeded {
  voyageId: string;
  holdIdByNo: Map<number, string>;
  cargoIds: Record<'SFM' | 'WHEAT', string>;
}

/** End of S-3: NORD STAR, holds 1–5 from Appendix C, one lot per hold, nothing discharged. */
async function seedEndOfS3(db: NodeDb): Promise<Seeded> {
  const vesselId = crypto.randomUUID();
  await db.execute(`INSERT INTO vessels (id, name) VALUES (?, 'NORD STAR')`, [vesselId]);
  const cargoIds = { SFM: crypto.randomUUID(), WHEAT: crypto.randomUUID() };
  for (const [name, id] of Object.entries(cargoIds)) {
    await db.execute(`INSERT INTO cargoes (id, name) VALUES (?, ?)`, [id, name]);
  }
  const voyage = await new VoyageService(db, NOOP_AUTO_BACKUP).create({ vessel_id: vesselId, voyage_no: 'NS-01' });
  const holdIdByNo = new Map<number, string>();
  for (const h of KAVKAZ_IV_HOLDS) {
    const holdId = crypto.randomUUID();
    holdIdByNo.set(h.hold_no, holdId);
    await db.execute(`INSERT INTO holds (id, vessel_id, hold_no, volume_m3) VALUES (?, ?, ?, ?)`, [
      holdId, vesselId, h.hold_no, h.volume_m3,
    ]);
    await new CargoLotService(db).add({
      voyage_id: voyage.id,
      hold_id: holdId,
      cargo_id: cargoIds[h.cargo],
      source_vessel: `BARGE ${h.hold_no}`,
      sf: h.sf,
      planned_tons: h.loaded_tons,
      loaded_tons: h.loaded_tons,
      protein_percent: h.cargo === 'WHEAT' ? 12.5 : null,
    });
  }
  return { voyageId: voyage.id, holdIdByNo, cargoIds };
}

async function renderForm(
  db: NodeDb,
  voyageId: string,
  initialHoldId: string,
  handlers: { onDischarged?: () => Promise<void>; onClose?: () => void } = {},
  extra: { cranes?: Crane[]; ogvHolds?: OgvHoldView[] } = {},
): Promise<void> {
  const calc = await new CalculationService(db).calculate(voyageId);
  const overview = await loadVoyageOverview(db, voyageId);
  const cargoNames = Object.fromEntries(Object.entries(overview.holds).map(([id, s]) => [id, s.cargo_names]));
  render(
    <DischargeForm
      db={db}
      voyage_id={voyageId}
      holds={calc.holds}
      cargoNames={cargoNames}
      initialHoldId={initialHoldId}
      cranes={extra.cranes}
      ogvHolds={extra.ogvHolds}
      onDischarged={handlers.onDischarged ?? (async () => {})}
      onClose={handlers.onClose ?? (() => {})}
    />,
  );
  await screen.findByText(/Доступно в трюме/);
}

const layersOf = (db: NodeDb, holdId: string) =>
  db.select<{ load_sequence: number; remaining_tons: number }>(
    `SELECT load_sequence, remaining_tons FROM cargo_layers WHERE hold_id = ? ORDER BY load_sequence`,
    [holdId],
  );

const insufficient = (holdNo: string, short: string): string =>
  ru['error.ogv.insufficient_cargo'].replace('{hold_no}', holdNo).replace('{short_tons}', short);

describe('DischargeForm (D6 on the UI: a short hold is reported in the interface language)', () => {
  let db: NodeDb;

  beforeEach(async () => {
    db = await openTestDb();
    setLang('ru');
  });

  afterEach(() => {
    cleanup();
    __resetForTests();
    db.close();
  });

  it('given layers of SF 1.226 and 1.5 in hold 2, when the upper one is discharged, then the empty space after it is of the layer left', async () => {
    const { voyageId, holdIdByNo, cargoIds } = await seedEndOfS3(db);
    const holdId = holdIdByNo.get(2)!;
    const before = (await new CalculationService(db).calculate(voyageId)).holds.find((h) => h.hold_no === 2)!.empty_space_98!;
    await new CargoLotService(db).add({
      voyage_id: voyageId, hold_id: holdId, cargo_id: cargoIds.SFM, source_vessel: 'TOP', sf: 1.5, planned_tons: 1000, loaded_tons: 1000,
    });
    const user = userEvent.setup();
    await renderForm(db, voyageId, holdId);
    await user.type(screen.getByTestId('discharge-tons'), '1000');
    expect((await screen.findByTestId('discharge-after-empty-98')).textContent).toContain(formatTons(before));
  });

  it('given layers of SF 1.226 and 1.5 in hold 2, when part of the upper one is discharged, then the space left is a volume, before and after', async () => {
    const { voyageId, holdIdByNo, cargoIds } = await seedEndOfS3(db);
    const holdId = holdIdByNo.get(2)!;
    await new CargoLotService(db).add({
      voyage_id: voyageId, hold_id: holdId, cargo_id: cargoIds.SFM, source_vessel: 'TOP', sf: 1.5, planned_tons: 1000, loaded_tons: 1000,
    });
    const free = (await new CalculationService(db).calculate(voyageId)).holds.find((h) => h.hold_no === 2)!.free_volume_98_m3;
    const user = userEvent.setup();
    await renderForm(db, voyageId, holdId);
    expect(screen.getByTestId('discharge-hold-sf').textContent).toContain('1.226 / 1.500');
    await user.type(screen.getByTestId('discharge-tons'), '400');
    const tile = (await screen.findByTestId('discharge-after-empty-98')).textContent;
    expect(tile).toContain(`${formatTons(free + 600)} м³`);
    expect(tile).toContain(`${formatTons(free)} м³`);
  });

  it('FR-05: given 01:00 of 2 May in the port (UTC+3), when the form opens, then the date offered is 2 May', async () => {
    vi.stubEnv('TZ', 'Europe/Moscow');
    vi.useFakeTimers({ now: new Date('2026-05-01T22:00:00Z'), toFake: ['Date'] });
    try {
      const { voyageId, holdIdByNo } = await seedEndOfS3(db);
      await renderForm(db, voyageId, holdIdByNo.get(2)!);
      expect(screen.getByTestId<HTMLInputElement>('discharge-date').value).toBe('2026-05-02');
    } finally {
      vi.useRealTimers();
      vi.unstubAllEnvs();
    }
  });

  it('given hold 2 emptied in full, when previewed, then the empty space after it is its whole capacity', async () => {
    const { voyageId, holdIdByNo } = await seedEndOfS3(db);
    const user = userEvent.setup();
    await renderForm(db, voyageId, holdIdByNo.get(2)!);
    await user.type(screen.getByTestId('discharge-tons'), '7073');
    expect((await screen.findByTestId('discharge-after-empty-98')).textContent).toContain(formatTons(8942.539967));
  });

  it('4003 t from hold 3 (4002 t aboard) → inline shortage in Russian, submit disabled, layers unchanged', async () => {
    const { voyageId, holdIdByNo } = await seedEndOfS3(db);
    const holdId = holdIdByNo.get(3)!;
    const user = userEvent.setup();
    await renderForm(db, voyageId, holdId);

    await user.type(screen.getByTestId('discharge-tons'), '4003');

    const shortage = await screen.findByTestId('discharge-shortage');
    expect(shortage.textContent).toContain(insufficient('3', '1.000'));
    expect(shortage.textContent).not.toMatch(UUID);
    expect(shortage.textContent).not.toMatch(/Insufficient|Error/);
    expect(screen.getByTestId('discharge-submit')).toBeDisabled();

    expect(await layersOf(db, holdId)).toEqual([{ load_sequence: 1, remaining_tons: 4002 }]);
    expect(await db.select(`SELECT id FROM operations WHERE type = 'discharge'`)).toEqual([]);
  });

  it('S-4: with hold 3 picked the dialog shows its cargo SFM and 4 002.000 t; 1177 t previews the write-off down to 2 825.000', async () => {
    const { voyageId, holdIdByNo } = await seedEndOfS3(db);
    const user = userEvent.setup();
    await renderForm(db, voyageId, holdIdByNo.get(3)!);

    const picked = screen.getByTestId('discharge-hold-3');
    expect(picked.textContent).toBe('№3 · SFM');
    expect(picked.getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByTestId('discharge-hold-5').getAttribute('aria-pressed')).toBe('false');
    expect(screen.getByTestId('discharge-available').textContent).toContain('4 002.000');

    await user.type(screen.getByTestId('discharge-tons'), '1177');
    const row = await screen.findByTestId('discharge-preview-row-1');
    expect(row.textContent).toContain('BARGE 3');
    expect(row.querySelector('.discharge-cargo')?.textContent).toBe('SFM');
    expect(row.textContent).toContain('4 002.000');
    expect(row.textContent).toContain('−1 177.000');
    expect(row.textContent).toContain('2 825.000');
    expect(screen.getByTestId('discharge-after-remain').textContent).toContain('2 825.000');
    expect(screen.getByTestId('discharge-submit')).toBeEnabled();
  });

  it('S-4 step 1: the dialog shows the SF of the picked hold (1.440 for hold 3) next to what is aboard', async () => {
    const { voyageId, holdIdByNo } = await seedEndOfS3(db);
    const user = userEvent.setup();
    await renderForm(db, voyageId, holdIdByNo.get(3)!);
    expect(screen.getByTestId('discharge-hold-sf').textContent).toBe(ru['discharge.hold_sf'].replace('{sf}', '1.440'));
    await user.click(screen.getByTestId('discharge-hold-4'));
    await waitFor(() => expect(screen.getByTestId('discharge-hold-sf').textContent).toContain('1.226'));
  });

  it('PROJ-0021/04: tons is the text numeric field (1177,5 with a comma), the time takes 0830 without a colon', async () => {
    const { voyageId, holdIdByNo } = await seedEndOfS3(db);
    const holdId = holdIdByNo.get(3)!;
    const onClose = vi.fn();
    const user = userEvent.setup();
    await renderForm(db, voyageId, holdId, { onClose });

    const tons = screen.getByTestId<HTMLInputElement>('discharge-tons');
    expect(tons.type).toBe('text');
    await user.type(tons, '1177,5');
    expect((await screen.findByTestId('discharge-preview-row-1')).textContent).toContain('−1\u202f177.500');
    const time = screen.getByTestId<HTMLInputElement>('discharge-time');
    expect(time.type).toBe('text');
    await user.type(time, '0830');
    await user.tab();
    expect(time.value).toBe('08:30');
    await user.click(screen.getByTestId('discharge-submit'));
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(await db.select(`SELECT tons, time_from FROM operations WHERE type = 'discharge'`)).toEqual([{ tons: 1177.5, time_from: '08:30' }]);
  });

  it('S-4: SF and cargo are not editable — the dialog has no control for either, and a discharge leaves both as they were', async () => {
    const { voyageId, holdIdByNo } = await seedEndOfS3(db);
    const holdId = holdIdByNo.get(3)!;
    const holdParams = () =>
      db.select<{ sf: number; cargo: string }>(
        `SELECT p.sf, c.name AS cargo FROM hold_cargo_parameters p JOIN cargoes c ON c.id = p.cargo_id
          WHERE p.voyage_id = ? AND p.hold_id = ?`,
        [voyageId, holdId],
      );
    const lots = () =>
      db.select<{ sf: number; cargo: string }>(
        `SELECT l.sf, c.name AS cargo FROM cargo_lots l JOIN cargoes c ON c.id = l.cargo_id WHERE l.hold_id = ?`,
        [holdId],
      );
    const onClose = vi.fn();
    const user = userEvent.setup();
    await renderForm(db, voyageId, holdId, { onClose });

    // Everything the operator can type into or choose from: tons, date, time, note. Nothing for SF or cargo.
    const controls = Array.from(
      screen.getByTestId('discharge-dialog').querySelectorAll<HTMLElement>('input, select, textarea'),
    ).map((el) => el.dataset.testid);
    expect(controls).toEqual(['discharge-tons', 'discharge-date', 'discharge-time', 'discharge-description']);
    // The cargo is a label on the hold picker and on the layer, not a field.
    expect(screen.getByTestId('discharge-hold-3').tagName).toBe('BUTTON');

    await user.type(screen.getByTestId('discharge-tons'), '1177');
    await screen.findByTestId('discharge-preview-row-1');
    expect(screen.getByTestId('discharge-preview-row-1').querySelector('input, select, textarea')).toBeNull();
    await user.click(screen.getByTestId('discharge-submit'));
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());

    expect(await layersOf(db, holdId)).toEqual([{ load_sequence: 1, remaining_tons: 2825 }]);
    expect(await holdParams()).toEqual([{ sf: 1.44, cargo: 'SFM' }]);
    expect(await lots()).toEqual([{ sf: 1.44, cargo: 'SFM' }]);
  });

  it('the hold shrinks between preview and submit → the service error in Russian, nothing written', async () => {
    const { voyageId, holdIdByNo } = await seedEndOfS3(db);
    const holdId = holdIdByNo.get(3)!;
    const onClose = vi.fn();
    const user = userEvent.setup();
    await renderForm(db, voyageId, holdId, { onClose });

    await user.type(screen.getByTestId('discharge-tons'), '4002');
    await screen.findByTestId('discharge-preview-row-1');
    // Another operation takes 1 t while the dialog still shows the old stack.
    await new OgvService(db).discharge({ voyage_id: voyageId, hold_id: holdId, tons: 1, event_date: '2026-09-27' });
    await user.click(screen.getByTestId('discharge-submit'));

    const error = await screen.findByTestId('discharge-error');
    expect(error.textContent).toBe(insufficient('3', '1.000'));
    expect(error.textContent).not.toMatch(UUID);
    expect(onClose).not.toHaveBeenCalled();
    expect(await layersOf(db, holdId)).toEqual([{ load_sequence: 1, remaining_tons: 4001 }]);
    expect(await db.select(`SELECT id FROM operations WHERE type = 'discharge'`)).toHaveLength(1);
  });

  it('previews LIFO top-down as a dry run, then writes exactly that on submit', async () => {
    const { voyageId, holdIdByNo, cargoIds } = await seedEndOfS3(db);
    const holdId = holdIdByNo.get(3)!;
    const lots = new CargoLotService(db);
    for (const [vessel, tons] of [['VLADIMIR', 300], ['YEKATERINA', 23]] as const) {
      await lots.add({
        voyage_id: voyageId, hold_id: holdId, cargo_id: cargoIds.SFM, source_vessel: vessel,
        sf: 1.44, planned_tons: tons, loaded_tons: tons, protein_percent: null,
      });
    }
    const onDischarged = vi.fn(async () => {});
    const onClose = vi.fn();
    const user = userEvent.setup();
    await renderForm(db, voyageId, holdId, { onDischarged, onClose });

    expect(screen.getByTestId('discharge-available').textContent).toBe('Доступно в трюме: 4\u202f325.000 т в 3 слоях');
    await user.type(screen.getByTestId('discharge-tons'), '500');

    const top = await screen.findByTestId('discharge-preview-row-3');
    expect(top.textContent).toContain('YEKATERINA');
    expect(top.textContent).toContain('−23.000');
    expect(top.textContent).toContain(ru['discharge.layer.closed']);
    expect(screen.getByTestId('discharge-preview-row-2').textContent).toContain('−300.000');
    const bottom = screen.getByTestId('discharge-preview-row-1');
    expect(bottom.textContent).toContain('−177.000');
    expect(bottom.textContent).toContain('3\u202f825.000');
    expect(screen.getByTestId('discharge-preview').textContent).toContain('сверху вниз · 3 слоя затронуто');
    expect(screen.getByTestId('discharge-after-layers').textContent).toContain('1');

    // The preview wrote nothing.
    expect((await layersOf(db, holdId)).map((l) => l.remaining_tons)).toEqual([4002, 300, 23]);

    await user.click(screen.getByTestId('discharge-submit'));
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(onDischarged).toHaveBeenCalledOnce();
    expect((await layersOf(db, holdId)).map((l) => l.remaining_tons)).toEqual([3825, 0, 0]);
  });

  describe('crane and OGV hold', () => {
    async function withCraneAndOgv(voyageId: string): Promise<{ cranes: Crane[]; ogvHolds: OgvHoldView[] }> {
      const cranes: Crane[] = [
        { id: crypto.randomUUID(), name: 'CRANE # 1', notes: null, active: 1 },
        { id: crypto.randomUUID(), name: 'CRANE # 2', notes: null, active: 1 },
      ];
      for (const c of cranes) await db.execute(`INSERT INTO cranes (id, name) VALUES (?, ?)`, [c.id, c.name]);
      await db.execute(
        `INSERT INTO crane_working_coefficients (id, crane_id, mode, coefficient, valid_from) VALUES (?, ?, 'from_own', 1.06, '2026-01-01')`,
        [crypto.randomUUID(), cranes[0]!.id],
      );
      const ogv = new OgvVesselService(db);
      await ogv.create({
        voyage_id: voyageId,
        name: 'AAI PRELUDE',
        holds: [{ hold_no: 2, planned_tons: 10869 }, { hold_no: 5, planned_tons: 8324 }],
      });
      return { cranes, ogvHolds: (await ogv.summary(voyageId))!.holds };
    }

    it('1177 t by scale with crane 1 (k 1.060) → corrected 1 110.377 live; LIFO and remains take the scale weight', async () => {
      const { voyageId, holdIdByNo } = await seedEndOfS3(db);
      const holdId = holdIdByNo.get(3)!;
      const extra = await withCraneAndOgv(voyageId);
      const onClose = vi.fn();
      const user = userEvent.setup();
      await renderForm(db, voyageId, holdId, { onClose }, extra);

      // Default target: the OGV hold with the most left to load (№2).
      expect((screen.getByTestId('discharge-ogv-hold') as HTMLSelectElement).selectedOptions[0]!.textContent).toBe(
        '№2 · осталось 10\u202f869.000',
      );
      await user.type(screen.getByTestId('discharge-tons'), '1177');
      await waitFor(() => expect(screen.getByTestId('discharge-coef')).toHaveProperty('value', '1.060'));
      expect(screen.getByTestId('discharge-corrected').textContent).toBe('1\u202f110.377т');
      expect(screen.getByTestId('discharge-crane').textContent).toContain('1\u202f177.000');
      expect(screen.getByTestId('discharge-after-remain').textContent).toContain('2\u202f825.000');
      expect(screen.getByTestId('discharge-after-ogv-hold').textContent).toContain('1\u202f177.000');
      expect(screen.getByTestId('discharge-after-ogv-hold').textContent).toContain('осталось 9\u202f692.000');

      await user.click(screen.getByTestId('discharge-submit'));
      await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
      expect(await layersOf(db, holdId)).toEqual([{ load_sequence: 1, remaining_tons: 2825 }]);
      const [shift] = await db.select<{ scale_tons: number; coefficient: number; corrected_tons: number }>(
        `SELECT scale_tons, coefficient, corrected_tons FROM crane_shift_records`,
      );
      expect(shift!.scale_tons).toBe(1177);
      expect(shift!.coefficient).toBe(1.06);
      expect(Math.round(shift!.corrected_tons * 1000) / 1000).toBe(1110.377);
      const receipts = await db.select<{ tons: number; hold_no: number }>(
        `SELECT r.tons, h.hold_no FROM ogv_receipts r JOIN ogv_holds h ON h.id = r.ogv_hold_id`,
      );
      expect(receipts).toEqual([{ tons: 1177, hold_no: 2 }]);
    });

    it('no working coefficient for the mode → the reason in Russian, submit blocked until «Без крана»', async () => {
      const { voyageId, holdIdByNo } = await seedEndOfS3(db);
      const extra = await withCraneAndOgv(voyageId);
      const user = userEvent.setup();
      await renderForm(db, voyageId, holdIdByNo.get(5)!, {}, extra);

      await user.type(screen.getByTestId('discharge-tons'), '824');
      await user.selectOptions(screen.getByTestId('discharge-crane-select'), extra.cranes[1]!.id);
      const error = await screen.findByTestId('discharge-crane-error');
      expect(error.textContent).toContain('нет рабочего коэффициента');
      expect(error.textContent).not.toMatch(UUID);
      expect(screen.getByTestId('discharge-submit')).toBeDisabled();

      await user.selectOptions(screen.getByTestId('discharge-crane-select'), '');
      expect(screen.getByTestId('discharge-submit')).toBeEnabled();
      expect(screen.queryByTestId('discharge-corrected')).toBeNull();
    });
  });
});
