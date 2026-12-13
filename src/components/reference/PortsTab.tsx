import { useId, useState } from 'react';
import { isValidTimeZone } from '../../calc/timeZone';
import { getDb } from '../../db';
import { useT } from '../../i18n';
import { machineTimeZone, PortService, type Port } from '../../services/PortService';
import { useVoyage } from '../../shell/VoyageContext';
import { ReasonField } from '../corrections/ReasonField';
import { EditButton } from './EditDialogs';
import { FormDialog } from './FormDialog';
import { InactiveTag, LifecycleButtons } from './Lifecycle';
import { ListCard } from './ListTabs';

/** FR-02, NFR-13: the ports with their IANA zone; a port is edited with a reason. */
export function PortsTab({ ports, onChanged }: { ports: Port[]; onChanged: () => Promise<void> }) {
  const t = useT();
  const { isViewer } = useVoyage();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Port | null>(null);
  return (
    <>
      <ListCard
        title={t('refs.ports.title', { count: ports.length })}
        addLabel={t('refs.ports.add')}
        onAdd={() => setOpen(true)}
        isEmpty={ports.length === 0}
        empty={{ icon: 'ship', title: t('refs.ports.empty.title'), text: t('refs.ports.empty.text') }}
        testId="refs-ports"
      >
        <table className="data-table">
          <thead>
            <tr>
              <th>{t('refs.ports.col.name')}</th>
              <th className="refs-col-wide">{t('refs.ports.col.code')}</th>
              <th className="refs-col-wide">{t('refs.ports.col.zone')}</th>
              {!isViewer && <th />}
            </tr>
          </thead>
          <tbody>
            {ports.map((p) => (
              <tr key={p.id} data-testid={`refs-port-${p.name}`}>
                <td>
                  {p.name}
                  <InactiveTag item={p} />
                </td>
                <td className="mono muted">{p.code ?? '—'}</td>
                <td className="mono muted" data-testid="refs-port-zone">
                  {p.time_zone ?? <span className="zero">{t('refs.ports.zone_unset')}</span>}
                </td>
                {!isViewer && (
                  <td className="refs-row-actions">
                    <EditButton name={p.name} onClick={() => setEditing(p)} testId={`refs-edit-port-${p.name}`} />
                    <LifecycleButtons table="ports" item={p} onChanged={onChanged} testId={`refs-port-${p.name}`} />
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </ListCard>
      {open && <PortDialog onClose={() => setOpen(false)} onSaved={onChanged} />}
      {editing && <PortDialog port={editing} onClose={() => setEditing(null)} onSaved={onChanged} />}
    </>
  );
}

/** New port, or the edit of one with a reason. */
function PortDialog({ port, onClose, onSaved }: { port?: Port; onClose: () => void; onSaved: () => Promise<void> }) {
  const t = useT();
  const id = useId();
  const [name, setName] = useState(port?.name ?? '');
  const [code, setCode] = useState(port?.code ?? '');
  const [zone, setZone] = useState(port ? (port.time_zone ?? '') : machineTimeZone());
  const [reason, setReason] = useState('');
  return (
    <FormDialog
      title={t(port ? 'corr.port.title' : 'refs.ports.dialog.title')}
      onClose={onClose}
      testId={port ? 'refs-edit-port-dialog' : 'refs-port-dialog'}
      validate={() =>
        !name.trim()
          ? t('refs.ports.error.name')
          : !isValidTimeZone(zone.trim())
            ? t('refs.ports.error.zone')
            : port && !reason.trim()
              ? t('error.correction.reason_required')
              : null
      }
      submit={async () => {
        const service = new PortService(await getDb());
        const values = { name: name.trim(), code: code.trim() || null, time_zone: zone.trim() };
        if (port) await service.update(port.id, values, { reason });
        else await service.create(values);
        await onSaved();
      }}
    >
      <div className="form-grid">
        <div className="field">
          <label className="field-label" htmlFor={`${id}-name`}>{t('refs.ports.name')}</label>
          <input id={`${id}-name`} className="input" value={name} onChange={(e) => setName(e.target.value)} autoFocus data-testid="refs-np-name" />
        </div>
        <div className="field">
          <label className="field-label" htmlFor={`${id}-code`}>{`${t('refs.ports.code')} (${t('refs.optional')})`}</label>
          <input id={`${id}-code`} className="input mono" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} data-testid="refs-np-code" />
        </div>
        <div className="field span-2">
          <label className="field-label" htmlFor={`${id}-zone`}>{t('refs.ports.zone')}</label>
          <input id={`${id}-zone`} className="input mono" value={zone} onChange={(e) => setZone(e.target.value)} data-testid="refs-np-zone" />
          <p className="field-hint">{t('refs.ports.zone_hint')}</p>
        </div>
        {port && <ReasonField value={reason} onChange={setReason} testId="refs-ep-reason" />}
      </div>
    </FormDialog>
  );
}
