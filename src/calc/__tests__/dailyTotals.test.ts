import { describe, expect, it } from 'vitest';
import { dailyTotals } from '../dailyTotals';

const op = (event_date: string, type: 'loading' | 'discharge' | 'shifting', tons: number) => ({ event_date, type, tons });

describe('dailyTotals (FR-05: what a calendar day did to the cargo aboard)', () => {
  it('given 1200 t loaded and 500 t discharged on 1 May, when totalled, then the day has all three figures and +700 t', () => {
    expect(dailyTotals([op('2026-05-01', 'loading', 800), op('2026-05-01', 'discharge', 500), op('2026-05-01', 'loading', 400)])).toEqual([
      { date: '2026-05-01', loaded_tons: 1200, discharged_tons: 500, net_tons: 700 },
    ]);
  });

  it('given operations of several days in any order, when totalled, then each day has its row, the earliest first, and a day without operations has none', () => {
    expect(dailyTotals([op('2026-05-03', 'discharge', 300), op('2026-04-30', 'loading', 1000)])).toEqual([
      { date: '2026-04-30', loaded_tons: 1000, discharged_tons: 0, net_tons: 1000 },
      { date: '2026-05-03', loaded_tons: 0, discharged_tons: 300, net_tons: -300 },
    ]);
  });

  it('given days recorded out of order, when totalled, then the rows go by date', () => {
    const days = ['2026-05-02', '2026-05-01', '2026-05-04', '2026-05-03'];
    expect(dailyTotals(days.map((d) => op(d, 'loading', 1))).map((r) => r.date)).toEqual([...days].sort());
  });

  it('given a shifting between holds, when totalled, then it changes nothing aboard and makes no row', () => {
    expect(dailyTotals([op('2026-05-01', 'shifting', 250)])).toEqual([]);
    expect(dailyTotals([])).toEqual([]);
  });
});
