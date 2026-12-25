import { describe, expect, it } from 'vitest';
import { capacityTons, wouldOverload } from '../capacity';
import { dischargeFromHold } from '../discharge';
import { isCalendarDate, parseDecimal, parseTimeInput } from '../input';
import {
  calendarSpanDays,
  categoryGroup,
  coveredMinutes,
  deriveTimeSheetMilestones,
  durationMinutes,
  findOverlapPairs,
  SOF_GROUPS,
  type SofLikeEvent,
} from '../laytime';
import { formatPercent, roundTo3 } from '../round';
import { findOverlapping, normalizeTime, timeToMinutes } from '../time';
import { isValidTimeZone, utcOffsetLabel } from '../timeZone';
import type { Layer } from '../types';

/** Behaviour rules of the pure calculation layer that the mutation run of PROJ-0021/14 found unpinned. */

describe('roundTo3 and formatPercent', () => {
  it('given an infinite value, when rounded, then it stays infinite (not NaN)', () => {
    expect(roundTo3(Infinity)).toBe(Infinity);
    expect(roundTo3(-Infinity)).toBe(-Infinity);
  });

  it('given zero and negative percents, when formatted, then only a negative value carries the minus sign', () => {
    expect(formatPercent(0)).toBe('0.0 %');
    expect(formatPercent(-0.04)).toBe('0.0 %');
    expect(formatPercent(-12.34)).toBe('−12.3 %');
    expect(formatPercent(44.66)).toBe('44.7 %');
  });
});

describe('capacity and the overload guard', () => {
  it('given a fill percent of 0 or below 0, when capacity is asked, then 0 t is allowed and a negative fill is refused', () => {
    expect(capacityTons({ hold_volume_m3: 1000, sf: 1.25, fill_percent: 0 })).toBe(0);
    expect(() => capacityTons({ hold_volume_m3: 1000, sf: 1.25, fill_percent: -0.1 })).toThrow(/fill_percent/);
  });

  it('given an overshoot of exactly the 1e-6 t tolerance, when checked, then it is not an overload', () => {
    const r = wouldOverload({ hold_volume_m3: 1000, sf: 1, fill_percent: 0, current_remain_tons: 0, current_volume_m3: 0, added_tons: 1e-6 });
    expect(r).toMatchObject({ overloads: false, overshoot_tons: 0 });
    expect(wouldOverload({ hold_volume_m3: 1000, sf: 1, fill_percent: 0, current_remain_tons: 0, current_volume_m3: 0, added_tons: 2e-6 }).overloads).toBe(true);
  });
});

describe('dischargeFromHold — LIFO only inside the named hold', () => {
  const layer = (id: string, hold_id: string, remaining_tons: number, load_sequence: number): Layer => ({
    id,
    hold_id,
    cargo_lot_id: `LOT-${id}`,
    source_vessel: id,
    voyage_id: 'V',
    loaded_tons: remaining_tons,
    remaining_tons,
    load_sequence,
    layer_status: 'active',
  });

  it('given a newer layer in another hold, when hold H1 is discharged, then only H1 layers are written off', () => {
    const layers = [layer('DIANA', 'H1', 1600, 1), layer('OTHER', 'H2', 900, 5), layer('VELES', 'H1', 1200, 2)];
    const allocs = dischargeFromHold('OP', 'H1', 1500, layers);
    expect(allocs.map((a) => [a.source_vessel, a.discharged_tons])).toEqual([
      ['VELES', 1200],
      ['DIANA', 300],
    ]);
    expect(layers.find((l) => l.id === 'OTHER')!.remaining_tons).toBe(900);
  });

  it('given a depleted top layer, when the hold is discharged, then no zero-ton allocation is written for it', () => {
    const layers = [layer('DIANA', 'H1', 1600, 1), layer('VELES', 'H1', 0, 2)];
    const allocs = dischargeFromHold('OP', 'H1', 100, layers);
    expect(allocs).toHaveLength(1);
    expect(allocs[0]).toMatchObject({ source_vessel: 'DIANA', discharged_tons: 100 });
  });
});

describe('SOF time parsing', () => {
  it('given well-formed times, when parsed, then minutes are counted; 24:00 is the end of the day', () => {
    expect(timeToMinutes('10:30')).toBe(630);
    expect(timeToMinutes('7:05')).toBe(425);
    expect(timeToMinutes('24:00')).toBe(1440);
    expect(normalizeTime('7:05')).toBe('07:05');
    expect(normalizeTime('')).toBeNull();
    expect(normalizeTime(null)).toBeNull();
  });

  it.each(['10:60', '25:00', 'x10:30', '10:30x', '10:3', '1:2:30'])(
    'given %s, when parsed, then it is rejected',
    (t) => {
      expect(() => timeToMinutes(t)).toThrow();
    },
  );

  it('given events with an open end or touching intervals, when overlaps are searched, then they are not flagged', () => {
    const ev = (time_from: string | null, time_to: string | null) => ({ event_date: '2026-05-01', time_from, time_to });
    expect([...findOverlapping([ev(null, '11:00'), ev('10:00', '12:00')])]).toEqual([]);
    expect([...findOverlapping([ev('10:00', '12:00'), ev(null, '11:00')])]).toEqual([]);
    expect([...findOverlapping([ev('10:00', '12:00'), ev('08:00', '10:00')])]).toEqual([]);
    expect([...findOverlapping([ev('10:00', '12:00'), ev('08:00', '10:01')])].sort()).toEqual([0, 1]);
  });
});

