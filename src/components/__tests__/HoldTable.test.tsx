/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { HoldTable } from '../HoldTable';
import { KAVKAZ_IV_HOLDS } from '../../fixtures/kavkaz-iv';
import { __resetForTests, setLang } from '../../i18n';
import { CalculationService } from '../../services/CalculationService';
import { CargoLotService } from '../../services/CargoLotService';
import { VoyageService } from '../../services/VoyageService';
import { loadVoyageOverview } from '../../services/VoyageOverview';
import { NOOP_AUTO_BACKUP, openTestDb } from '../../services/__tests__/helpers';
import type { NodeDb } from '../../services/db-node';
import type { VoyageHoldCalc } from '../../services/CalculationService';

/**
 * `remain_tons < 0` cannot occur through the real service layer (FR-17's guard
 * blocks a discharge past what's loaded) — only a component-level test can
 * construct it directly, bypassing the service layer, to verify FR-08.
 */
const makeHoldCalc = (overrides: Partial<VoyageHoldCalc>): VoyageHoldCalc => ({
  hold_id: crypto.randomUUID(),
  hold_no: 1,
  volume_m3: 5000,
  sf: 1.2,
  sfs: [1.2],
  planned_sf: 1.2,
  fill_percent: 0.98,
  planned_tons: 100,
  loaded_tons: 100,
  remain_to_load_tons: 0,
  discharged_tons: 0,
  shifted_out_tons: 0,
  shifted_in_tons: 0,
  remain_tons: 100,
  used_volume_m3: 0,
  capacity_tons_100: 4000,
  capacity_tons_98: 3920,
  empty_space_100: 3900,
  empty_space_98: 3820,
  empty_volume_percent: 95,
  filled_volume_percent: 5,
  free_volume_m3: 5000,
  free_volume_98_m3: 4900,
  ...overrides,
});

