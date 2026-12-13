/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { __resetForTests, setLang } from '../../i18n';
import { ru } from '../../i18n/ru';
import { CalculationService } from '../../services/CalculationService';
import { CargoLotService } from '../../services/CargoLotService';
import { listLayers } from '../../services/DischargeHistory';
import { HoldParametersService } from '../../services/HoldParametersService';
import { OgvService } from '../../services/OgvService';
import { OperationService } from '../../services/OperationService';
import { ReferenceService } from '../../services/ReferenceService';
import { VoyageService } from '../../services/VoyageService';
import { NOOP_AUTO_BACKUP, openTestDb, seedReferenceData } from '../../services/__tests__/helpers';
import type { NodeDb } from '../../services/db-node';
import type { VoyageData } from '../../shell/VoyageContext';
import { OperationsJournal, reversibleShiftings } from '../layers/OperationsJournal';
import { ShiftDialog } from '../layers/ShiftDialog';
import { CargoesTab, CranesTab } from '../reference/ListTabs';
import { VesselsTab } from '../reference/VesselsTab';

// PROJ-0021/13 on the screens: FR-02 deactivation and deletion on «Справочники», the storno of a
// shifting in the operations journal, the hold form saving the hold and its SF in one batch.

const env = vi.hoisted(() => ({ db: null as unknown as NodeDb, isViewer: false }));
vi.mock('../../db', () => ({ getDb: async () => env.db }));
vi.mock('../../shell/VoyageContext', () => ({ useVoyage: () => ({ isViewer: env.isViewer }) }));
vi.mock('../../shell/navigation', () => ({ useNavigation: () => ({ navigate: () => {} }) }));

describe('reference screen: deactivate and delete (FR-02)', () => {
  let db: NodeDb;
  let ref: ReferenceService;
  beforeEach(async () => {
    setLang('ru');
    db = await openTestDb();
    env.db = db;
    ref = new ReferenceService(db);
  });
  afterEach(() => {
    cleanup();
    __resetForTests();
    env.isViewer = false;
    db.close();
  });

  it('S-22: given a used cargo, when «Удалить» is pressed, then «диалог показывает число ссылок и предлагает „Отключить“ вместо удаления»; without a reason it is refused; with one the row is marked «отключено»', async () => {
    const seed = await seedReferenceData(db, { vesselName: 'NORD STAR', holdNos: [1], cargoName: 'WHEAT' });
    const voyage = await new VoyageService(db, NOOP_AUTO_BACKUP).create({ vessel_id: seed.vesselId, voyage_no: 'NS-1' });
    await new CargoLotService(db).add({
      voyage_id: voyage.id, source_vessel: 'A', cargo_id: seed.cargoId, hold_id: seed.holdIds[0]!, sf: 1.25, planned_tons: 10, loaded_tons: 10,
    });
    const onChanged = vi.fn(async () => {});
    const { rerender } = render(<CargoesTab cargoes={await ref.listCargoes()} onChanged={onChanged} />);

    await userEvent.click(screen.getByTestId('refs-cargo-WHEAT-delete'));
    const text = await screen.findByTestId('refs-cargo-WHEAT-dialog-text');
    await waitFor(() => expect(text).toHaveTextContent(ru['refs.life.delete.in_use'].replace('{count}', '2')));
    expect(screen.getByTestId('refs-cargo-WHEAT-dialog-confirm')).toHaveTextContent(ru['refs.life.deactivate']);
    await userEvent.click(screen.getByTestId('refs-cargo-WHEAT-dialog-confirm'));
    expect(screen.getByTestId('refs-cargo-WHEAT-dialog-error')).toHaveTextContent(ru['error.correction.reason_required']);
    await userEvent.type(screen.getByTestId('refs-cargo-WHEAT-dialog-reason'), 'груз больше не возим');
    await userEvent.click(screen.getByTestId('refs-cargo-WHEAT-dialog-confirm'));
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));

    const cargoes = await ref.listCargoes();
    expect(cargoes.map((c) => [c.name, c.active])).toEqual([['WHEAT', 0]]);
    rerender(<CargoesTab cargoes={cargoes} onChanged={onChanged} />);
    expect(screen.getByTestId('refs-inactive')).toHaveTextContent(ru['refs.life.inactive']);
    expect(screen.getByTestId('refs-cargo-WHEAT-activate')).toBeTruthy();
  });

  it('S-22: given CRANE 9 «нигде не использованный», when it is deleted with a reason, then «запись удалена»', async () => {
    const crane = await ref.createCrane({ name: 'CRANE 9' });
    const onChanged = vi.fn(async () => {});
    render(<CranesTab cranes={[crane]} working={[]} onChanged={onChanged} />);
    await userEvent.click(screen.getByTestId('refs-crane-CRANE 9-delete'));
    await waitFor(() => expect(screen.getByTestId('refs-crane-CRANE 9-dialog-text')).toHaveTextContent(ru['refs.life.delete.text']));
    await userEvent.type(screen.getByTestId('refs-crane-CRANE 9-dialog-reason'), 'заведён по ошибке');
    await userEvent.click(screen.getByTestId('refs-crane-CRANE 9-dialog-confirm'));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(await ref.listCranes()).toEqual([]);
  });

  it('S-22: given «наблюдатель», when the cargoes and the cranes are shown, then «кнопок нет»', async () => {
    env.isViewer = true;
    const cargo = await ref.createCargo({ name: 'SFM' });
    const crane = await ref.createCrane({ name: 'CRANE 9' });
    render(
      <>
        <CargoesTab cargoes={[cargo]} onChanged={async () => {}} />
        <CranesTab cranes={[crane]} working={[]} onChanged={async () => {}} />
      </>,
    );
    expect(screen.getByText('SFM')).toBeTruthy();
    expect(screen.getByText('CRANE 9')).toBeTruthy();
    expect(screen.queryByTestId('refs-cargo-SFM-delete')).toBeNull();
    expect(screen.queryByTestId('refs-crane-CRANE 9-delete')).toBeNull();
  });
});

