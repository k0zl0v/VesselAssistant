/**
 * The built-in typical SOF events (TZ §10): the seed of the `sof_event_types` reference (migration
 * 0014, FR-02) and the keys `calc/laytime.ts` groups. The form reads the reference, not this list;
 * an operator edits, adds and switches off types on the reference screen (`SofEventTypeService`).
 */
export interface SofCategoryTemplate {
  key: string;
  label: string;
  defaultDescription: string;
}

export const SOF_CATEGORIES: readonly SofCategoryTemplate[] = [
  { key: 'arrival', label: 'Arrival', defaultDescription: 'Vessel arrived at anchorage / port' },
  { key: 'nor_tendered', label: 'NOR tendered', defaultDescription: 'Notice of Readiness tendered' },
  { key: 'nor_accepted', label: 'NOR accepted', defaultDescription: 'Notice of Readiness accepted' },
  { key: 'berthed', label: 'Berthed', defaultDescription: 'Vessel all fast at berth' },
  { key: 'loading_commenced', label: 'Loading commenced', defaultDescription: 'Loading operations commenced' },
  { key: 'loading_completed', label: 'Loading completed', defaultDescription: 'Loading operations completed' },
  { key: 'discharging_commenced', label: 'Discharging commenced', defaultDescription: 'Discharging operations commenced' },
  { key: 'discharging_completed', label: 'Discharging completed', defaultDescription: 'Discharging operations completed' },
  { key: 'shifting', label: 'Shifting', defaultDescription: 'Shifting from / to berth' },
  { key: 'waiting', label: 'Waiting', defaultDescription: 'Vessel waiting' },
  { key: 'weather', label: 'Weather', defaultDescription: 'Weather hold-up' },
  { key: 'formalities', label: 'Formalities', defaultDescription: 'Customs / agent / port formalities' },
  { key: 'bunkering', label: 'Bunkering', defaultDescription: 'Bunkering operations' },
  { key: 'maintenance', label: 'Maintenance', defaultDescription: 'Vessel maintenance / repair' },
  { key: 'cast_off', label: 'Cast off', defaultDescription: 'Vessel cast off' },
  { key: 'departure', label: 'Departure', defaultDescription: 'Vessel sailed' },
  { key: 'other', label: 'Other', defaultDescription: '' },
];

/** The rows migration 0014 seeds into `sof_event_types`; `sof-event-types.test.ts` keeps both equal. */
export const SOF_EVENT_TYPE_SEED: readonly {
  id: string;
  key: string;
  name: null;
  default_description: string | null;
  active: number;
  sort_order: number;
}[] = SOF_CATEGORIES.map((c, i) => ({
  id: `sof-type-${c.key}`,
  key: c.key,
  name: null,
  default_description: c.defaultDescription || null,
  active: 1,
  sort_order: i + 1,
}));
