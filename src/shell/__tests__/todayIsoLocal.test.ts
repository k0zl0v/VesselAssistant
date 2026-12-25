import { afterEach, describe, expect, it, vi } from 'vitest';
import { today as craneToday } from '../../components/cranes/modes';
import { today as ogvToday } from '../../components/ogv/format';
import { todayIsoLocal } from '../format';

describe('todayIsoLocal — the date every form offers', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it('FR-05: given 22:00 UTC of 1 May, when the port is at UTC+3, then every form offers 2 May', () => {
    vi.stubEnv('TZ', 'Europe/Moscow');
    vi.useFakeTimers({ now: new Date('2026-05-01T22:00:00Z'), toFake: ['Date'] });
    expect([todayIsoLocal(), ogvToday(), craneToday()]).toEqual(['2026-05-02', '2026-05-02', '2026-05-02']);
  });
});
