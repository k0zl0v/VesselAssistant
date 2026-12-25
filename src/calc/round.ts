/**
 * Three decimals the way Excel `ROUND(x, 3)` does: on the 15 significant digits Excel keeps, half away
 * from zero. `Math.round(x * 1000) / 1000` differs twice: it rounds −0.0005 up to −0, and `1.0005 * 1000`
 * is 1000.4999999999999 in IEEE 754, so the half is lost before rounding. Never returns −0.
 */
export const roundTo3 = (x: number): number => {
  if (!Number.isFinite(x)) return x;
  const [mantissa, exp = '0'] = Math.abs(x).toPrecision(15).split('e');
  const r = Number(`${Math.round(Number(`${mantissa}e${Number(exp) + 3}`))}e-3`);
  return x < 0 && r !== 0 ? -r : r;
};

/** U+202F: groups thousands without breaking a paste into Excel. */
export const THIN_NBSP = ' ';
/** U+2212: a negative remain is a plan/fact mismatch (TZ §8.3), not a hyphen. */
export const MINUS = '−';

const groupThousands = (digits: string): string =>
  digits.replace(/\B(?=(\d{3})+(?!\d))/g, THIN_NBSP);

export const formatTons = (x: number): string => {
  const r = roundTo3(x);
  const [int, frac] = Math.abs(r).toFixed(3).split('.') as [string, string];
  return `${r < 0 ? MINUS : ''}${groupThousands(int)}.${frac}`;
};

/** SF of the layers of a hold: `1.300 / 1.500`. */
export const formatSfs = (sfs: readonly number[]): string => [...new Set(sfs.map((sf) => sf.toFixed(3)))].join(' / ');

/** One decimal and a non-breaking space before the sign: `58.0 %`. */
export const formatPercent = (x: number): string => {
  const r = Math.round(x * 10) / 10;
  return `${r < 0 ? MINUS : ''}${Math.abs(r).toFixed(1)} %`;
};
