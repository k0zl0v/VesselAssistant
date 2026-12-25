import '../../styles/corrections.css';
import { useEffect, useId, useState } from 'react';
import { formatPercent } from '../../calc/round';
import { getDb } from '../../db';
import { useT } from '../../i18n';
import { HoldParametersService } from '../../services/HoldParametersService';
import { ReferenceService, type Cargo, type Crane, type Hold, type Vessel } from '../../services/ReferenceService';
import { PROTEIN_ALLOWED } from '../../services/types';
import type { VoyageData } from '../../shell/VoyageContext';
import { parseDecimal, ReasonField } from '../corrections/ReasonField';
import { NumericInput } from '../ui/NumericInput';
import { FormDialog } from './FormDialog';

/** «Изменить» button of a reference row or card; hidden from a viewer by the caller. */
export function EditButton({ name, onClick, testId }: { name: string; onClick: () => void; testId: string }) {
  const t = useT();
  return (
    <button
      type="button"
      className="btn btn-sm btn-quiet refs-edit"
      onClick={onClick}
      aria-label={t('corr.edit_aria', { name })}
      data-testid={testId}
    >
      {t('corr.edit')}
    </button>
  );
}

function TextField({
  id,
  label,
  value,
  onChange,
  mono,
  decimals,
  integer,
  testId,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  mono?: boolean;
  /** Numeric fields only: re-format on blur to this many decimals. */
  decimals?: number;
  integer?: boolean;
  testId?: string;
}) {
  return (
    <div className="field">
      <label className="field-label" htmlFor={id}>
        {label}
      </label>
      {mono ? (
        <NumericInput id={id} decimals={decimals} integer={integer} value={value} onChange={onChange} data-testid={testId} />
      ) : (
        <input id={id} className="input" type="text" value={value} onChange={(e) => onChange(e.target.value)} data-testid={testId} />
      )}
    </div>
  );
}

/** FR-19: the cargo is wheat — each of its lots carries a protein grade (0012, not guessed from the name). */
export function WheatFlag({ checked, onChange, testId }: { checked: boolean; onChange: (v: boolean) => void; testId: string }) {
  const t = useT();
  return (
    <label className="checkbox-row refs-field-gap">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} data-testid={testId} />
      <span>{t('refs.cargo.is_wheat')}</span>
    </label>
  );
}

interface EditProps<T> {
  item: T;
  onClose: () => void;
  onSaved: () => Promise<void>;
}

export function EditVesselDialog({ item, onClose, onSaved }: EditProps<Vessel>) {
  const t = useT();
  const id = useId();
  const [name, setName] = useState(item.name);
  const [flag, setFlag] = useState(item.flag ?? '');
  const [owner, setOwner] = useState(item.owner ?? '');
  const [imo, setImo] = useState(item.imo ?? '');
  const [reason, setReason] = useState('');
  return (
    <FormDialog
      title={t('corr.vessel.title')}
      subtitle={t('refs.vessel.dialog.subtitle')}
      onClose={onClose}
      testId="refs-edit-vessel-dialog"
      validate={() =>
        !name.trim() ? t('refs.vessel.error.name') : !reason.trim() ? t('error.correction.reason_required') : null
      }
      submit={async () => {
        await new ReferenceService(await getDb()).updateVessel(
          item.id,
          { name, flag: flag || null, owner: owner || null, imo: imo || null },
          { reason },
        );
        await onSaved();
      }}
    >
      <div className="form-grid">
        <TextField id={`${id}-name`} label={t('refs.vessel.name')} value={name} onChange={setName} testId="refs-ev-name" />
        <TextField id={`${id}-flag`} label={t('refs.vessel.flag')} value={flag} onChange={setFlag} />
        <TextField id={`${id}-owner`} label={t('refs.vessel.owner')} value={owner} onChange={setOwner} />
        <TextField id={`${id}-imo`} label={t('refs.vessel.imo')} value={imo} onChange={setImo} testId="refs-ev-imo" />
        <ReasonField value={reason} onChange={setReason} testId="refs-ev-reason" />
      </div>
    </FormDialog>
  );
}

/**
 * Cargo and SF of a hold for the voyage on screen (S-3 step 2). Both empty → nothing is written;
 * one without the other is an input error.
 */
