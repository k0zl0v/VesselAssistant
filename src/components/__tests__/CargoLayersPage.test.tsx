/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { LayerStacks } from '../layers/LayerStacks';
import { LayersInspector } from '../layers/LayersInspector';
import { buildHistory, buildSources, buildStacks } from '../layers/model';
import { MINUS, formatTons as fmt } from '../../calc/round';
import { CalculationService } from '../../services/CalculationService';
import { CargoLotService } from '../../services/CargoLotService';
import { listDischargeHistory, listLayers } from '../../services/DischargeHistory';
import { OgvService } from '../../services/OgvService';
import { VoyageService } from '../../services/VoyageService';
import { NOOP_AUTO_BACKUP, openTestDb, seedReferenceData } from '../../services/__tests__/helpers';
import type { NodeDb } from '../../services/db-node';

// toHaveTextContent collapses whitespace, U+202F included.
const formatTons = (x: number): string => fmt(x).replace(/\s/g, ' ');

/**
 * Hold 1: ALISA V 2000 t, then VLADIMIR 1000 t on top. Hold 2: VLADIMIR 1500 t.
 * Discharge 1: 600 t from hold 1 (VLADIMIR 1000 → 400). Discharge 2: 700 t from hold 1
 * closes VLADIMIR (−400) and takes 300 t from ALISA V (2000 → 1700).
 */
async function seed(db: NodeDb): Promise<string> {
  const vesselId = crypto.randomUUID();
  await db.execute(`INSERT INTO vessels (id, name) VALUES (?, 'NORD STAR')`, [vesselId]);
  const sfm = crypto.randomUUID();
  await db.execute(`INSERT INTO cargoes (id, name) VALUES (?, 'SFM')`, [sfm]);
  const voyage = await new VoyageService(db, NOOP_AUTO_BACKUP).create({ vessel_id: vesselId, voyage_no: 'NS-01' });
  const holds = [crypto.randomUUID(), crypto.randomUUID()];
  for (const [i, id] of holds.entries()) {
    await db.execute(`INSERT INTO holds (id, vessel_id, hold_no, volume_m3) VALUES (?, ?, ?, 10000)`, [id, vesselId, i + 1]);
  }
  const lots = new CargoLotService(db);
  const add = (hold_id: string, source_vessel: string, tons: number) =>
    lots.add({ voyage_id: voyage.id, hold_id, cargo_id: sfm, source_vessel, sf: 1.44, planned_tons: tons, loaded_tons: tons });
  await add(holds[0]!, 'ALISA V', 2000);
  await add(holds[0]!, 'VLADIMIR', 1000);
  await add(holds[1]!, 'VLADIMIR', 1500);
  const ogv = new OgvService(db);
  await ogv.discharge({ voyage_id: voyage.id, hold_id: holds[0]!, tons: 600, event_date: '2026-09-24' });
  await ogv.discharge({ voyage_id: voyage.id, hold_id: holds[0]!, tons: 700, event_date: '2026-09-25' });
  return voyage.id;
}

async function loadView(db: NodeDb, voyageId: string) {
  const [calc, layers, available, ops] = await Promise.all([
    new CalculationService(db).calculate(voyageId),
    listLayers(db, voyageId),
    new OgvService(db).availableBySource(voyageId),
    listDischargeHistory(db, voyageId),
  ]);
  return {
    calc,
    stacks: buildStacks(calc.holds, layers),
    sources: buildSources(available, layers),
    history: buildHistory(ops),
  };
}

