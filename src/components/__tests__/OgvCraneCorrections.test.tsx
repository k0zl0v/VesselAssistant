/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { formatTons as fmt } from '../../calc/round';
import { __resetForTests, setLang } from '../../i18n';
import { ru } from '../../i18n/ru';
import { CargoLotService } from '../../services/CargoLotService';
import { CraneShiftService } from '../../services/CraneShiftService';
import { OgvService } from '../../services/OgvService';
import { OgvVesselService } from '../../services/OgvVesselService';
import { VoyageService } from '../../services/VoyageService';
import { NOOP_AUTO_BACKUP, openTestDb, seedReferenceData } from '../../services/__tests__/helpers';
import type { NodeDb } from '../../services/db-node';
import { ShiftLines } from '../cranes/ShiftLines';
import { BargeReceiptStornoDialog } from '../ogv/BargeReceiptStornoDialog';
import { OgvReceipts } from '../ogv/OgvReceipts';
import { SequencePlanDialog } from '../ogv/SequencePlanDialog';

// PROJ-0021/15 items 4 and 5 on the screens: a sequence-plan step is deleted only after a
// confirmation (UX H-5); a barge receipt and a crane-shift line are reversed with a reason (UX H-6).

const env = vi.hoisted(() => ({ db: null as unknown as NodeDb }));
vi.mock('../../db', () => ({ getDb: async () => env.db }));

// toHaveTextContent collapses whitespace, U+202F included.
const formatTons = (x: number): string => fmt(x).replace(/\s/g, ' ');
const fill = (s: string, params: Record<string, string | number>) =>
  Object.entries(params).reduce((acc, [k, v]) => acc.replace(`{${k}}`, String(v)), s);

interface Fixture {
  voyageId: string;
  mainHold: string;
  ogvHold: Record<number, string>;
  craneId: string;
}

async function seed(db: NodeDb): Promise<Fixture> {
  const ref = await seedReferenceData(db, { vesselName: 'NORD STAR', holdNos: [3], cargoName: 'SFM' });
  const voyageId = (await new VoyageService(db, NOOP_AUTO_BACKUP).create({ vessel_id: ref.vesselId, voyage_no: 'NS-1' })).id;
  await new CargoLotService(db).add({
    voyage_id: voyageId, source_vessel: 'VLADIMIR', cargo_id: ref.cargoId, hold_id: ref.holdIds[0]!, sf: 1.44, planned_tons: 2000, loaded_tons: 2000,
  });
  const ogv = new OgvVesselService(db);
  const vessel = await ogv.create({ voyage_id: voyageId, name: 'AAI PRELUDE', holds: [{ hold_no: 7, planned_tons: 11079 }, { hold_no: 6, planned_tons: 10869 }] });
  const ogvHold: Record<number, string> = {};
  for (const h of await ogv.holds(vessel.id)) ogvHold[h.hold_no] = h.id;
  const craneId = crypto.randomUUID();
  await db.execute(`INSERT INTO cranes (id, name) VALUES (?, 'CRANE 1')`, [craneId]);
  await new CraneShiftService(db).setWorkingCoefficient({ crane_id: craneId, mode: 'from_own', coefficient: 1.06, valid_from: '2026-01-01' });
  return { voyageId, mainHold: ref.holdIds[0]!, ogvHold, craneId };
}

