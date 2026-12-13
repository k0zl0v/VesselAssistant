import { describe, expect, it } from 'vitest';
import { clockTime, formatDecimalInput, isCalendarDate, nextIsoDate, parseDecimal, parseTimeInput } from '../input';

describe('parseDecimal (one numeric field for tons and weights)', () => {
  it('reads a decimal comma and a decimal point alike', () => {
    expect(parseDecimal('1200,5')).toBe(1200.5);
    expect(parseDecimal('1200.5')).toBe(1200.5);
    expect(parseDecimal(',5')).toBe(0.5);
    expect(parseDecimal('12.')).toBe(12);
  });

  it('ignores space, NBSP and the narrow NBSP the app prints between digit groups', () => {
    expect(parseDecimal('1 200,500')).toBe(1200.5);
    expect(parseDecimal('4 082.000')).toBe(4082);
    expect(parseDecimal(' 15 000 ')).toBe(15000);
  });

  it('rejects empty and malformed text instead of guessing', () => {
    expect(parseDecimal('')).toBeNaN();
    expect(parseDecimal('   ')).toBeNaN();
    expect(parseDecimal('1,200.5')).toBeNaN();
    expect(parseDecimal('12a')).toBeNaN();
    expect(parseDecimal('1e3')).toBeNaN();
    expect(parseDecimal('.')).toBeNaN();
  });

  it('keeps a minus sign for the fields that allow it', () => {
    expect(parseDecimal('-1,5')).toBe(-1.5);
  });

  it('formats on blur to the field precision, leaves unparsable text as typed', () => {
    expect(formatDecimalInput('1200,5', 3)).toBe('1200.500');
    expect(formatDecimalInput('abc', 3)).toBe('abc');
  });
});

describe('parseTimeInput (fast SOF entry)', () => {
  it('reads 0830, 830, 8.30, 8,30, 8 30, 8:30 and 08:30 as 08:30', () => {
    for (const raw of ['0830', '830', '8.30', '8,30', '8 30', '8:30', '08:30']) expect(parseTimeInput(raw)).toBe('08:30');
  });

  it('reads a bare hour as the full hour', () => {
    expect(parseTimeInput('8')).toBe('08:00');
    expect(parseTimeInput('16')).toBe('16:00');
  });

  it('keeps 24:00 as the end of the day and 0000 as midnight', () => {
    expect(parseTimeInput('2400')).toBe('24:00');
    expect(parseTimeInput('0000')).toBe('00:00');
  });

  it('empty is no time; out-of-range and garbage are invalid', () => {
    expect(parseTimeInput('  ')).toBeNull();
    for (const raw of ['2430', '25:00', '1260', '12:5', 'abc', '12345', '8.3']) expect(parseTimeInput(raw)).toBe('invalid');
  });

  it('clockTime prints local HH:MM', () => {
    expect(clockTime(new Date(2026, 11, 13, 4, 7))).toBe('04:07');
  });
});

describe('isCalendarDate (S-17: a measurement date is a real day)', () => {
  it('accepts real days, leap day included', () => {
    expect(isCalendarDate('2025-01-31')).toBe(true);
    expect(isCalendarDate('2028-02-29')).toBe(true);
  });

  it('rejects 2025-13-45, 2026-02-30, 2027-02-29 and non-ISO text', () => {
    for (const v of ['2025-13-45', '2026-02-30', '2027-02-29', '2026-00-10', '2026-04-31', '13.12.2026', '2026-1-1']) {
      expect(isCalendarDate(v)).toBe(false);
    }
  });

  it('nextIsoDate crosses month and year ends', () => {
    expect(nextIsoDate('2026-12-31')).toBe('2027-01-01');
    expect(nextIsoDate('2028-02-28')).toBe('2028-02-29');
  });
});