describe('Cargo layers screen (LIFO stacks, FR-18 remains, discharge history)', () => {
  let db: NodeDb;
  let voyageId: string;

  beforeEach(async () => {
    db = await openTestDb();
    voyageId = await seed(db);
  });

  afterEach(() => {
    cleanup();
    db.close();
  });

  it('stacks each hold top layer first and marks the next layer LIFO writes off', async () => {
    const { stacks } = await loadView(db, voyageId);
    render(<LayerStacks stacks={stacks} cargoNames={['SFM']} selectedHoldId={null} onSelectHold={() => {}} />);

    const hold1 = screen.getByTestId('layers-hold-1');
    const blocks = within(hold1).getAllByTestId(/^layer-1-/);
    expect(blocks.map((b) => b.dataset.testid)).toEqual(['layer-1-2', 'layer-1-1']);

    // VLADIMIR is written off, so ALISA V below it is now the top.
    const closed = screen.getByTestId('layer-1-2');
    expect(closed).toHaveTextContent('VLADIMIR');
    expect(closed).toHaveTextContent('layer closed');
    expect(closed).not.toHaveTextContent('TOP');
    const top = screen.getByTestId('layer-1-1');
    expect(top).toHaveTextContent('LAYER 1 · TOP');
    expect(top).toHaveTextContent('ALISA V');
    expect(top).toHaveTextContent('SFM');
    expect(top).toHaveTextContent(`${formatTons(1700)} t`);

    expect(within(hold1).getByText(formatTons(1700))).toBeInTheDocument();
  });

  it('draws every hold on one tonnage scale', async () => {
    const { stacks } = await loadView(db, voyageId);
    const [h1, h2] = stacks;
    const alisa = h1!.layers.find((l) => l.source_vessel === 'ALISA V')!;
    const vladimir2 = h2!.layers[0]!;
    expect(alisa.heightPct / vladimir2.heightPct).toBeCloseTo(2000 / 1500, 6);
    expect(h1!.capPct).toBeCloseTo(h2!.capPct!, 6);
    expect(alisa.solidPct).toBeCloseTo(85, 6);
  });

  it('offers no way to pick a lower layer — only whole holds are selectable', async () => {
    const { stacks } = await loadView(db, voyageId);
    const picked: string[] = [];
    render(<LayerStacks stacks={stacks} cargoNames={['SFM']} selectedHoldId={null} onSelectHold={(id) => picked.push(id)} />);
    for (const block of screen.getAllByTestId(/^layer-\d+-\d+$/)) {
      expect(within(block).queryAllByRole('button')).toHaveLength(0);
    }
    expect(screen.queryAllByRole('combobox')).toHaveLength(0);
    expect(screen.queryAllByRole('radio')).toHaveLength(0);
    screen.getByTestId('layers-hold-select-2').click();
    expect(picked).toEqual([stacks[1]!.hold_id]);
  });

  it('shows remains by source vessel and what each discharge closed', async () => {
    const { calc, sources, history } = await loadView(db, voyageId);
    render(<LayersInspector sources={sources} onBoard={calc.totals.on_board} history={history} />);

    expect(screen.getByTestId('layers-source-ALISA V')).toHaveTextContent(`${formatTons(1700)} t`);
    const vladimir = screen.getByTestId('layers-source-VLADIMIR');
    expect(vladimir).toHaveTextContent(`${formatTons(1500)} t`);
    expect(vladimir).toHaveTextContent('holds №2 · written off in №1');
    expect(screen.getByTestId('layers-on-board')).toHaveTextContent(`${formatTons(3200)} t`);

    // Newest first; the older discharge left 400 t in VLADIMIR, the newer one closed it.
    const newer = screen.getByTestId('layers-op-2');
    expect(newer).toHaveTextContent('OGV-0002');
    expect(newer).toHaveTextContent('25.09.2026');
    expect(newer).toHaveTextContent('layer closed');
    expect(newer).toHaveTextContent(`remain ${formatTons(1700)}`);
    const older = screen.getByTestId('layers-op-1');
    expect(older).toHaveTextContent(`remain ${formatTons(400)}`);
    expect(older).not.toHaveTextContent('layer closed');
  });
});

