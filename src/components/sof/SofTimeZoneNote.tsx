import { utcOffsetLabel } from '../../calc/timeZone';
import { useT } from '../../i18n';
import { machineTimeZone } from '../../services/PortService';
import type { VoyageData } from '../../shell/VoyageContext';

/**
 * NFR-13: the zone the voyage's times are kept in — the loading port's, else the discharging port's,
 * else (a port without a zone, a voyage without ports) this computer's.
 */
export function voyageTimeZone(data: Pick<VoyageData, 'loadingPort' | 'dischargingPort'>): { zone: string; fromPort: boolean } {
  const zone = data.loadingPort?.time_zone ?? data.dischargingPort?.time_zone ?? null;
  return zone ? { zone, fromPort: true } : { zone: machineTimeZone(), fromPort: false };
}

/** The line above the SOF journal that says which local time its times are. */
export function SofTimeZoneNote({ data, now = new Date() }: { data: Pick<VoyageData, 'loadingPort' | 'dischargingPort'>; now?: Date }) {
  const t = useT();
  const { zone, fromPort } = voyageTimeZone(data);
  const offset = utcOffsetLabel(now, zone);
  return (
    <p className="field-hint sof-time-zone" data-testid="sof-time-zone">
      {fromPort ? t('sof.time_zone', { zone, offset }) : t('sof.time_zone_machine', { zone, offset })}
    </p>
  );
}