describe('operator input parsing', () => {
  it('given typed times, when parsed, then only whole well-formed entries are read', () => {
    expect(parseTimeInput('08:59')).toBe('08:59');
    expect(parseTimeInput('0830')).toBe('08:30');
    expect(parseTimeInput('x8:30')).toBe('invalid');
    expect(parseTimeInput('8:30x')).toBe('invalid');
    expect(parseTimeInput('a0830')).toBe('invalid');
    expect(parseTimeInput('123a')).toBe('invalid');
  });

  it('given dates, when checked, then month 0 or 13, day 0 and extra text are rejected', () => {
    expect(isCalendarDate('2026-02-28')).toBe(true);
    for (const bad of ['2026-00-10', '2026-13-10', '2026-01-00', 'x2026-01-01', '2026-01-01x']) {
      expect(isCalendarDate(bad), bad).toBe(false);
    }
  });

  it('given decimals as typed or pasted, when parsed, then separators are read and malformed text is NaN', () => {
    expect(parseDecimal('1 200,5')).toBe(1200.5);
    expect(parseDecimal('1 200')).toBe(1200);
    expect(parseDecimal('1 200.5')).toBe(1200.5);
    expect(parseDecimal('-5')).toBe(-5);
    expect(parseDecimal('5')).toBe(5);
    expect(parseDecimal('12.55')).toBe(12.55);
    expect(parseDecimal('12.')).toBe(12);
    expect(parseDecimal(',55')).toBe(0.55);
    for (const bad of ['x12', '12x', '1,200.5', '', '-', 'a.5', '1.a']) expect(parseDecimal(bad), bad).toBeNaN();
  });
});

describe('time zones', () => {
  it('given a blank zone, when validated, then it is rejected; a known zone is accepted', () => {
    expect(isValidTimeZone('  ')).toBe(false);
    expect(isValidTimeZone('')).toBe(false);
    expect(isValidTimeZone('Europe/Moscow')).toBe(true);
  });

  it('given UTC, when the offset is labelled, then it reads UTC+00:00', () => {
    expect(utcOffsetLabel(new Date(Date.UTC(2026, 11, 13, 12)), 'UTC')).toBe('UTC+00:00');
    expect(utcOffsetLabel(new Date(Date.UTC(2026, 11, 13, 12)), 'America/New_York')).toBe('UTC−05:00');
  });
});

