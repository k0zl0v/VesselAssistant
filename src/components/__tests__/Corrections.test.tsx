/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { __resetForTests, setLang } from '../../i18n';
import { ru } from '../../i18n/ru';
import { AuditLogService } from '../../services/AuditLogService';
import { CalculationService } from '../../services/CalculationService';
import { CargoLotService } from '../../services/CargoLotService';
import { listDischargeHistory, listLayers } from '../../services/DischargeHistory';
import { OgvService } from '../../services/OgvService';
import { ReferenceService } from '../../services/ReferenceService';
import { SessionService } from '../../services/SessionService';
import { SofService } from '../../services/SofService';
import { VoyageService } from '../../services/VoyageService';
import { NOOP_AUTO_BACKUP, openTestDb, seedReferenceData } from '../../services/__tests__/helpers';
import type { NodeDb } from '../../services/db-node';
import type { VoyageData } from '../../shell/VoyageContext';
import { AddSofEventForm } from '../AddSofEventForm';
import { HoldLotsPanel } from '../corrections/HoldLotsPanel';
import { LotCorrectionDialog } from '../corrections/LotCorrectionDialog';
import { StornoDialog } from '../corrections/StornoDialog';
import { LayersInspector } from '../layers/LayersInspector';
import { buildHistory, buildSources } from '../layers/model';
import { VesselsTab } from '../reference/VesselsTab';
import { SofPanel } from '../SofPanel';

const env = vi.hoisted(() => ({ db: null as unknown as NodeDb, viewer: false }));
vi.mock('../../db', () => ({ getDb: async () => env.db }));
vi.mock('../../shell/VoyageContext', () => ({ useVoyage: () => ({ isViewer: env.viewer }) }));

/** Hold 1 (10 000 m³, SF 1.25): DIANA MARIA 1600 t, VELES 1200 t on top; 500 t discharged off VELES. */
async function seed(db: NodeDb) {
  const ref = await seedReferenceData(db, { vesselName: 'NORD STAR', holdNos: [1, 2], holdVolumeM3: 10_000 });
  const voyage = await new VoyageService(db, NOOP_AUTO_BACKUP).create({ vessel_id: ref.vesselId, voyage_no: 'NS-01' });
  const lots = new CargoLotService(db);
  const add = (source_vessel: string, tons: number) =>
    lots.add({ voyage_id: voyage.id, hold_id: ref.holdIds[0]!, cargo_id: ref.cargoId, source_vessel, sf: 1.25, planned_tons: tons, loaded_tons: tons });
  const diana = await add('DIANA MARIA', 1600);
  const veles = await add('VELES', 1200);
  return { ...ref, voyage, diana, veles };
}

const reasons = async (db: NodeDb, entity_type: string): Promise<(string | null)[]> =>
  (await new AuditLogService(db).list({ entity_type, limit: 100 })).map((a) => a.reason);

