import { useEffect, useState } from 'react';
import { getDb } from '../../db';
import { useT } from '../../i18n';
import { describeError } from '../../i18n/errors';
import { ReferenceService, type ReferenceTable } from '../../services/ReferenceService';
import { ReasonField } from '../corrections/ReasonField';
import { Dialog } from '../ui/Dialog';

interface Item {
  id: string;
  name: string;
  active: number;
}

type Action = 'deactivate' | 'activate' | 'delete';

/** «отключено» beside the name of a deactivated reference record (FR-02). */
export function InactiveTag({ item }: { item: { active: number } }) {
  const t = useT();
  if (item.active !== 0) return null;
  return <span className="muted" data-testid="refs-inactive"> · {t('refs.life.inactive')}</span>;
}

/**
 * FR-02: «Отключить»/«Включить» and «Удалить» of a reference row; hidden from a viewer by the caller.
 * Each asks for a reason. The delete dialog first counts what uses the record: a used one is offered
 * the deactivation instead.
 */
export function LifecycleButtons({
  table,
  item,
  holdCount,
  onChanged,
  testId,
}: {
  table: ReferenceTable;
  item: Item;
  /** A vessel: how many of its holds a delete takes with it. */
  holdCount?: number;
  onChanged: () => Promise<void>;
  testId: string;
}) {
  const t = useT();
  const [action, setAction] = useState<Action | null>(null);
  const toggle: Action = item.active === 0 ? 'activate' : 'deactivate';
  return (
    <>
      <button
        type="button"
        className="btn btn-sm btn-quiet"
        onClick={() => setAction(toggle)}
        aria-label={t('refs.life.aria', { action: t(`refs.life.${toggle}`), name: item.name })}
        data-testid={`${testId}-${toggle}`}
      >
        {t(`refs.life.${toggle}`)}
      </button>
      <button
        type="button"
        className="btn btn-sm btn-quiet"
        onClick={() => setAction('delete')}
        aria-label={t('refs.life.aria', { action: t('refs.life.delete'), name: item.name })}
        data-testid={`${testId}-delete`}
      >
        {t('refs.life.delete')}
      </button>
      {action && (
        <LifecycleDialog
          table={table}
          item={item}
          action={action}
          holdCount={holdCount}
          onClose={() => setAction(null)}
          onDone={onChanged}
          testId={`${testId}-dialog`}
        />
      )}
    </>
  );
}

function LifecycleDialog({
  table,
  item,
  action: requested,
  holdCount,
  onClose,
  onDone,
  testId,
}: {
  table: ReferenceTable;
  item: Item;
  action: Action;
  holdCount?: number;
  onClose: () => void;
  onDone: () => Promise<void>;
  testId: string;
}) {
  const t = useT();
  const [usage, setUsage] = useState<number | null>(requested === 'delete' ? null : 0);
  const [reason, setReason] = useState('');
  const [missing, setMissing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (requested !== 'delete') return;
    let alive = true;
    void (async () => {
      try {
        const n = await new ReferenceService(await getDb()).usage(table, item.id);
        if (alive) setUsage(n);
      } catch (e) {
        if (alive) setError(describeError(e));
      }
    })();
    return () => {
      alive = false;
    };
  }, [requested, table, item.id]);

  // A used record cannot be deleted: the same dialog offers its deactivation (an active one only).
  const inUse = requested === 'delete' && usage !== null && usage > 0;
  const action: Action = inUse ? (item.active === 0 ? 'delete' : 'deactivate') : requested;
  const blocked = inUse && item.active === 0;

  async function submit(): Promise<void> {
    if (!reason.trim()) {
      setMissing(true);
      setError(t('error.correction.reason_required'));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const ref = new ReferenceService(await getDb());
      if (action === 'delete') await ref.remove(table, item.id, { reason });
      else await ref.setActive(table, item.id, action === 'activate', { reason });
      await onDone();
      onClose();
    } catch (e) {
      setError(describeError(e));
      setBusy(false);
    }
  }

  return (
    <Dialog title={t(`refs.life.${requested}.title`, { name: item.name })} onClose={onClose} testId={testId}>
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (!blocked && usage !== null) void submit();
        }}
      >
        <div className="dialog-body">
          <div className="banner banner-warning correction-consequence" data-testid={`${testId}-text`}>
            {usage === null && t('refs.life.checking')}
            {inUse && t('refs.life.delete.in_use', { count: usage })}
            {inUse && !blocked && ` ${t('refs.life.deactivate.text')}`}
            {!inUse && usage !== null && t(`refs.life.${action}.text`)}
            {!inUse && action === 'delete' && table === 'vessels' && (holdCount ?? 0) > 0 &&
              ` ${t('refs.life.delete.vessel_holds', { count: holdCount ?? 0 })}`}
          </div>
          {!blocked && (
            <div className="form-grid">
              <ReasonField value={reason} onChange={setReason} invalid={missing} testId={`${testId}-reason`} />
            </div>
          )}
          {error && (
            <p className="field-error" role="alert" data-testid={`${testId}-error`}>
              {error}
            </p>
          )}
        </div>
        <div className="dialog-footer">
          <button type="button" className="btn" onClick={onClose} disabled={busy} data-testid={`${testId}-cancel`}>
            {t('corr.cancel')}
          </button>
          {!blocked && (
            <button
              type="submit"
              className={action === 'delete' ? 'btn btn-danger' : 'btn btn-primary'}
              disabled={busy || usage === null}
              data-testid={`${testId}-confirm`}
            >
              {t(`refs.life.${action}`)}
            </button>
          )}
        </div>
      </form>
    </Dialog>
  );
}
