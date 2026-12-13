import { describe, expect, it } from 'vitest';
import { isValidTimeZone, localDateTime, utcOffsetLabel } from '../timeZone';

describe('port time zone (NFR-13)', () => {
  it('accepts IANA zones and refuses anything else', () => {
    expect(isValidTimeZone('Europe/Moscow')).toBe(true);
    expect(isValidTimeZone('Asia/Dubai')).toBe(true);
    expect(isValidTimeZone('UTC')).toBe(true);
    expect(isValidTimeZone('MSK+3')).toBe(false);
    expect(isValidTimeZone('')).toBe(false);
    expect(isValidTimeZone('   ')).toBe(false);
  });

  it('gives the wall-clock date and time of an instant in the port zone, the day included', () => {
    const instant = new Date('2026-05-01T22:30:00Z');
    expect(localDateTime(instant, 'Europe/Moscow')).toEqual({ date: '2026-05-02', time: '01:30' });
    expect(localDateTime(instant, 'UTC')).toEqual({ date: '2026-05-01', time: '22:30' });
    expect(localDateTime(instant, 'America/New_York')).toEqual({ date: '2026-05-01', time: '18:30' });
  });

  it('labels the offset of the zone at the instant, DST included', () => {
    expect(utcOffsetLabel(new Date('2026-05-01T12:00:00Z'), 'Europe/Moscow')).toBe('UTC+03:00');
    expect(utcOffsetLabel(new Date('2026-01-15T12:00:00Z'), 'Europe/Berlin')).toBe('UTC+01:00');
    expect(utcOffsetLabel(new Date('2026-07-15T12:00:00Z'), 'Europe/Berlin')).toBe('UTC+02:00');
    expect(utcOffsetLabel(new Date('2026-07-15T12:00:00Z'), 'America/New_York')).toBe('UTC−04:00');
    expect(utcOffsetLabel(new Date('2026-07-15T12:00:00Z'), 'Asia/Kolkata')).toBe('UTC+05:30');
  });
});
