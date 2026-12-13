import { useEffect, useState } from 'react';
import { getDb } from '../../db';
import { SofEventTypeService, type SofEventType } from '../../services/SofEventTypeService';
import { rememberSofEventTypes } from './labels';

/**
 * The typical SOF events of the reference (FR-02): `active` for the form, `all` for labels of events
 * whose type was switched off later. Empty until read; `version` re-reads after an edit.
 */
export function useSofEventTypes(version?: unknown): { all: SofEventType[]; active: SofEventType[] } {
  const [all, setAll] = useState<SofEventType[]>([]);
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const types = await new SofEventTypeService(await getDb()).list({ includeInactive: true });
        rememberSofEventTypes(types);
        if (alive) setAll(types);
      } catch {
        // Labels fall back to the built-in names; the page shows its own read errors.
      }
    })();
    return () => {
      alive = false;
    };
  }, [version]);
  return { all, active: all.filter((ty) => ty.active === 1) };
}
