/**
 * Cargo colour is data-driven, so it goes through an explicit map onto tokens
 * (ui-kit: SFM → --cargo-sfm, WHEAT → --cargo-wheat, anything else → fallback).
 */
type CargoKey = 'sfm' | 'wheat' | 'fallback';

function cargoKey(name: string | null | undefined): CargoKey {
  const n = (name ?? '').toUpperCase();
  if (n.includes('SFM')) return 'sfm';
  if (n.includes('WHEAT')) return 'wheat';
  return 'fallback';
}

export function cargoColor(name: string | null | undefined): string {
  return `var(--cargo-${cargoKey(name)})`;
}

/**
 * Text drawn on a cargo fill: light on SFM and the fallback, dark on WHEAT —
 * white on the wheat fill is 2.6:1, below WCAG AA. Set it as `--layer-ink`.
 */
export function cargoInk(name: string | null | undefined): string {
  return `var(--cargo-${cargoKey(name)}-ink)`;
}