describe('hold form: the hold and its SF on the voyage are one batch (item 5)', () => {
  let db: NodeDb;
  beforeEach(async () => {
    setLang('ru');
    db = await openTestDb();
    env.db = db;
  });
  afterEach(() => {
    cleanup();
    __resetForTests();
    db.close();
  });

  it('S-3: given the hold form of a voyage, when the volume and the SF are changed, then one updateHold call saves both with one reason', async () => {
    const ref = new ReferenceService(db);
    const vessel = await ref.createVessel({ name: 'NORD STAR' });
    const wheat = await ref.createCargo({ name: 'WHEAT' });
    const voyage = await new VoyageService(db, NOOP_AUTO_BACKUP).create({ vessel_id: vessel.id, voyage_no: 'NS-01' });
    const hold = await ref.createHold({ vessel_id: vessel.id, hold_no: 1, volume_m3: 10_000 });
    await new HoldParametersService(db).set({ voyage_id: voyage.id, hold_id: hold.id, cargo_id: wheat.id, sf: 1.25 });
    const data = { voyage, vessel, overview: { holds: {} }, calc: await new CalculationService(db).calculate(voyage.id) } as unknown as VoyageData;
    const update = vi.spyOn(ReferenceService.prototype, 'updateHold');
    const set = vi.spyOn(HoldParametersService.prototype, 'set');
    const onChanged = vi.fn(async () => {});
    render(<VesselsTab vessels={[vessel]} holdsByVessel={{ [vessel.id]: [hold] }} cargoes={[wheat]} voyage={data} onChanged={onChanged} />);

    await userEvent.click(screen.getByTestId('refs-edit-hold-1'));
    await waitFor(() => expect((screen.getByTestId('refs-hold-sf') as HTMLInputElement).value).not.toBe(''));
    await userEvent.clear(screen.getByTestId('refs-eh-volume'));
    await userEvent.type(screen.getByTestId('refs-eh-volume'), '11187.3');
    await userEvent.clear(screen.getByTestId('refs-hold-sf'));
    await userEvent.type(screen.getByTestId('refs-hold-sf'), '1.3');
    await userEvent.type(screen.getByTestId('refs-eh-reason'), 'таблица калибровки');
    await userEvent.click(screen.getByTestId('refs-edit-hold-dialog-submit'));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());

    expect(set).not.toHaveBeenCalled();
    expect(update).toHaveBeenCalledOnce();
    expect(update.mock.calls[0]![2]).toEqual({
      reason: 'таблица калибровки',
      voyage_parameters: { voyage_id: voyage.id, cargo_id: wheat.id, sf: 1.3 },
    });
    expect(await new HoldParametersService(db).get(voyage.id, hold.id)).toMatchObject({ sf: 1.3 });
    expect((await ref.listHolds(vessel.id))[0]!.volume_m3).toBe(11_187.3);
    update.mockRestore();
    set.mockRestore();
  });
});