describe('SOF summary figures', () => {
  const ev = (event_date: string, time_from: string | null, time_to: string | null, category: string | null = null): SofLikeEvent => ({
    event_date,
    time_from,
    time_to,
    category,
  });

  it('given an inverted interval, when covered minutes are summed, then it is left out', () => {
    expect(coveredMinutes([ev('2026-05-01', '10:00', '12:00'), ev('2026-05-01', '14:00', '13:00')])).toBe(120);
  });

  it('given an event without a start, when its duration is asked, then there is none', () => {
    expect(durationMinutes(ev('2026-05-01', null, '10:00'))).toBeNull();
    expect(durationMinutes(ev('2026-05-01', '08:00', null))).toBeNull();
  });

  it('given an open event first and touching events, when overlap pairs are listed, then neither is a pair', () => {
    expect(findOverlapPairs([ev('2026-05-01', null, '11:00'), ev('2026-05-01', '10:00', '12:00')])).toEqual([]);
    expect(findOverlapPairs([ev('2026-05-01', '10:00', '12:00'), ev('2026-05-01', '08:00', '10:00')])).toEqual([]);
    expect(findOverlapPairs([ev('2026-05-01', '10:00', '12:00'), ev('2026-05-01', '08:00', '10:30')])).toEqual([{ a: 0, b: 1 }]);
  });

  it('given dates across a short month, when the span is counted, then February has 28 days', () => {
    expect(calendarSpanDays('2026-02-01', '2026-03-01')).toBe(29);
  });

  it('given every journal category, when grouped, then the group is the documented one', () => {
    expect(SOF_GROUPS).toEqual(['loading', 'discharging', 'weather', 'port', 'other']);
    const expected: Record<string, string> = {
      loading_commenced: 'loading',
      loading_completed: 'loading',
      discharging_commenced: 'discharging',
      discharging_completed: 'discharging',
      weather: 'weather',
      arrival: 'port',
      nor_tendered: 'port',
      nor_accepted: 'port',
      berthed: 'port',
      shifting: 'port',
      waiting: 'port',
      formalities: 'port',
      cast_off: 'port',
      departure: 'port',
      something_else: 'other',
    };
    for (const [c, g] of Object.entries(expected)) expect(categoryGroup(c), c).toBe(g);
    expect(categoryGroup(null)).toBe('other');
  });

  it('given a journal in shuffled order with repeats, when milestones are derived, then first/last and start/end follow the rules', () => {
    const events = [
      ev('2026-05-03', '20:00', '21:00', 'loading_commenced'),
      ev('2026-05-02', '16:00', '18:00', 'loading_completed'),
      ev('2026-05-02', '08:00', '09:00', 'loading_commenced'),
      ev('2026-05-02', '06:00', '07:00', 'loading_completed'),
      ev('2026-05-03', '09:00', '10:00', 'loading_completed'),
      ev('2026-05-01', '05:00', '05:30', 'arrival'),
      ev('2026-05-01', '07:00', '07:10', 'arrival'),
      ev('2026-05-01', '05:40', '05:50', 'nor_tendered'),
      ev('2026-05-01', '09:00', '09:10', 'nor_tendered'),
      ev('2026-05-01', '10:00', '10:20', 'nor_accepted'),
      ev('2026-05-01', '11:00', '11:20', 'nor_accepted'),
      ev('2026-05-01', '13:00', '13:30', 'berthed'),
      ev('2026-05-01', '12:00', '12:40', 'berthed'),
      ev('2026-05-02', '01:00', '01:30', 'berthed'),
      ev('2026-05-04', '10:00', '10:30', 'departure'),
      ev('2026-05-04', '08:00', '08:30', 'departure'),
    ];
    const m = deriveTimeSheetMilestones(events);
    expect(m.arrived).toEqual({ date: '2026-05-01', time: '05:00' });
    expect(m.nor_tendered).toEqual({ date: '2026-05-01', time: '05:40' });
    expect(m.nor_accepted).toEqual({ date: '2026-05-01', time: '10:00' });
    expect(m.berthed).toEqual({ date: '2026-05-01', time: '13:30' });
    expect(m.loading_commenced).toEqual({ date: '2026-05-02', time: '08:00' });
    expect(m.loading_completed).toEqual({ date: '2026-05-03', time: '10:00' });
    expect(m.sailed).toEqual({ date: '2026-05-04', time: '10:00' });
    expect(m.discharging_commenced).toBeNull();
  });

  it('given the same journal in chronological and in reverse order, when milestones are derived, then both give the same answer', () => {
    const forward = [
      ev('2026-05-01', '05:00', '05:30', 'arrival'),
      ev('2026-05-01', '07:00', '07:10', 'arrival'),
      ev('2026-05-01', '12:00', '12:40', 'berthed'),
      ev('2026-05-01', '13:00', '13:30', 'berthed'),
      ev('2026-05-02', '08:00', '09:00', 'loading_commenced'),
      ev('2026-05-02', '16:00', '18:00', 'loading_completed'),
      ev('2026-05-03', '08:00', '09:00', 'loading_commenced'),
      ev('2026-05-03', '16:00', '19:00', 'loading_completed'),
      ev('2026-05-04', '08:00', '08:30', 'departure'),
      ev('2026-05-04', '10:00', '10:30', 'departure'),
    ];
    const expected = {
      arrived: { date: '2026-05-01', time: '05:00' },
      berthed: { date: '2026-05-01', time: '13:30' },
      loading_commenced: { date: '2026-05-02', time: '08:00' },
      loading_completed: { date: '2026-05-03', time: '19:00' },
      sailed: { date: '2026-05-04', time: '10:00' },
    };
    expect(deriveTimeSheetMilestones(forward)).toMatchObject(expected);
    expect(deriveTimeSheetMilestones([...forward].reverse())).toMatchObject(expected);
    const shuffled = [forward[5]!, forward[0]!, forward[9]!, forward[2]!, forward[7]!, forward[1]!, forward[4]!, forward[8]!, forward[3]!, forward[6]!];
    expect(deriveTimeSheetMilestones(shuffled)).toMatchObject(expected);
  });

  it('given two «berthed» lines with the same start, when milestones are derived, then the journal order breaks the tie', () => {
    const m = deriveTimeSheetMilestones([
      ev('2026-05-01', '12:00', '13:00', 'berthed'),
      ev('2026-05-01', '12:00', '13:30', 'berthed'),
    ]);
    expect(m.berthed).toEqual({ date: '2026-05-01', time: '13:30' });
  });

  it('given only group events without commenced/completed, when milestones are derived, then the group edges are used', () => {
    const m = deriveTimeSheetMilestones([
      ev('2026-05-02', '12:00', '14:00', 'discharging_completed'),
      ev('2026-05-02', '08:00', '09:00', 'discharging_completed'),
    ]);
    expect(m.discharging_commenced).toEqual({ date: '2026-05-02', time: '08:00' });
    expect(m.discharging_completed).toEqual({ date: '2026-05-02', time: '14:00' });
  });
});