describe('storno and corrections on the UI (PROJ-0021/03)', () => {
  let db: NodeDb;

  beforeEach(async () => {
    setLang('ru');
    db = await openTestDb();
    env.db = db;
    env.viewer = false;
  });

  afterEach(() => {
    cleanup();
    __resetForTests();
    db.close();
  });

  it('the hold lots panel locks a lot discharges wrote off and offers correct / storno on the untouched one', async () => {
    const s = await seed(db);
    await new OgvService(db).discharge({ voyage_id: s.voyage.id, hold_id: s.holdIds[0]!, tons: 500, event_date: '2026-05-02' });
    const onCorrect = vi.fn();
    const onReverse = vi.fn();
    render(<HoldLotsPanel holdNo={1} lots={await listLayers(db, s.voyage.id, s.holdIds[0])} onCorrect={onCorrect} onReverse={onReverse} />);

    expect(within(screen.getByTestId('hold-lot-2')).getByTestId('hold-lot-locked')).toHaveTextContent(ru['corr.lots.locked']);
    await userEvent.click(within(screen.getByTestId('hold-lot-1')).getByTestId('hold-lot-storno'));
    expect(onReverse).toHaveBeenCalledWith(expect.objectContaining({ source_vessel: 'DIANA MARIA' }));
    await userEvent.click(within(screen.getByTestId('hold-lot-1')).getByTestId('hold-lot-correct'));
    expect(onCorrect).toHaveBeenCalledWith(expect.objectContaining({ load_sequence: 1 }));
  });

  it('a lot storno needs a reason; with it the lot leaves the stack and the audit keeps the reason', async () => {
    const s = await seed(db);
    const onClose = vi.fn();
    render(
      <StornoDialog
        title="Сторно"
        onConfirm={(reason) => new CargoLotService(db).reverse(s.diana.id, { reason })}
        onClose={onClose}
        testId="lot-storno-dialog"
      >
        text
      </StornoDialog>,
    );

    await userEvent.click(screen.getByTestId('lot-storno-dialog-confirm'));
    expect(screen.getByTestId('lot-storno-dialog-error')).toHaveTextContent(ru['error.correction.reason_required']);
    expect(await listLayers(db, s.voyage.id, s.holdIds[0])).toHaveLength(2);

    await userEvent.type(screen.getByTestId('lot-storno-dialog-reason'), 'партия не с этой баржи');
    await userEvent.click(screen.getByTestId('lot-storno-dialog-confirm'));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect((await listLayers(db, s.voyage.id, s.holdIds[0])).map((l) => l.source_vessel)).toEqual(['VELES']);
    expect(await reasons(db, 'cargo_lots')).toContain('партия не с этой баржи');
  });

  it('corrects the lot tonnage in place; an overload asks for the confirmation first', async () => {
    const s = await seed(db);
    const [, dianaLayer] = await listLayers(db, s.voyage.id, s.holdIds[0]);
    const onClose = vi.fn();
    render(
      <LotCorrectionDialog
        lot={dianaLayer!}
        onSubmit={(patch, opts) => new CargoLotService(db).correct(dianaLayer!.cargo_lot_id, patch, opts).then(() => undefined)}
        onClose={onClose}
      />,
    );
    const loaded = screen.getByTestId('lot-correct-loaded');
    await userEvent.clear(loaded);
    await userEvent.type(loaded, '7000');
    await userEvent.type(screen.getByTestId('lot-correct-reason'), 'опечатка');
    await userEvent.click(screen.getByTestId('lot-correct-submit'));

    // 7 840 t at 98 %, VELES 1200 + 7000 → 360 over.
    expect(await screen.findByTestId('lot-correct-error')).toHaveTextContent('360.000');
    expect(screen.getByTestId('lot-correct-submit')).toBeDisabled();
    await userEvent.click(screen.getByTestId('lot-correct-ack'));
    await userEvent.click(screen.getByTestId('lot-correct-submit'));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    const layers = await listLayers(db, s.voyage.id, s.holdIds[0]);
    expect(layers.map((l) => [l.source_vessel, l.load_sequence, l.remaining_tons])).toEqual([
      ['VELES', 2, 1200],
      ['DIANA MARIA', 1, 7000],
    ]);
  });

  it('the discharge history offers storno on the last discharge of a hold only, and the storno restores the layers', async () => {
    const s = await seed(db);
    const ogv = new OgvService(db);
    await ogv.discharge({ voyage_id: s.voyage.id, hold_id: s.holdIds[0]!, tons: 500, event_date: '2026-05-02' });
    await ogv.discharge({ voyage_id: s.voyage.id, hold_id: s.holdIds[0]!, tons: 900, event_date: '2026-05-02' });
    const [available, layers, ops] = await Promise.all([
      ogv.availableBySource(s.voyage.id),
      listLayers(db, s.voyage.id),
      listDischargeHistory(db, s.voyage.id),
    ]);
    const onReverse = vi.fn();
    render(<LayersInspector sources={buildSources(available, layers)} onBoard={1400} history={buildHistory(ops)} onReverse={onReverse} />);

    const buttons = screen.getAllByTestId('layers-op-storno');
    expect(buttons).toHaveLength(1);
    expect(within(screen.getByTestId('layers-op-2')).getByTestId('layers-op-storno')).toBe(buttons[0]);
    await userEvent.click(buttons[0]!);
    const op = onReverse.mock.calls[0]![0] as { operation_id: string };
    await ogv.reverse(op.operation_id, { reason: 'выгрузка введена дважды' });
    expect((await new CalculationService(db).calculate(s.voyage.id)).holds[0]!.remain_tons).toBe(2300);
  });

  it('a viewer sees no storno in the history', async () => {
    const s = await seed(db);
    await new OgvService(db).discharge({ voyage_id: s.voyage.id, hold_id: s.holdIds[0]!, tons: 500, event_date: '2026-05-02' });
    render(<LayersInspector sources={[]} onBoard={0} history={buildHistory(await listDischargeHistory(db, s.voyage.id))} />);
    expect(screen.queryAllByTestId('layers-op-storno')).toHaveLength(0);
  });
});

