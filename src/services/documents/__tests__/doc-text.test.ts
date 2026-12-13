import { describe, expect, it } from 'vitest';
import { cargoLabel, momentText, proteinText, SHEET_TIME_FIELDS } from '../model';
import { formatLocalStamp } from '../localTime';
import { craneModeText, DOC_LANGS, docT, fixed1, fixed3, sofCategoryText, voyageStatusText } from '../text';

describe('document text helpers', () => {
  it('given a tonnage, when printed with fixed3, then it has exactly three decimals rounded half up', () => {
    expect(fixed3(1177)).toBe('1177.000');
    expect(fixed3(23683.9554)).toBe('23683.955');
    expect(fixed3(0.0005)).toBe('0.001');
    expect(fixed3(-429.0289)).toBe('-429.029');
  });

  it('given a percentage, when printed with fixed1, then it has exactly one decimal', () => {
    expect(fixed1(44.66)).toBe('44.7');
    expect(fixed1(12)).toBe('12.0');
    expect(fixed1(0.04)).toBe('0.0');
  });

  it('given the two document languages, when listed, then they are en and ru in that order', () => {
    expect(DOC_LANGS).toEqual(['en', 'ru']);
  });

  it('given parameters, when a key is translated, then every placeholder is replaced in the chosen language', () => {
    expect(docT('en', 'doc.page', { n: 2, total: 5 })).not.toContain('{');
    expect(docT('ru', 'voyage.status.closed')).toBe('закрыт');
    expect(docT('en', 'voyage.status.closed')).toBe('closed');
  });

  it('given a voyage status, when printed, then open and closed are translated and anything else is kept', () => {
    expect(voyageStatusText('en', 'open')).toBe('open');
    expect(voyageStatusText('ru', 'open')).toBe('открыт');
    expect(voyageStatusText('en', 'closed')).toBe('closed');
    expect(voyageStatusText('ru', 'closed')).toBe('закрыт');
    expect(voyageStatusText('ru', 'archived')).toBe('archived');
  });

  it('given a SOF category, when printed, then the operator name wins, a built-in type is translated, an unknown key is kept', () => {
    expect(sofCategoryText('en', null)).toBe('');
    expect(sofCategoryText('en', '')).toBe('');
    expect(sofCategoryText('ru', 'arrival')).toBe('Прибытие');
    expect(sofCategoryText('en', 'arrival')).toBe('Arrival');
    expect(sofCategoryText('en', 'arrival', new Map([['arrival', 'Anchored at Kavkaz roads']]))).toBe('Anchored at Kavkaz roads');
    expect(sofCategoryText('en', 'arrival', new Map([['other', 'X']]))).toBe('Arrival');
    expect(sofCategoryText('en', 'custom_bunkering')).toBe('custom_bunkering');
  });

  it('given a crane mode, when printed, then it reads as the operator calls it in each language', () => {
    expect(craneModeText('en', 'direct')).toBe('Direct transfer');
    expect(craneModeText('ru', 'from_own')).toBe('ИЗ СЕБЯ');
  });

  it('given a protein percent, when printed, then it has one decimal and a % sign; no protein prints nothing', () => {
    expect(proteinText(12.5)).toBe('12.5%');
    expect(proteinText(11)).toBe('11.0%');
    expect(proteinText(null)).toBe('');
  });

  it('given lots of two cargoes and grades, when labelled, then grades follow the load order and cargoes join with « + »', () => {
    expect(
      cargoLabel([
        { cargo_name: 'WHEAT', protein_percent: 12.5, load_sequence: 2 },
        { cargo_name: 'WHEAT', protein_percent: 11.5, load_sequence: 1 },
        { cargo_name: 'WHEAT', protein_percent: 12.5, load_sequence: 3 },
        { cargo_name: 'SFM', protein_percent: null, load_sequence: 4 },
      ]),
    ).toBe('WHEAT 11.5% / 12.5% + SFM');
  });

  it('given a SOF moment, when printed, then date and time join with a space and a missing time leaves no trailing space', () => {
    expect(momentText({ date: '2026-05-01', time: '22:00' })).toBe('2026-05-01 22:00');
    expect(momentText({ date: '2026-05-01', time: null })).toBe('2026-05-01');
    expect(momentText(null)).toBeNull();
  });

  it('given the Standard Time Sheet form, when its time fields are listed, then their numbers and milestones are in the printed order', () => {
    expect(SHEET_TIME_FIELDS).toEqual([
      { no: 16, milestone: 'arrived' },
      { no: 15, milestone: 'nor_tendered' },
      { no: 18, milestone: 'nor_accepted' },
      { no: 5, milestone: 'berthed' },
      { no: 6, milestone: 'loading_commenced' },
      { no: 7, milestone: 'loading_completed' },
      { no: 9, milestone: 'discharging_commenced' },
      { no: 10, milestone: 'discharging_completed' },
      { no: 11, milestone: null },
      { no: 12, milestone: 'sailed' },
    ]);
  });

  it('given a single-digit month, day, hour and minute, when stamped, then each is zero-padded to two digits', () => {
    const s = formatLocalStamp(new Date(2026, 0, 2, 3, 4, 0));
    expect(s.startsWith('2026-01-02 03:04 UTC')).toBe(true);
  });
});
