export interface DailyOperation {
  /** Calendar date of the operation in the local time of the port, as the operator recorded it. */
  event_date: string;
  type: 'loading' | 'discharge' | 'shifting';
  tons: number;
}

export interface DailyTotal {
  date: string;
  loaded_tons: number;
  discharged_tons: number;
  /** Change of the tonnage aboard: loaded − discharged. */
  net_tons: number;
}

/**
 * What every calendar day did to the cargo aboard (FR-05), one row per day with a loading or a
 * discharge, ascending. A shifting between holds changes nothing aboard. Rounding is left to the display.
 */
export function dailyTotals(ops: readonly DailyOperation[]): DailyTotal[] {
  const byDate = new Map<string, DailyTotal>();
  for (const op of ops) {
    if (op.type === 'shifting') continue;
    const day = byDate.get(op.event_date) ?? { date: op.event_date, loaded_tons: 0, discharged_tons: 0, net_tons: 0 };
    if (op.type === 'loading') day.loaded_tons += op.tons;
    else day.discharged_tons += op.tons;
    day.net_tons = day.loaded_tons - day.discharged_tons;
    byDate.set(op.event_date, day);
  }
  return [...byDate.values()].sort((a, b) => (a.date < b.date ? -1 : 1));
}
