/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { __resetForTests, setLang } from '../../i18n';
import { ru } from '../../i18n/ru';
import { CalculationService } from '../../services/CalculationService';
import { CargoLotService } from '../../services/CargoLotService';
import { listLayers } from '../../services/DischargeHistory';
import { OperationService } from '../../services/OperationService';
import { PortService } from '../../services/PortService';
import { SofEventTypeService } from '../../services/SofEventTypeService';
import { VoyageService } from '../../services/VoyageService';
import { NOOP_AUTO_BACKUP, openTestDb, seedReferenceData } from '../../services/__tests__/helpers';
import type { NodeDb } from '../../services/db-node';
import { OperationsJournal } from '../layers/OperationsJournal';
import { ShiftDialog } from '../layers/ShiftDialog';
import { PortsTab } from '../reference/PortsTab';
import { SofTypesTab } from '../reference/SofTypesTab';

const env = vi.hoisted(() => ({ db: null as unknown as NodeDb }));
vi.mock('../../db', () => ({ getDb: async () => env.db }));
vi.mock('../../shell/VoyageContext', () => ({ useVoyage: () => ({ isViewer: false }) }));

describe('reference screen: ports with a zone, typical SOF events (FR-02, NFR-13)', () => {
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

  it('a new port is offered this computer’s zone; an edit changes the zone with a reason', async () => {
    const onChanged = vi.fn(async () => {});
    const { rerender } = render(<PortsTab ports={[]} onChanged={onChanged} />);
    await userEvent.click(screen.getByTestId('refs-ports-add'));
    expect((screen.getByTestId('refs-np-zone') as HTMLInputElement).value).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone);
    await userEvent.type(screen.getByTestId('refs-np-name'), 'KAVKAZ');
    await userEvent.clear(screen.getByTestId('refs-np-zone'));
    await userEvent.type(screen.getByTestId('refs-np-zone'), 'MSK+3');
    await userEvent.click(screen.getByTestId('refs-port-dialog-submit'));
    expect(screen.getByTestId('refs-port-dialog-error')).toHaveTextContent(ru['refs.ports.error.zone']);
    await userEvent.clear(screen.getByTestId('refs-np-zone'));
    await userEvent.type(screen.getByTestId('refs-np-zone'), 'Europe/Moscow');
    await userEvent.click(screen.getByTestId('refs-port-dialog-submit'));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());

    const ports = await new PortService(db).list();
    expect(ports.map((p) => [p.name, p.time_zone])).toEqual([['KAVKAZ', 'Europe/Moscow']]);
    rerender(<PortsTab ports={ports} onChanged={onChanged} />);
    expect(within(screen.getByTestId('refs-port-KAVKAZ')).getByTestId('refs-port-zone')).toHaveTextContent('Europe/Moscow');
    await userEvent.click(screen.getByTestId('refs-edit-port-KAVKAZ'));
    await userEvent.clear(screen.getByTestId('refs-np-zone'));
    await userEvent.type(screen.getByTestId('refs-np-zone'), 'Europe/Istanbul');
    await userEvent.click(screen.getByTestId('refs-edit-port-dialog-submit'));
    expect(screen.getByTestId('refs-edit-port-dialog-error')).toHaveTextContent(ru['error.correction.reason_required']);
    await userEvent.type(screen.getByTestId('refs-ep-reason'), 'порт на другом берегу');
    await userEvent.click(screen.getByTestId('refs-edit-port-dialog-submit'));
    await waitFor(async () => expect((await new PortService(db).list())[0]!.time_zone).toBe('Europe/Istanbul'));
  });

  it('typical SOF events: built-in ones in the interface language, an own one added, one switched off with a reason', async () => {
    const service = new SofEventTypeService(db);
    const onChanged = vi.fn(async () => {});
    const { rerender } = render(<SofTypesTab types={await service.list({ includeInactive: true })} onChanged={onChanged} />);
    expect(screen.getByTestId('refs-sof-type-weather')).toHaveTextContent(ru['sof.category.weather']);

    await userEvent.click(screen.getByTestId('refs-sof-types-add'));
    await userEvent.type(screen.getByTestId('refs-st-name'), 'Зачистка трюмов');
    await userEvent.type(screen.getByTestId('refs-st-description'), 'Трюмы зачищены');
    await userEvent.click(screen.getByTestId('refs-sof-type-dialog-submit'));
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));

    rerender(<SofTypesTab types={await service.list({ includeInactive: true })} onChanged={onChanged} />);
    await userEvent.click(screen.getByTestId('refs-edit-sof-type-weather'));
    await userEvent.click(screen.getByTestId('refs-st-active'));
    await userEvent.type(screen.getByTestId('refs-st-reason'), 'не ведём');
    await userEvent.click(screen.getByTestId('refs-edit-sof-type-dialog-submit'));
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(2));
    const active = await service.list();
    expect(active.map((ty) => ty.name)).toContain('Зачистка трюмов');
    expect(active.some((ty) => ty.key === 'weather')).toBe(false);
  });
});

