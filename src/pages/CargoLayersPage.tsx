import { useCallback, useEffect, useMemo, useState } from 'react';
import { AddLotDialog } from '../components/AddLotDialog';
import { HoldLotsPanel } from '../components/corrections/HoldLotsPanel';
import { LotCorrectionDialog } from '../components/corrections/LotCorrectionDialog';
import { StornoDialog } from '../components/corrections/StornoDialog';
import { DischargeDialog } from '../components/DischargeDialog';
import { CargoOriginExport } from '../components/layers/CargoOriginExport';
import { LayerStacks } from '../components/layers/LayerStacks';
import { LayersInspector } from '../components/layers/LayersInspector';
import { OperationsJournal } from '../components/layers/OperationsJournal';
import { ShiftDialog } from '../components/layers/ShiftDialog';
import { buildHistory, buildSources, buildStacks, type HistoryEntry } from '../components/layers/model';
import { Icon } from '../components/ui/Icon';
import { EmptyState, ErrorState, Skeleton } from '../components/ui/states';
import { getDb } from '../db';
import { formatTons } from '../calc/round';
import { useT } from '../i18n';
import { describeError } from '../i18n/errors';
import { listDischargeHistory, listLayers, type DischargeOperationView, type LayerView } from '../services/DischargeHistory';
import { CargoLotService } from '../services/CargoLotService';
import { OgvService } from '../services/OgvService';
import { OperationService, type OperationView } from '../services/OperationService';
import { localDateTime } from '../calc/timeZone';
import { voyageTimeZone } from '../components/sof/SofTimeZoneNote';
import type { AvailableBySource } from '../services/types';
import { PageHeader, voyageEyebrow } from '../shell/PageHeader';
import { StatusChip } from '../shell/StatusChip';
import { LockNote } from '../shell/LockNote';
import { useVoyage } from '../shell/VoyageContext';
import '../styles/layers.css';

interface LayersData {
  voyage_id: string;
  layers: LayerView[];
  sources: AvailableBySource[];
  history: DischargeOperationView[];
  operations: OperationView[];
}

type Load =
  | { kind: 'loading' }
  | { kind: 'error'; message: string; details: string }
  | { kind: 'ready'; data: LayersData };

type Modal =
  | 'discharge'
  | 'shift'
  | 'add-lot'
  | { kind: 'correct-lot'; lot: LayerView }
  | { kind: 'reverse-lot'; lot: LayerView }
  | { kind: 'reverse-op'; op: HistoryEntry }
  | { kind: 'reverse-shift'; op: OperationView }
  | null;

