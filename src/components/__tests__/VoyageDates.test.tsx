/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { VoyageDates } from '../VoyageDates';
import { DEMO_SOF } from '../../fixtures/kavkaz-iv-demo';
import { __resetForTests, setLang } from '../../i18n';

const journal = DEMO_SOF.map((e) => ({ event_date: e.date, time_from: e.from, time_to: e.to, category: e.category }));
const text = (key: string) => screen.getByTestId(`voyage-date-${key}`).textContent;

describe('VoyageDates (FR-01: the dates of a voyage come from the SOF journal)', () => {
  beforeEach(() => setLang('ru'));
  afterEach(() => {
    cleanup();
    __resetForTests();
  });

  it('given the control journal, when the voyage is shown, then berthed is 01.05 04:00 and loading commenced 19.04 14:25', () => {
    render(<VoyageDates events={journal} />);
    expect(text('berthed')).toBe('Ошвартован01.05.2026 04:00');
    expect(text('loading_commenced')).toBe('Погрузка начата19.04.2026 14:25');
    expect(text('discharging_commenced')).toBe('Выгрузка начата20.04.2026 01:10');
  });

  it('given a journal without a milestone, when the voyage is shown, then the date reads as not filled in', () => {
    render(<VoyageDates events={[{ event_date: '2026-05-02', time_from: null, time_to: null, category: 'arrival' }]} />);
    expect(text('arrived')).toBe('Прибытие на рейд02.05.2026');
    for (const key of ['nor_tendered', 'nor_accepted', 'berthed', 'loading_commenced', 'loading_completed', 'discharging_commenced', 'discharging_completed', 'sailed']) {
      expect(text(key), key).toContain('не заполнено');
    }
  });
});