describe('layers screen: shifting and the operations journal (FR-04)', () => {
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

  it('the shifting dialog previews the LIFO parts and moves the tons; the journal lists loading and shifting', async () => {
    const ref = await seedReferenceData(db, { vesselName: 'NORD STAR', holdNos: [1, 2], holdVolumeM3: 10_000 });
    const voyage = await new VoyageService(db, NOOP_AUTO_BACKUP).create({ vessel_id: ref.vesselId, voyage_no: 'NS-1' });
    const lots = new CargoLotService(db);
    for (const [source_vessel, tons] of [['DIANA MARIA', 1600], ['VELES', 1200]] as const) {
      await lots.add({ voyage_id: voyage.id, hold_id: ref.holdIds[0]!, cargo_id: ref.cargoId, source_vessel, sf: 1.25, planned_tons: tons, loaded_tons: tons, loaded_at: '2026-05-01T08:00:00Z' });
    }
    const calc = await new CalculationService(db).calculate(voyage.id);
    const ops = new OperationService(db);
    const onClose = vi.fn();
    render(
      <ShiftDialog
        voyage_id={voyage.id}
        holds={calc.holds}
        layers={await listLayers(db, voyage.id)}
        defaultDate="2026-05-02"
        onShift={(input) => ops.shift(input).then(() => undefined)}
        onClose={onClose}
      />,
    );
    await userEvent.type(screen.getByTestId('shift-tons'), '1500');
    expect(screen.getByTestId('shift-preview')).toHaveTextContent(/VELES 1\s200\.000, DIANA MARIA 300\.000/);
    await userEvent.click(screen.getByTestId('shift-submit'));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    const after = await new CalculationService(db).calculate(voyage.id);
    expect(after.holds.map((h) => h.remain_tons)).toEqual([1300, 1500]);

    cleanup();
    render(<OperationsJournal operations={await ops.history(voyage.id)} />);
    expect(screen.getAllByTestId('operation-loading')).toHaveLength(2);
    expect(screen.getByTestId('operation-shifting')).toHaveTextContent('№1 → №2');
    expect(screen.getByTestId('operation-shifting')).toHaveTextContent(ru['opsj.type.shifting']);
  });

  it('an overloaded target asks for the confirmation and shifts once it is ticked', async () => {
    const ref = await seedReferenceData(db, { vesselName: 'NORD STAR', holdNos: [1, 2], holdVolumeM3: 1250 });
    const voyage = await new VoyageService(db, NOOP_AUTO_BACKUP).create({ vessel_id: ref.vesselId, voyage_no: 'NS-1' });
    const lots = new CargoLotService(db);
    await lots.add({ voyage_id: voyage.id, hold_id: ref.holdIds[0]!, cargo_id: ref.cargoId, source_vessel: 'A', sf: 1.25, planned_tons: 900, loaded_tons: 900 });
    await lots.add({ voyage_id: voyage.id, hold_id: ref.holdIds[1]!, cargo_id: ref.cargoId, source_vessel: 'B', sf: 1.25, planned_tons: 900, loaded_tons: 900 });
    const ops = new OperationService(db);
    const onClose = vi.fn();
    render(
      <ShiftDialog
        voyage_id={voyage.id}
        holds={(await new CalculationService(db).calculate(voyage.id)).holds}
        layers={await listLayers(db, voyage.id)}
        defaultDate="2026-05-02"
        onShift={(input) => ops.shift(input).then(() => undefined)}
        onClose={onClose}
      />,
    );
    await userEvent.type(screen.getByTestId('shift-tons'), '200');
    await userEvent.click(screen.getByTestId('shift-submit'));
    // Hold 2: 1250 × 0.98 / 1.25 = 980 t; 900 + 200 overshoots by 120 t.
    expect(await screen.findByTestId('shift-error')).toHaveTextContent(ru['error.shift.overload'].replace('{hold_no}', '2').replace('{overshoot_tons}', '120.000'));
    await userEvent.click(screen.getByTestId('shift-ack-input'));
    await userEvent.click(screen.getByTestId('shift-submit'));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });
});