/** End of S-3 (NORD STAR, holds 1–5, one lot each); `holdWithoutSf` adds hold 6 with no lot, hence no SF. */
async function seedEndOfS3(db: NodeDb, opts: { holdWithoutSf: boolean }): Promise<string> {
  const vesselId = crypto.randomUUID();
  await db.execute(`INSERT INTO vessels (id, name) VALUES (?, 'NORD STAR')`, [vesselId]);
  const cargoIds = { SFM: crypto.randomUUID(), WHEAT: crypto.randomUUID() };
  for (const [name, id] of Object.entries(cargoIds)) {
    await db.execute(`INSERT INTO cargoes (id, name) VALUES (?, ?)`, [id, name]);
  }
  const voyage = await new VoyageService(db, NOOP_AUTO_BACKUP).create({ vessel_id: vesselId, voyage_no: 'NS-01' });
  for (const h of KAVKAZ_IV_HOLDS) {
    const holdId = crypto.randomUUID();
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
  if (opts.holdWithoutSf) {
    await db.execute(`INSERT INTO holds (id, vessel_id, hold_no, volume_m3) VALUES (?, ?, 6, 5000)`, [
      crypto.randomUUID(), vesselId,
    ]);
  }
  return voyage.id;
}

describe('HoldTable (S-3: free space per hold for the next barge)', () => {
  let db: NodeDb;

  beforeEach(async () => {
    db = await openTestDb();
  });

  afterEach(() => {
    __resetForTests();
    db.close();
  });

  /** Renders the table as the Load Plan screen does: holds and totals from the calculation, cargo from the overview. */
  async function mount(opts: { holdWithoutSf: boolean } = { holdWithoutSf: true }) {
    const voyageId = await seedEndOfS3(db, opts);
    const calc = await new CalculationService(db).calculate(voyageId);
    const overview = await loadVoyageOverview(db, voyageId);
    render(
      <HoldTable holds={calc.holds} totals={calc.totals} summaries={overview.holds} />,
    );
  }

  const cell = (holdNo: number, name: string): string =>
    within(screen.getByTestId(`hold-row-${holdNo}`)).getByTestId(name).textContent ?? '';
  const totalsCell = (name: string): string =>
    within(screen.getByTestId('hold-totals')).getByTestId(name).textContent ?? '';
  const cargoOf = (holdNo: number): string =>
    screen.getByTestId(`hold-row-${holdNo}`).querySelector('.cargo-tag')?.textContent ?? '';
  /** `'1\u202F869.540'` → 1869.54. */
  const tons = (text: string): number => Number(text.replace(/\u202F/g, ''));

  it('EmptySpace98 for holds 1–5 equals the S-3 values in 0.000 format, thousands grouped with U+202F', async () => {
    await mount();
    expect([1, 2, 3, 4, 5].map((n) => cell(n, 'hold-empty-98'))).toEqual([
      '2\u202F955.285', '1\u202F869.540', '3\u202F313.836', '2\u202F577.540', '3\u202F164.723',
    ]);
    expect([1, 2, 3, 4, 5].map((n) => cell(n, 'hold-remain'))).toEqual([
      '4\u202F082.000', '7\u202F073.000', '4\u202F002.000', '6\u202F365.000', '4\u202F162.955',
    ]);
    expect(cell(2, 'hold-sf')).toBe('1.226');
  });

  it('S-3: the totals row reads on board 25 684.955 and TotalEmpty98 13 880.924', async () => {
    await mount({ holdWithoutSf: false });
    expect(totalsCell('totals-on-board')).toBe('25\u202F684.955');
    expect(totalsCell('totals-loaded')).toBe('25\u202F684.955');
    expect(totalsCell('totals-empty-98')).toBe('13\u202F880.924');
  });

  it('S-3: holds 2 and 4 are shown carrying WHEAT with more than 1500 t free at 98 %, so the 1500 t WHEAT barge fits either', async () => {
    await mount({ holdWithoutSf: false });
    expect([1, 2, 3, 4, 5].map(cargoOf)).toEqual(['SFM', 'WHEAT', 'SFM', 'WHEAT', 'SFM']);
    for (const holdNo of [2, 4]) {
      expect(tons(cell(holdNo, 'hold-empty-98')), `hold ${holdNo}`).toBeGreaterThanOrEqual(1500);
      expect(within(screen.getByTestId(`hold-row-${holdNo}`)).getByTestId('hold-empty-98').className).not.toContain('negative');
    }
    expect([2, 4].map((n) => cell(n, 'hold-empty-98'))).toEqual(['1\u202F869.540', '2\u202F577.540']);
  });

  it('S-3 rejection: under the Russian interface a hold with no SF is marked «не задан SF» and is not calculated', async () => {
    setLang('ru');
    await mount();
    expect(cell(6, 'hold-sf-error')).toBe('не задан SF');
    expect(cell(6, 'hold-sf')).toBe('не задан SF');
    expect(cell(6, 'hold-capacity-98')).toBe('—');
    expect(cell(6, 'hold-empty-98')).toBe('—');
  });

  it('a hold with no SF is marked with the "SF not set" error and gets no capacity or empty space (rendered as "—", excluded from totals)', async () => {
    await mount();
    expect(cell(6, 'hold-sf')).toBe('SF not set');
    expect(cell(6, 'hold-sf-error')).toBe('SF not set');
    expect(screen.getByTestId('hold-sf-error').className).toContain('sf-missing');
    expect(cell(6, 'hold-capacity-98')).toBe('—');
    expect(cell(6, 'hold-empty-98')).toBe('—');
    expect(cell(6, 'hold-remain')).toBe('0.000');
    // Excluded from totals: with hold 6 (5000 m³, empty) in the table the totals are those of holds 1–5.
    expect(totalsCell('totals-on-board')).toBe('25\u202F684.955');
    expect(totalsCell('totals-empty-98')).toBe('13\u202F880.924');
  });

  it('given 1500 t planned and 1200 t loaded in hold 1, when the table is shown, then hold 1 and the totals read 300.000 t left to load', () => {
    setLang('ru');
    render(
      <HoldTable
        holds={[
          makeHoldCalc({ hold_no: 1, planned_tons: 1500, loaded_tons: 1200, remain_to_load_tons: 300 }),
          makeHoldCalc({ hold_no: 2 }),
        ]}
        totals={{ on_board: 1300, total_loaded: 1300, total_remain_to_load: 300, total_discharged: 0, total_empty_100: 0, total_empty_98: 0, mixed_free_100_m3: null, mixed_free_98_m3: null }}
        summaries={{}}
      />,
    );
    expect(cell(1, 'hold-to-load')).toBe('ещё 300.000');
    expect(totalsCell('totals-to-load')).toBe('ещё 300.000');
    // Loaded as planned: nothing to say.
    expect(within(screen.getByTestId('hold-row-2')).queryByTestId('hold-to-load')).toBeNull();
  });

  it('given a hold loaded over its plan, when the table is shown, then the difference is named as over the plan', () => {
    setLang('ru');
    render(
      <HoldTable
        holds={[makeHoldCalc({ planned_tons: 100, loaded_tons: 120, remain_to_load_tons: -20 })]}
        totals={{ on_board: 120, total_loaded: 120, total_remain_to_load: -20, total_discharged: 0, total_empty_100: 0, total_empty_98: 0, mixed_free_100_m3: null, mixed_free_98_m3: null }}
        summaries={{}}
      />,
    );
    expect(cell(1, 'hold-to-load')).toBe('сверх плана 20.000');
    expect(totalsCell('totals-to-load')).toBe('сверх плана 20.000');
  });

  it('FR-08: a negative RemainHold[h] is highlighted with the "negative" class on the remainder cell itself; a non-negative one is not', () => {
    render(
      <HoldTable
        holds={[
          makeHoldCalc({ hold_no: 1, remain_tons: -50 }),
          makeHoldCalc({ hold_no: 2, remain_tons: 100 }),
        ]}
        totals={{ on_board: 50, total_loaded: 200, total_remain_to_load: 0, total_discharged: 0, total_empty_100: 0, total_empty_98: 0, mixed_free_100_m3: null, mixed_free_98_m3: null }}
        summaries={{}}
      />,
    );
    expect(cell(1, 'hold-remain')).toBe('\u2212' + '50.000');
    expect(within(screen.getByTestId('hold-row-1')).getByTestId('hold-remain').className).toContain('negative');
    expect(cell(2, 'hold-remain')).toBe('100.000');
    expect(within(screen.getByTestId('hold-row-2')).getByTestId('hold-remain').className).not.toContain('negative');
  });
});