describe('OGV and crane sheet: confirm and reverse with a reason', () => {
  let db: NodeDb;
  let f: Fixture;
  let ogv: OgvVesselService;
  beforeEach(async () => {
    setLang('ru');
    db = await openTestDb();
    env.db = db;
    f = await seed(db);
    ogv = new OgvVesselService(db);
  });
  afterEach(() => {
    cleanup();
    __resetForTests();
    db.close();
  });

  it('given a sequence plan of two steps, when the delete of step 2 is pressed, then it asks first; «Оставить» keeps the step, «Удалить» removes it', async () => {
    await ogv.addStep(f.voyageId, { ogv_hold_id: f.ogvHold[7]!, planned_tons: 11079 });
    await ogv.addStep(f.voyageId, { ogv_hold_id: f.ogvHold[6]!, planned_tons: 10869 });
    const read = async () => (await ogv.summary(f.voyageId))!;
    const onChanged = vi.fn(async () => {});
    const view = (s: Awaited<ReturnType<typeof read>>) => (
      <SequencePlanDialog db={db} voyage_id={f.voyageId} holds={s.holds} steps={s.steps} onChanged={onChanged} onClose={() => {}} />
    );
    const { rerender } = render(view(await read()));

    await userEvent.click(screen.getByRole('button', { name: fill(ru['ogv.seq.delete'], { n: 2 }) }));
    const panel = screen.getByTestId('ogv-seq-delete-panel');
    expect(panel).toHaveTextContent(fill(ru['ogv.seq.delete.prompt'], { n: 2, no: 6, tons: formatTons(10869) }));
    expect((await read()).steps).toHaveLength(2);

    await userEvent.click(screen.getByTestId('ogv-seq-delete-panel-cancel'));
    expect(screen.queryByTestId('ogv-seq-delete-panel')).toBeNull();
    expect((await read()).steps).toHaveLength(2);
    expect(onChanged).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole('button', { name: fill(ru['ogv.seq.delete'], { n: 2 }) }));
    expect(screen.getByTestId('ogv-seq-delete-panel-confirm')).toHaveTextContent(ru['ogv.seq.delete.confirm']);
    await userEvent.click(screen.getByTestId('ogv-seq-delete-panel-confirm'));
    await waitFor(() => expect(onChanged).toHaveBeenCalledOnce());
    const after = await read();
    expect(after.steps.map((s) => s.ogv_hold_no)).toEqual([7]);
    rerender(view(after));
    expect(screen.queryByTestId('ogv-seq-delete-panel')).toBeNull();
    expect(screen.queryByTestId('ogv-seq-row-2')).toBeNull();
  });

  it('given a barge receipt and a main-hold receipt, when the receipts are shown to a role that corrects, then only the barge row has «Сторно»; without the right no row has it', async () => {
    await ogv.addBargeReceipt({ voyage_id: f.voyageId, ogv_hold_id: f.ogvHold[7]!, source_name: 'KAVKAZ III', tons: 500 });
    await new OgvService(db).discharge({ voyage_id: f.voyageId, hold_id: f.mainHold, tons: 10, event_date: '2026-05-01', ogv_hold_id: f.ogvHold[6]! });
    const summary = (await ogv.summary(f.voyageId))!;
    const onReverse = vi.fn();
    render(<OgvReceipts summary={summary} mainVessel="NORD STAR" onReverse={onReverse} />);

    const buttons = screen.getAllByTestId(/^ogv-receipt-storno-/);
    expect(buttons).toHaveLength(1);
    expect(buttons[0]).toHaveAccessibleName(fill(ru['corr.receipt.storno_aria'], { source: 'KAVKAZ III', tons: fmt(500) }));
    await userEvent.click(buttons[0]!);
    expect(onReverse).toHaveBeenCalledWith(expect.objectContaining({ source_kind: 'barge', source_name: 'KAVKAZ III', tons: 500 }));

    cleanup();
    render(<OgvReceipts summary={summary} mainVessel="NORD STAR" />);
    expect(screen.queryAllByTestId(/^ogv-receipt-storno-/)).toEqual([]);
  });

  it('given a barge receipt of 500 t, when its storno is confirmed without a reason, then it is refused; with a reason, then the receipt is gone and the audit log keeps the reason', async () => {
    const id = await ogv.addBargeReceipt({ voyage_id: f.voyageId, ogv_hold_id: f.ogvHold[7]!, source_name: 'KAVKAZ III', tons: 500 });
    const receipt = (await ogv.summary(f.voyageId))!.receipts[0]!;
    const onDone = vi.fn(async () => {});
    const onClose = vi.fn();
    render(<BargeReceiptStornoDialog receipt={receipt} onDone={onDone} onClose={onClose} />);

    expect(screen.getByTestId('receipt-storno-dialog-text')).toHaveTextContent(fill(ru['corr.receipt_storno.text'], { tons: formatTons(500), no: 7 }));
    await userEvent.click(screen.getByTestId('receipt-storno-dialog-confirm'));
    expect(screen.getByTestId('receipt-storno-dialog-error')).toHaveTextContent(ru['error.correction.reason_required']);
    expect(await db.select(`SELECT id FROM ogv_receipts`)).toEqual([{ id }]);

    await userEvent.type(screen.getByTestId('receipt-storno-dialog-reason'), 'не та баржа');
    await userEvent.click(screen.getByTestId('receipt-storno-dialog-confirm'));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(onDone).toHaveBeenCalledOnce();
    expect(await db.select(`SELECT id FROM ogv_receipts`)).toEqual([]);
    expect(await db.select(`SELECT action, reason FROM audit_log WHERE entity_type = 'ogv_receipts' AND action = 'delete'`)).toEqual([
      { action: 'delete', reason: 'не та баржа' },
    ]);
  });

  it('given shift lines of 1060 t and 530 t, when the 1060 t line is reversed with a reason on the crane sheet, then it is gone with the reason in the audit log; without the right there is no «Сторно»', async () => {
    const cranes = new CraneShiftService(db);
    const [wrong] = await cranes.recordShift({ voyage_id: f.voyageId, shift_date: '2026-05-01', entries: [{ crane_id: f.craneId, mode: 'from_own', scale_tons: 1060 }] });
    await cranes.recordShift({ voyage_id: f.voyageId, shift_date: '2026-05-01', entries: [{ crane_id: f.craneId, mode: 'from_own', scale_tons: 530 }] });
    const crane = { id: f.craneId, name: 'CRANE 1', notes: null, active: 1 };
    const onChanged = vi.fn(async () => {});
    const { rerender } = render(<ShiftLines records={await cranes.listShiftRecords(f.voyageId)} cranes={[crane]} canCorrect onChanged={onChanged} />);

    expect(screen.getAllByTestId(/^cranes-line-row-/)).toHaveLength(2);
    const button = screen.getByTestId(`cranes-line-storno-${wrong!.id}`);
    expect(button).toHaveAccessibleName(fill(ru['corr.shift_line.storno_aria'], { crane: 'CRANE 1', tons: fmt(1060) }));
    await userEvent.click(button);
    expect(screen.getByTestId('shift-line-storno-dialog-text')).toHaveTextContent(
      fill(ru['corr.shift_line_storno.text'], { tons: formatTons(1060), corrected: formatTons(1000), date: '01.05.2026' }),
    );
    await userEvent.type(screen.getByTestId('shift-line-storno-dialog-reason'), 'набрано 1060 вместо 106');
    await userEvent.click(screen.getByTestId('shift-line-storno-dialog-confirm'));
    await waitFor(() => expect(onChanged).toHaveBeenCalledOnce());

    const left = await cranes.listShiftRecords(f.voyageId);
    expect(left.map((r) => r.scale_tons)).toEqual([530]);
    expect(await db.select(`SELECT reason FROM audit_log WHERE entity_type = 'crane_shift_records' AND action = 'delete'`)).toEqual([
      { reason: 'набрано 1060 вместо 106' },
    ]);
    rerender(<ShiftLines records={left} cranes={[crane]} canCorrect={false} onChanged={onChanged} />);
    expect(screen.queryAllByTestId(/^cranes-line-storno-/)).toEqual([]);
    expect(screen.getAllByTestId(/^cranes-line-row-/)).toHaveLength(1);
  });

  it('given the line a crane discharge wrote, when its storno is confirmed with a reason, then the dialog names the discharge storno and the line stays', async () => {
    await new OgvService(db).discharge({ voyage_id: f.voyageId, hold_id: f.mainHold, tons: 106, event_date: '2026-05-01', crane_id: f.craneId });
    const cranes = new CraneShiftService(db);
    const [line] = await cranes.listShiftRecords(f.voyageId);
    render(<ShiftLines records={[line!]} cranes={[{ id: f.craneId, name: 'CRANE 1', notes: null, active: 1 }]} canCorrect onChanged={async () => {}} />);

    await userEvent.click(screen.getByTestId(`cranes-line-storno-${line!.id}`));
    await userEvent.type(screen.getByTestId('shift-line-storno-dialog-reason'), 'r');
    await userEvent.click(screen.getByTestId('shift-line-storno-dialog-confirm'));
    expect(await screen.findByTestId('shift-line-storno-dialog-error')).toHaveTextContent(ru['error.crane.shift_of_discharge']);
    expect(await cranes.listShiftRecords(f.voyageId)).toHaveLength(1);
  });
});