export function HoldVoyageFields({
  voyage,
  cargoes,
  cargoId,
  sf,
  onCargo,
  onSf,
}: {
  voyage: VoyageData;
  cargoes: Cargo[];
  cargoId: string;
  sf: string;
  onCargo: (v: string) => void;
  onSf: (v: string) => void;
}) {
  const t = useT();
  const id = useId();
  return (
    <fieldset className="field span-2 refs-hold-voyage" data-testid="refs-hold-voyage">
      <legend className="field-label">{t('corr.hold.voyage_params', { voyage_no: voyage.voyage.voyage_no })}</legend>
      <div className="form-grid">
        <div className="field">
          <label className="field-label" htmlFor={`${id}-cargo`}>
            {t('corr.hold.cargo')}
          </label>
          <select
            id={`${id}-cargo`}
            className="input"
            value={cargoId}
            onChange={(e) => onCargo(e.target.value)}
            data-testid="refs-hold-cargo"
          >
            <option value="">{t('corr.hold.cargo_none')}</option>
            {/* FR-02: a deactivated cargo is not offered, unless the hold already has it. */}
            {cargoes.filter((c) => c.active !== 0 || c.id === cargoId).map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
        <TextField id={`${id}-sf`} label={t('corr.hold.sf')} value={sf} onChange={onSf} mono decimals={3} testId="refs-hold-sf" />
      </div>
      <p className="field-hint">{t('corr.hold.sf_hint')}</p>
    </fieldset>
  );
}

/** `null` → leave the voyage parameters alone; `'invalid'` → tell the user. */
export function holdParams(cargoId: string, sf: string): { cargo_id: string; sf: number } | null | 'invalid' {
  if (!cargoId && !sf.trim()) return null;
  const value = parseDecimal(sf);
  if (!cargoId || !(value > 0)) return 'invalid';
  return { cargo_id: cargoId, sf: value };
}

export function EditHoldDialog({
  item,
  holds,
  voyage,
  cargoes,
  onClose,
  onSaved,
}: EditProps<Hold> & { holds: Hold[]; voyage: VoyageData | null; cargoes: Cargo[] }) {
  const t = useT();
  const id = useId();
  const [no, setNo] = useState(String(item.hold_no));
  const [volume, setVolume] = useState(String(item.volume_m3));
  const [notes, setNotes] = useState(item.notes ?? '');
  const [cargoId, setCargoId] = useState('');
  const [sf, setSf] = useState('');
  const [initial, setInitial] = useState<{ cargo_id: string; sf: number } | null>(null);
  const [reason, setReason] = useState('');

  useEffect(() => {
    if (!voyage) return;
    let alive = true;
    void (async () => {
      const current = await new HoldParametersService(await getDb()).get(voyage.voyage.id, item.id);
      if (!alive || !current) return;
      setInitial({ cargo_id: current.cargo_id, sf: current.sf });
      setCargoId(current.cargo_id);
      setSf(String(current.sf));
    })();
    return () => {
      alive = false;
    };
  }, [voyage, item.id]);

  return (
    <FormDialog
      title={t('corr.hold.title', { no: item.hold_no })}
      onClose={onClose}
      testId="refs-edit-hold-dialog"
      validate={() => {
        const n = Number(no);
        if (!Number.isInteger(n) || n < 1) return t('refs.holds.error.no');
        if (holds.some((h) => h.id !== item.id && h.hold_no === n)) return t('refs.holds.error.no_taken', { no: n });
        if (!(parseDecimal(volume) > 0)) return t('refs.holds.error.volume');
        if (voyage && holdParams(cargoId, sf) === 'invalid') return t('corr.hold.error.sf');
        if (!reason.trim()) return t('error.correction.reason_required');
        return null;
      }}
      submit={async () => {
        const db = await getDb();
        const params = voyage ? holdParams(cargoId, sf) : null;
        const changedParams =
          params && params !== 'invalid' && (params.cargo_id !== initial?.cargo_id || params.sf !== initial?.sf) ? params : null;
        const patch = {
          ...(Number(no) !== item.hold_no && { hold_no: Number(no) }),
          ...(parseDecimal(volume) !== item.volume_m3 && { volume_m3: parseDecimal(volume) }),
          ...((notes.trim() || null) !== item.notes && { notes: notes.trim() || null }),
        };
        // One batch: the hold and its SF on the voyage are saved together or not at all.
        if (Object.keys(patch).length > 0 || changedParams) {
          await new ReferenceService(db).updateHold(item.id, patch, {
            reason,
            ...(changedParams && { voyage_parameters: { voyage_id: voyage!.voyage.id, ...changedParams } }),
          });
        }
        await onSaved();
      }}
    >
      <div className="form-grid">
        <TextField id={`${id}-no`} label={t('refs.holds.no')} value={no} onChange={setNo} mono integer testId="refs-eh-no" />
        <TextField id={`${id}-volume`} label={t('refs.holds.volume')} value={volume} onChange={setVolume} mono decimals={3} testId="refs-eh-volume" />
        <div className="span-2">
          <TextField id={`${id}-notes`} label={t('refs.holds.notes')} value={notes} onChange={setNotes} />
        </div>
        {voyage && (
          <HoldVoyageFields voyage={voyage} cargoes={cargoes} cargoId={cargoId} sf={sf} onCargo={setCargoId} onSf={setSf} />
        )}
        <ReasonField value={reason} onChange={setReason} testId="refs-eh-reason" />
      </div>
    </FormDialog>
  );
}

export function EditCargoDialog({ item, onClose, onSaved }: EditProps<Cargo>) {
  const t = useT();
  const id = useId();
  const [name, setName] = useState(item.name);
  const [protein, setProtein] = useState<number | null>(item.default_protein);
  const [wheat, setWheat] = useState(item.is_wheat === 1);
  const [reason, setReason] = useState('');
  return (
    <FormDialog
      title={t('corr.cargo.title')}
      onClose={onClose}
      testId="refs-edit-cargo-dialog"
      validate={() =>
        !name.trim() ? t('refs.cargoes.error.name') : !reason.trim() ? t('error.correction.reason_required') : null
      }
      submit={async () => {
        await new ReferenceService(await getDb()).updateCargo(item.id, { name, default_protein: protein, is_wheat: wheat }, { reason });
        await onSaved();
      }}
    >
      <div className="form-grid">
        <TextField id={`${id}-name`} label={t('refs.cargoes.name')} value={name} onChange={setName} testId="refs-ec-name" />
        <div className="field">
          <span className="field-label" id={`${id}-protein`}>
            {t('refs.cargoes.protein')}
          </span>
          <div className="refs-chips" role="group" aria-labelledby={`${id}-protein`}>
            {[null, ...PROTEIN_ALLOWED].map((p) => (
              <button
                key={p ?? 'none'}
                type="button"
                className="quick-chip mono"
                aria-pressed={protein === p}
                onClick={() => setProtein(p)}
              >
                {p === null ? t('refs.cargoes.protein_none') : formatPercent(p)}
              </button>
            ))}
          </div>
        </div>
        <WheatFlag checked={wheat} onChange={setWheat} testId="refs-ec-wheat" />
        <ReasonField value={reason} onChange={setReason} testId="refs-ec-reason" />
      </div>
    </FormDialog>
  );
}

export function EditCraneDialog({ item, onClose, onSaved }: EditProps<Crane>) {
  const t = useT();
  const id = useId();
  const [name, setName] = useState(item.name);
  const [notes, setNotes] = useState(item.notes ?? '');
  const [reason, setReason] = useState('');
  return (
    <FormDialog
      title={t('corr.crane.title')}
      onClose={onClose}
      testId="refs-edit-crane-dialog"
      validate={() =>
        !name.trim() ? t('refs.cranes.error.name') : !reason.trim() ? t('error.correction.reason_required') : null
      }
      submit={async () => {
        await new ReferenceService(await getDb()).updateCrane(item.id, { name, notes: notes || null }, { reason });
        await onSaved();
      }}
    >
      <div className="form-grid">
        <TextField id={`${id}-name`} label={t('refs.cranes.name')} value={name} onChange={setName} testId="refs-ecr-name" />
        <TextField id={`${id}-notes`} label={t('refs.cranes.notes')} value={notes} onChange={setNotes} />
        <ReasonField value={reason} onChange={setReason} testId="refs-ecr-reason" />
      </div>
    </FormDialog>
  );
}