describe('S-6: cargo origin report on the layers screen (end of S-5)', () => {
  let db: NodeDb;
  let voyageId: string;

  /** End of S-5: DIANA MARIA 1600 t (№ 1), VELES 1200 t (№ 2) on top, then discharges of 500 t and 900 t. */
  beforeEach(async () => {
    db = await openTestDb();
    const seeded = await seedReferenceData(db, { vesselName: 'NORD STAR', holdNos: [1], cargoName: 'WHEAT' });
    voyageId = (await new VoyageService(db, NOOP_AUTO_BACKUP).create({ vessel_id: seeded.vesselId, voyage_no: 'NS-S6' })).id;
    const lots = new CargoLotService(db);
    for (const [source_vessel, tons] of [['DIANA MARIA', 1600], ['VELES', 1200]] as const) {
      await lots.add({
        voyage_id: voyageId, hold_id: seeded.holdIds[0]!, cargo_id: seeded.cargoId, source_vessel,
        protein_percent: 12.5, sf: 1.25, planned_tons: tons, loaded_tons: tons,
      });
    }
    const ogv = new OgvService(db);
    await ogv.discharge({ voyage_id: voyageId, hold_id: seeded.holdIds[0]!, tons: 500, event_date: '2026-05-01' });
    await ogv.discharge({ voyage_id: voyageId, hold_id: seeded.holdIds[0]!, tons: 900, event_date: '2026-05-02' });
  });

  afterEach(() => {
    cleanup();
    db.close();
  });

  /** «VELES −700.000» pairs of one history entry, in the order shown. */
  const writeOffs = (testId: string): (string | null | undefined)[][] =>
    Array.from(screen.getByTestId(testId).querySelectorAll('.layers-alloc')).map((row) => [
      row.querySelector('.layers-alloc-vessel')?.textContent,
      row.querySelector('.layers-alloc-tons')?.textContent,
    ]);

  it('S-6: remains by source — DIANA MARIA 1400.000 and VELES 0.000, adding up to the hold remainder', async () => {
    const { calc, sources } = await loadView(db, voyageId);

    // VELES is written off everywhere: it stays in the report at zero instead of dropping out of it.
    expect(sources.map((s) => [s.source_vessel, s.remaining_tons, s.hold_nos, s.written_off_hold_nos])).toEqual([
      ['DIANA MARIA', 1400, [1], []],
      ['VELES', 0, [], [1]],
    ]);
    const hold = calc.holds.find((h) => h.hold_no === 1)!;
    expect(hold.remain_tons).toBeCloseTo(1400, 3);
    expect(sources.reduce((s, x) => s + x.remaining_tons, 0)).toBeCloseTo(hold.remain_tons, 3);

    render(<LayersInspector sources={sources} onBoard={calc.totals.on_board} history={[]} />);
    expect(screen.getByTestId('layers-source-DIANA MARIA')).toHaveTextContent(`DIANA MARIA${formatTons(1400)} t`);
    expect(screen.getByTestId('layers-source-VELES')).toHaveTextContent(/^VELES\s?0\.000 t/);
    expect(screen.getByTestId('layers-on-board')).toHaveTextContent(`${formatTons(1400)} t`);
  });

  it('S-6: write-offs — operation 1: VELES 500.000; operation 2: VELES 700.000, DIANA MARIA 200.000', async () => {
    const { calc, sources, history } = await loadView(db, voyageId);
    render(<LayersInspector sources={sources} onBoard={calc.totals.on_board} history={history} />);

    expect(screen.getByTestId('layers-op-1')).toHaveTextContent('01.05.2026');
    expect(writeOffs('layers-op-1')).toEqual([['VELES', `${MINUS}500.000`]]);
    expect(screen.getByTestId('layers-op-2')).toHaveTextContent('02.05.2026');
    expect(writeOffs('layers-op-2')).toEqual([
      ['VELES', `${MINUS}700.000`],
      ['DIANA MARIA', `${MINUS}200.000`],
    ]);
  });

  it('S-6: the hold stack has one layer with cargo left — DIANA MARIA 1400.000; VELES is closed', async () => {
    const { stacks } = await loadView(db, voyageId);
    render(<LayerStacks stacks={stacks} cargoNames={['WHEAT']} selectedHoldId={null} onSelectHold={() => {}} />);

    expect(stacks[0]!.layers.filter((l) => !l.depleted).map((l) => [l.source_vessel, l.remaining_tons])).toEqual([
      ['DIANA MARIA', 1400],
    ]);
    const blocks = within(screen.getByTestId('layers-hold-1')).getAllByTestId(/^layer-1-/);
    expect(blocks.map((b) => b.dataset.testid)).toEqual(['layer-1-2', 'layer-1-1']);
    expect(screen.getByTestId('layer-1-2')).toHaveTextContent('VELES');
    expect(screen.getByTestId('layer-1-2').className).toContain('depleted');
    const live = screen.getByTestId('layer-1-1');
    expect(live).toHaveTextContent('DIANA MARIA');
    expect(live).toHaveTextContent(`${formatTons(1400)} t`);
    expect(live.className).toContain('top');
    expect(live.className).not.toContain('depleted');
  });
});