describe('reference forms (FR-02, S-3 step 2)', () => {
  let db: NodeDb;

  beforeEach(async () => {
    setLang('ru');
    db = await openTestDb();
    env.db = db;
    env.viewer = false;
  });

  afterEach(() => {
    cleanup();
    __resetForTests();
    db.close();
  });

  async function nordStar() {
    const vessel = await new ReferenceService(db).createVessel({ name: 'NORD STAR' });
    const wheat = await new ReferenceService(db).createCargo({ name: 'WHEAT' });
    const voyage = await new VoyageService(db, NOOP_AUTO_BACKUP).create({ vessel_id: vessel.id, voyage_no: 'NS-01' });
    // The parts of VoyageData the vessel card reads.
    const data = {
      voyage,
      vessel,
      overview: { holds: {} },
      calc: await new CalculationService(db).calculate(voyage.id),
    } as unknown as VoyageData;
    return { vessel, wheat, voyage, data };
  }

  it('S-3: the hold form takes the volume, the cargo and the SF; the voyage calculation gets them before any lot', async () => {
    const { vessel, wheat, voyage, data } = await nordStar();
    const onChanged = vi.fn(async () => {});
    render(<VesselsTab vessels={[vessel]} holdsByVessel={{ [vessel.id]: [] }} cargoes={[wheat]} voyage={data} onChanged={onChanged} />);

    await userEvent.click(screen.getByTestId('refs-add-hold'));
    await userEvent.type(screen.getByTestId('refs-nh-volume'), '11187.3');
    await userEvent.selectOptions(screen.getByTestId('refs-hold-cargo'), wheat.id);
    await userEvent.type(screen.getByTestId('refs-hold-sf'), '1,226');
    await userEvent.click(screen.getByTestId('refs-hold-dialog-submit'));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());

    const [hold] = (await new CalculationService(db).calculate(voyage.id)).holds;
    expect(hold).toMatchObject({ hold_no: 1, volume_m3: 11_187.3, sf: 1.226 });
    expect(hold!.capacity_tons_98).toBeCloseTo((11_187.3 / 1.226) * 0.98, 6);
  });

  it('PROJ-0021/04: typed data in the hold form and in the lot correction is not lost to Escape or a click beside', async () => {
    const { vessel, wheat, data } = await nordStar();
    render(<VesselsTab vessels={[vessel]} holdsByVessel={{ [vessel.id]: [] }} cargoes={[wheat]} voyage={data} onChanged={async () => {}} />);
    await userEvent.click(screen.getByTestId('refs-add-hold'));
    await userEvent.type(screen.getByTestId('refs-nh-volume'), '11187,3');
    fireEvent.mouseDown(screen.getByTestId('refs-hold-dialog').parentElement!);
    await userEvent.keyboard('{Escape}');
    expect(screen.getByTestId('refs-hold-dialog')).toBeInTheDocument();
    expect(screen.getByTestId('dialog-discard')).toBeInTheDocument();
    await userEvent.click(screen.getByTestId('dialog-discard-cancel'));
    await userEvent.tab();
    expect(screen.getByTestId<HTMLInputElement>('refs-nh-volume').value).toBe('11187.300');
    cleanup();

    const s = await seed(db);
    const [, dianaLayer] = await listLayers(db, s.voyage.id, s.holdIds[0]);
    const onClose = vi.fn();
    render(<LotCorrectionDialog lot={dianaLayer!} onSubmit={async () => {}} onClose={onClose} />);
    await userEvent.type(screen.getByTestId('lot-correct-reason'), 'опечатка');
    await userEvent.keyboard('{Escape}');
    expect(onClose).not.toHaveBeenCalled();
    await userEvent.click(screen.getByTestId('dialog-discard-confirm'));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('S-3: an SF without a cargo is refused by the form, nothing is written', async () => {
    const { vessel, wheat, data } = await nordStar();
    render(<VesselsTab vessels={[vessel]} holdsByVessel={{ [vessel.id]: [] }} cargoes={[wheat]} voyage={data} onChanged={async () => {}} />);
    await userEvent.click(screen.getByTestId('refs-add-hold'));
    await userEvent.type(screen.getByTestId('refs-nh-volume'), '100');
    await userEvent.type(screen.getByTestId('refs-hold-sf'), '1.44');
    await userEvent.click(screen.getByTestId('refs-hold-dialog-submit'));
    expect(screen.getByTestId('refs-hold-dialog-error')).toHaveTextContent(ru['corr.hold.error.sf']);
    expect(await new ReferenceService(db).listHolds(vessel.id)).toHaveLength(0);
  });

  it('edits the hold volume and the vessel with a reason; without it the form refuses', async () => {
    const { vessel, wheat, data } = await nordStar();
    const hold = await new ReferenceService(db).createHold({ vessel_id: vessel.id, hold_no: 1, volume_m3: 10_000 });
    const onChanged = vi.fn(async () => {});
    render(<VesselsTab vessels={[vessel]} holdsByVessel={{ [vessel.id]: [hold] }} cargoes={[wheat]} voyage={data} onChanged={onChanged} />);

    await userEvent.click(screen.getByTestId('refs-edit-hold-1'));
    const volume = screen.getByTestId('refs-eh-volume');
    await userEvent.clear(volume);
    await userEvent.type(volume, '11187.3');
    await userEvent.click(screen.getByTestId('refs-edit-hold-dialog-submit'));
    expect(screen.getByTestId('refs-edit-hold-dialog-error')).toHaveTextContent(ru['error.correction.reason_required']);
    await userEvent.type(screen.getByTestId('refs-eh-reason'), 'объём по судовым документам');
    await userEvent.click(screen.getByTestId('refs-edit-hold-dialog-submit'));
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
    expect((await new ReferenceService(db).listHolds(vessel.id))[0]!.volume_m3).toBe(11_187.3);
    expect(await reasons(db, 'holds')).toContain('объём по судовым документам');

    await userEvent.click(screen.getByTestId('refs-edit-vessel'));
    const name = screen.getByTestId('refs-ev-name');
    await userEvent.clear(name);
    await userEvent.type(name, 'NORD STAR II');
    await userEvent.type(screen.getByTestId('refs-ev-reason'), 'переименование');
    await userEvent.click(screen.getByTestId('refs-edit-vessel-dialog-submit'));
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(2));
    expect((await new ReferenceService(db).listVessels())[0]!.name).toBe('NORD STAR II');
  });

  it('a viewer gets no edit buttons', async () => {
    env.viewer = true;
    const { vessel, wheat, data } = await nordStar();
    const hold = await new ReferenceService(db).createHold({ vessel_id: vessel.id, hold_no: 1, volume_m3: 10_000 });
    render(<VesselsTab vessels={[vessel]} holdsByVessel={{ [vessel.id]: [hold] }} cargoes={[wheat]} voyage={data} onChanged={async () => {}} />);
    expect(screen.queryByTestId('refs-edit-vessel')).toBeNull();
    expect(screen.queryByTestId('refs-edit-hold-1')).toBeNull();
  });
});