describe('layers screen: storno of a shifting (item 2)', () => {
  let db: NodeDb;
  beforeEach(async () => {
    setLang('ru');
    db = await openTestDb();
    env.db = db;
  });
  afterEach(() => {
    cleanup();
    __resetForTests();
    db.close();
  });

  it('S-23: given shiftings and a discharge, when the journal of «Слои груза» is shown, then «Сторно» is only at the last shifting of its holds («не последняя операция трюма») and a deactivated hold is no target', async () => {
    const seed = await seedReferenceData(db, { vesselName: 'NORD STAR', holdNos: [1, 2, 3], holdVolumeM3: 10_000 });
    const voyage = await new VoyageService(db, NOOP_AUTO_BACKUP).create({ vessel_id: seed.vesselId, voyage_no: 'NS-1' });
    await new CargoLotService(db).add({
      voyage_id: voyage.id, source_vessel: 'A', cargo_id: seed.cargoId, hold_id: seed.holdIds[0]!, sf: 1.25, planned_tons: 1000, loaded_tons: 1000,
    });
    const ops = new OperationService(db);
    const shift = (from: number, to: number, tons: number) =>
      ops.shift({ voyage_id: voyage.id, source_hold_id: seed.holdIds[from - 1]!, target_hold_id: seed.holdIds[to - 1]!, tons, event_date: '2026-05-02' });
    const first = await shift(1, 2, 300);
    const second = await shift(1, 3, 100);
    await new OgvService(db).discharge({ voyage_id: voyage.id, hold_id: seed.holdIds[2]!, tons: 10, event_date: '2026-05-03' });

    const history = await ops.history(voyage.id);
    // Hold 1 moved again after the first shifting, hold 3 was discharged after the second.
    expect(reversibleShiftings(history)).toEqual(new Set());
    const onReverse = vi.fn();
    render(<OperationsJournal operations={history} onReverse={onReverse} />);
    expect(screen.queryByTestId(`operation-storno-${first.operation_id}`)).toBeNull();
    expect(screen.queryByTestId(`operation-storno-${second.operation_id}`)).toBeNull();

    cleanup();
    const [lastDischarge] = await db.select<{ id: string }>(`SELECT id FROM operations WHERE type = 'discharge'`);
    await new OgvService(db).reverse(lastDischarge!.id, { reason: 'r' });
    render(<OperationsJournal operations={await ops.history(voyage.id)} onReverse={onReverse} />);
    expect(screen.queryByTestId(`operation-storno-${first.operation_id}`)).toBeNull();
    await userEvent.click(screen.getByTestId(`operation-storno-${second.operation_id}`));
    expect(onReverse).toHaveBeenCalledWith(expect.objectContaining({ id: second.operation_id, type: 'shifting' }));

    cleanup();
    render(<OperationsJournal operations={await ops.history(voyage.id)} />);
    expect(screen.queryByTestId(`operation-storno-${second.operation_id}`)).toBeNull();

    cleanup();
    render(
      <ShiftDialog
        voyage_id={voyage.id}
        holds={(await new CalculationService(db).calculate(voyage.id)).holds}
        layers={await listLayers(db, voyage.id)}
        inactiveHoldIds={new Set([seed.holdIds[2]!])}
        defaultDate="2026-05-04"
        onShift={async () => {}}
        onClose={() => {}}
      />,
    );
    const targets = within(screen.getByTestId('shift-target')).getAllByRole('option').map((o) => o.textContent);
    expect(targets.some((label) => label?.includes('№3'))).toBe(false);
  });
});