export function CargoLayersPage() {
  const t = useT();
  const { data, isOpen, canEdit, canCorrect, refresh } = useVoyage();
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [selectedHoldId, setSelectedHoldId] = useState<string | null>(null);
  const [modal, setModal] = useState<Modal>(null);

  const voyage_id = data?.voyage.id ?? null;
  const calculatedAt = data?.calculatedAt;

  // Re-read after every recalculation (a mutation anywhere refreshes the voyage); the old stacks stay meanwhile.
  useEffect(() => {
    if (!voyage_id) return;
    let live = true;
    void (async () => {
      try {
        const db = await getDb();
        const [layers, sources, history, operations] = await Promise.all([
          listLayers(db, voyage_id),
          new OgvService(db).availableBySource(voyage_id),
          listDischargeHistory(db, voyage_id),
          new OperationService(db).history(voyage_id),
        ]);
        if (live) setLoad({ kind: 'ready', data: { voyage_id, layers, sources, history, operations } });
      } catch (e) {
        if (live) setLoad({ kind: 'error', message: describeError(e), details: e instanceof Error ? e.message : String(e) });
      }
    })();
    return () => {
      live = false;
    };
  }, [voyage_id, calculatedAt, attempt]);

  const retry = useCallback(() => {
    setLoad({ kind: 'loading' });
    setAttempt((n) => n + 1);
  }, []);

  const ready = load.kind === 'ready' && load.data.voyage_id === voyage_id ? load.data : null;

  const view = useMemo(() => {
    if (!data || !ready) return null;
    return {
      stacks: buildStacks(data.calc.holds, ready.layers),
      sources: buildSources(ready.sources, ready.layers),
      history: buildHistory(ready.history),
      cargoNames: [...new Set(ready.layers.map((l) => l.cargo_name))].sort(),
    };
  }, [data, ready]);

  if (!data) return null;
  const { voyage, vessel, calc } = data;
  const selectedHold = calc.holds.find((h) => h.hold_id === selectedHoldId) ?? null;
  const canDischarge = selectedHold ? selectedHold.remain_tons > 0 : calc.totals.on_board > 0;
  const hasLayers = (ready?.layers.length ?? 0) > 0;
  const holdLots = selectedHold && ready ? ready.layers.filter((l) => l.hold_id === selectedHold.hold_id) : [];

  return (
    <>
      <PageHeader
        eyebrow={voyageEyebrow(t('shell.voyage'), voyage.voyage_no, vessel?.name)}
        title={t('layers.title')}
        titleTestId="layers-heading"
        chip={isOpen ? undefined : <StatusChip status={voyage.status} />}
        actions={
          <>
            <span className="layers-lifo" data-testid="layers-lifo-note">
              <Icon name="arrowUp" size={14} />
              {t('layers.lifo_note')}
            </span>
            {canEdit && hasLayers && (
              <>
                <button type="button" className="btn" onClick={() => setModal('add-lot')} data-testid="layers-add-lot">
                  <Icon name="plus" size={14} strokeWidth={2.2} />
                  {t('holds.action.add_lot')}
                </button>
                {calc.holds.length > 1 && (
                  <button
                    type="button"
                    className="btn"
                    onClick={() => setModal('shift')}
                    disabled={calc.totals.on_board <= 0}
                    data-testid="layers-shift"
                  >
                    {t('shift.action')}
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => setModal('discharge')}
                  disabled={!canDischarge}
                  data-testid="layers-discharge"
                >
                  {t('layers.action.discharge')}
                </button>
              </>
            )}
          </>
        }
      />

      <div className="page-body layers-body">
        <LockNote />
        {load.kind === 'error' ? (
          <ErrorState
            title={t('layers.error.title')}
            message={load.message}
            hint={t('shell.db_error.hint')}
            details={load.details}
            actions={
              <button type="button" className="btn btn-sm" onClick={retry} data-testid="layers-retry">
                {t('shell.retry')}
              </button>
            }
            testId="layers-error"
          />
        ) : !view ? (
          <Skeleton note={t('shell.recalc_note')} />
        ) : !hasLayers ? (
          <EmptyState
            icon="layers"
            title={t('layers.empty.title')}
            text={t('layers.empty.text')}
            actions={
              canEdit && calc.holds.length > 0 ? (
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  onClick={() => setModal('add-lot')}
                  data-testid="layers-empty-add-lot"
                >
                  <Icon name="plus" size={14} strokeWidth={2.2} />
                  {t('holds.action.add_lot')}
                </button>
              ) : undefined
            }
            testId="layers-empty"
          />
        ) : (
          <div className="layers-layout">
            <LayerStacks
              stacks={view.stacks}
              cargoNames={view.cargoNames}
              selectedHoldId={selectedHoldId}
              onSelectHold={(id) => setSelectedHoldId((cur) => (cur === id ? null : id))}
            />
            <LayersInspector
              sources={view.sources}
              onBoard={calc.totals.on_board}
              history={view.history}
              onReverse={canCorrect ? (op) => setModal({ kind: 'reverse-op', op }) : undefined}
              exportSlot={
                vessel && (
                  <CargoOriginExport voyage_id={voyage.id} voyage_no={voyage.voyage_no} vessel_name={vessel.name} />
                )
              }
            />
          </div>
        )}
        {ready && hasLayers && (
          <OperationsJournal
            operations={ready.operations}
            onReverse={canCorrect ? (op) => setModal({ kind: 'reverse-shift', op }) : undefined}
          />
        )}
        {view && hasLayers && canCorrect && selectedHold && (
          <HoldLotsPanel
            holdNo={selectedHold.hold_no}
            lots={holdLots}
            onCorrect={(lot) => setModal({ kind: 'correct-lot', lot })}
            onReverse={(lot) => setModal({ kind: 'reverse-lot', lot })}
          />
        )}
      </div>

      {modal === 'discharge' && (
        <DischargeDialog initialHoldId={selectedHoldId ?? undefined} onClose={() => setModal(null)} />
      )}
      {modal === 'shift' && ready && (
        <ShiftDialog
          voyage_id={voyage.id}
          holds={calc.holds}
          layers={ready.layers}
          inactiveHoldIds={new Set(data.holds.filter((h) => h.active === 0).map((h) => h.id))}
          initialSourceId={selectedHold && selectedHold.remain_tons > 0 ? selectedHold.hold_id : undefined}
          defaultDate={localDateTime(new Date(), voyageTimeZone(data).zone).date}
          onShift={async (input) => {
            await new OperationService(await getDb()).shift(input);
            await refresh();
          }}
          onClose={() => setModal(null)}
        />
      )}
      {modal === 'add-lot' && <AddLotDialog initialHoldId={selectedHoldId ?? undefined} onClose={() => setModal(null)} />}
      {typeof modal === 'object' && modal?.kind === 'correct-lot' && (
        <LotCorrectionDialog
          lot={modal.lot}
          onSubmit={async (patch, opts) => {
            await new CargoLotService(await getDb()).correct(modal.lot.cargo_lot_id, patch, opts);
            await refresh();
          }}
          onClose={() => setModal(null)}
        />
      )}
      {typeof modal === 'object' && modal?.kind === 'reverse-lot' && (
        <StornoDialog
          title={t('corr.lot_storno.title', { source: modal.lot.source_vessel, no: modal.lot.hold_no })}
          onConfirm={async (reason) => {
            await new CargoLotService(await getDb()).reverse(modal.lot.cargo_lot_id, { reason });
            await refresh();
          }}
          onClose={() => setModal(null)}
          testId="lot-storno-dialog"
        >
          {t('corr.lot_storno.text', {
            tons: formatTons(modal.lot.loaded_tons),
            n: modal.lot.load_sequence,
            after: formatTons((selectedHold?.remain_tons ?? 0) - modal.lot.remaining_tons),
          })}
        </StornoDialog>
      )}
      {typeof modal === 'object' && modal?.kind === 'reverse-op' && (
        <StornoDialog
          title={t('corr.op_storno.title', { n: String(modal.op.seq).padStart(4, '0') })}
          onConfirm={async (reason) => {
            await new OgvService(await getDb()).reverse(modal.op.operation_id, { reason });
            await refresh();
          }}
          onClose={() => setModal(null)}
          testId="op-storno-dialog"
        >
          {t('corr.op_storno.text', { tons: formatTons(modal.op.tons), no: modal.op.hold_no })}
        </StornoDialog>
      )}
      {typeof modal === 'object' && modal?.kind === 'reverse-shift' && (
        <StornoDialog
          title={t('corr.shift_storno.title', { from: modal.op.source_hold_no ?? '—', to: modal.op.target_hold_no ?? '—' })}
          onConfirm={async (reason) => {
            await new OperationService(await getDb()).reverse(modal.op.id, { reason });
            await refresh();
          }}
          onClose={() => setModal(null)}
          testId="shift-storno-dialog"
        >
          {t('corr.shift_storno.text', {
            tons: formatTons(modal.op.tons),
            from: modal.op.source_hold_no ?? '—',
            to: modal.op.target_hold_no ?? '—',
          })}
        </StornoDialog>
      )}
    </>
  );
}