describe('S-14 on the UI: a supervisor corrects a SOF event of a closed voyage with a reason', () => {
  let db: NodeDb;

  beforeEach(async () => {
    setLang('ru');
    db = await openTestDb();
  });

  afterEach(() => {
    cleanup();
    __resetForTests();
    db.close();
  });

  it('S-14: the closed-voyage form asks for a reason; without it nothing is saved, with it 03:30 and the reason reach the audit', async () => {
    const ref = await seedReferenceData(db, { vesselName: 'NORD STAR', holdNos: [1] });
    const voyages = new VoyageService(db, NOOP_AUTO_BACKUP);
    const voyage = await voyages.create({ vessel_id: ref.vesselId, voyage_no: 'NS-01' });
    const sof = new SofService(db);
    const event = await sof.create({ voyage_id: voyage.id, event_date: '2026-05-02', time_from: '00:00', time_to: '04:00', category: 'loading_commenced' });
    await voyages.close(voyage.id);
    await new SessionService(db).start({ operator_name: 'Супервайзер', operator_role: 'supervisor' });

    // The same panel the closed voyage shows: edit, no delete.
    render(<SofPanel events={[event]} overlapping={new Set()} voyageOpen allowDelete={false} onEdit={() => {}} onDelete={async () => {}} />);
    expect(screen.getAllByTestId('sof-row-edit')).toHaveLength(1);
    expect(screen.queryAllByTestId('sof-row-delete')).toHaveLength(0);
    cleanup();

    const onClose = vi.fn();
    render(
      <AddSofEventForm
        event={event}
        defaultDate="2026-05-02"
        requireReason
        onSubmit={(values, reason) => sof.update(event.id, values, { closed_voyage_reason: reason })}
        onClose={onClose}
      />,
    );
    expect(screen.getByTestId('sof-form-closed-note')).toHaveTextContent(ru['corr.sof.closed_note']);
    const to = screen.getByTestId('sof-form-to');
    await userEvent.clear(to);
    await userEvent.type(to, '03:30');
    await userEvent.click(screen.getByTestId('sof-form-submit'));
    expect(screen.getByTestId('sof-form-error')).toHaveTextContent(ru['error.correction.reason_required']);
    expect((await sof.get(event.id))!.time_to).toBe('04:00');

    await userEvent.type(screen.getByTestId('sof-form-reason'), 'время по судовому журналу');
    await userEvent.click(screen.getByTestId('sof-form-submit'));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect((await sof.get(event.id))!.time_to).toBe('03:30');
    const [entry] = await new AuditLogService(db).list({ entity_type: 'sof_events', limit: 1 });
    expect(entry).toMatchObject({ action: 'update', user_id: 'Супервайзер', user_role: 'supervisor', reason: 'время по судовому журналу' });
    expect(JSON.parse(entry!.old_value!).time_to).toBe('04:00');
  });

  it('S-14: the same correction by an operator is refused by the service; the form shows it and the event keeps 04:00', async () => {
    const ref = await seedReferenceData(db, { vesselName: 'NORD STAR', holdNos: [1] });
    const voyages = new VoyageService(db, NOOP_AUTO_BACKUP);
    const voyage = await voyages.create({ vessel_id: ref.vesselId, voyage_no: 'NS-01' });
    const sof = new SofService(db);
    const event = await sof.create({ voyage_id: voyage.id, event_date: '2026-05-02', time_from: '00:00', time_to: '04:00' });
    await voyages.close(voyage.id);

    render(
      <AddSofEventForm
        event={event}
        defaultDate="2026-05-02"
        requireReason
        onSubmit={(values, reason) => sof.update(event.id, values, { closed_voyage_reason: reason })}
        onClose={() => {}}
      />,
    );
    const to = screen.getByTestId('sof-form-to');
    await userEvent.clear(to);
    await userEvent.type(to, '03:30');
    await userEvent.type(screen.getByTestId('sof-form-reason'), 'время');
    await userEvent.click(screen.getByTestId('sof-form-submit'));
    expect(await screen.findByTestId('sof-form-error')).toHaveTextContent(ru['error.voyage.closed'].replace('{voyage_no}', 'NS-01'));
    expect((await sof.get(event.id))!.time_to).toBe('04:00');
  });
});
