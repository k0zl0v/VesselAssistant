/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { DailyTotals } from '../DailyTotals';
import { __resetForTests, setLang } from '../../i18n';

describe('DailyTotals (FR-05)', () => {
  beforeEach(() => setLang('ru'));
  afterEach(() => {
    cleanup();
    __resetForTests();
  });
  const cells = (date: string) =>
    [...screen.getByTestId(`daily-${date}`).querySelectorAll('td')].map((c) => c.textContent?.replace(/\u202F/g, ' '));

  it('given a day with 1200 t loaded and 500 t discharged, when shown, then it reads loaded, discharged and +700.000', () => {
    render(
      <DailyTotals
        days={[
          { date: '2026-05-01', loaded_tons: 1200, discharged_tons: 500, net_tons: 700 },
          { date: '2026-05-02', loaded_tons: 0, discharged_tons: 300, net_tons: -300 },
          { date: '2026-05-03', loaded_tons: 0.1, discharged_tons: 0.1, net_tons: 0 },
        ]}
      />,
    );
    expect(cells('2026-05-01')).toEqual(['01.05.2026', '1 200.000', '500.000', '+700.000']);
    expect(cells('2026-05-02')).toEqual(['02.05.2026', '—', '300.000', '−300.000']);
    expect(cells('2026-05-03')[3]).toBe('0.000');
  });

  it('given a voyage without operations, when shown, then there is no table', () => {
    render(<DailyTotals days={[]} />);
    expect(screen.queryByTestId('daily-totals')).toBeNull();
  });
});
