import { useId, useState } from 'react';
import { getDb } from '../../db';
import { useT } from '../../i18n';
import { SofEventTypeService, type SofEventType } from '../../services/SofEventTypeService';
import { useVoyage } from '../../shell/VoyageContext';
import { ReasonField } from '../corrections/ReasonField';
import { StornoDialog } from '../corrections/StornoDialog';
import { typeLabel } from '../sof/labels';
import { EditButton } from './EditDialogs';
import { FormDialog } from './FormDialog';
import { ListCard } from './ListTabs';

/** FR-02: the typical SOF events the form offers — added, renamed, switched off, deleted while unused. */
export function SofTypesTab({ types, onChanged }: { types: SofEventType[]; onChanged: () => Promise<void> }) {
  const t = useT();
  const { isViewer } = useVoyage();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<SofEventType | null>(null);
  const [removing, setRemoving] = useState<SofEventType | null>(null);
  return (
    <>
      <ListCard
        title={t('refs.sof_types.title', { count: types.length })}
        addLabel={t('refs.sof_types.add')}
        onAdd={() => setOpen(true)}
        isEmpty={types.length === 0}
        empty={{ icon: 'clock', title: t('refs.sof_types.empty.title'), text: t('refs.sof_types.empty.text') }}
        testId="refs-sof-types"
      >
        <table className="data-table">
          <thead>
            <tr>
              <th>{t('refs.sof_types.col.name')}</th>
              <th>{t('refs.sof_types.col.description')}</th>
              <th className="refs-col-wide">{t('refs.sof_types.col.state')}</th>
              {!isViewer && <th />}
            </tr>
          </thead>
          <tbody>
            {types.map((ty) => (
              <tr key={ty.id} data-testid={`refs-sof-type-${ty.key}`}>
                <td>
                  {typeLabel(ty.key, ty)}
                  {!ty.key.startsWith('custom_') && <span className="muted"> · {t('refs.sof_types.builtin')}</span>}
                </td>
                <td className="muted">{ty.default_description ?? '—'}</td>
                <td className={ty.active ? '' : 'muted'}>{t(ty.active ? 'refs.sof_types.active' : 'refs.sof_types.inactive')}</td>
                {!isViewer && (
                  <td className="refs-row-actions">
                    <EditButton name={typeLabel(ty.key, ty)} onClick={() => setEditing(ty)} testId={`refs-edit-sof-type-${ty.key}`} />
                    <button
                      type="button"
                      className="btn btn-sm btn-quiet"
                      onClick={() => setRemoving(ty)}
                      data-testid={`refs-delete-sof-type-${ty.key}`}
                    >
                      {t('refs.sof_types.delete')}
                    </button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </ListCard>
      {open && <SofTypeDialog onClose={() => setOpen(false)} onSaved={onChanged} />}
      {editing && <SofTypeDialog type={editing} onClose={() => setEditing(null)} onSaved={onChanged} />}
      {removing && (
        <StornoDialog
          title={t('refs.sof_types.delete.title', { name: typeLabel(removing.key, removing) })}
          onConfirm={async (reason) => {
            await new SofEventTypeService(await getDb()).remove(removing.id, { reason });
            await onChanged();
          }}
          onClose={() => setRemoving(null)}
          testId="refs-sof-type-delete-dialog"
        >
          {t('refs.sof_types.delete.text')}
        </StornoDialog>
      )}
    </>
  );
}

function SofTypeDialog({ type, onClose, onSaved }: { type?: SofEventType; onClose: () => void; onSaved: () => Promise<void> }) {
  const t = useT();
  const id = useId();
  const builtin = type !== undefined && !type.key.startsWith('custom_');
  const [name, setName] = useState(type?.name ?? '');
  const [description, setDescription] = useState(type?.default_description ?? '');
  const [active, setActive] = useState(type ? type.active === 1 : true);
  const [reason, setReason] = useState('');
  return (
    <FormDialog
      title={t(type ? 'refs.sof_types.edit.title' : 'refs.sof_types.dialog.title')}
      onClose={onClose}
      testId={type ? 'refs-edit-sof-type-dialog' : 'refs-sof-type-dialog'}
      validate={() =>
        !builtin && !name.trim()
          ? t('refs.sof_types.error.name')
          : type && !reason.trim()
            ? t('error.correction.reason_required')
            : null
      }
      submit={async () => {
        const service = new SofEventTypeService(await getDb());
        if (type) await service.update(type.id, { name: name.trim() || null, default_description: description, active }, { reason });
        else await service.create({ name, default_description: description });
        await onSaved();
      }}
    >
      <div className="form-grid">
        <div className="field span-2">
          <label className="field-label" htmlFor={`${id}-name`}>{t('refs.sof_types.name')}</label>
          <input
            id={`${id}-name`}
            className="input"
            value={name}
            placeholder={builtin ? typeLabel(type.key, { name: null }) : undefined}
            onChange={(e) => setName(e.target.value)}
            autoFocus
            data-testid="refs-st-name"
          />
          {builtin && <p className="field-hint">{t('refs.sof_types.name_builtin_hint')}</p>}
        </div>
        <div className="field span-2">
          <label className="field-label" htmlFor={`${id}-description`}>{t('refs.sof_types.description')}</label>
          <input id={`${id}-description`} className="input" value={description} onChange={(e) => setDescription(e.target.value)} data-testid="refs-st-description" />
        </div>
        {type && (
          <label className="field span-2 refs-check">
            <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} data-testid="refs-st-active" />{' '}
            {t('refs.sof_types.show')}
          </label>
        )}
        {type && <ReasonField value={reason} onChange={setReason} testId="refs-st-reason" />}
      </div>
    </FormDialog>
  );
}
