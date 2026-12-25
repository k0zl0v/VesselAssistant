import type { HoldCapacityInput } from './types';

export interface OverloadCheckInput {
  hold_volume_m3: number;
  /** SF of the cargo being added. */
  sf: number;
  fill_percent: number;
  current_remain_tons: number;
  /** Volume the cargo aboard takes: Σ tons × SF of each layer, not tons × the SF being added. */
  current_volume_m3: number;
  added_tons: number;
}

export interface OverloadCheckResult {
  /** Tons aboard plus what still fits of the cargo being added; `volume × fill ÷ SF` when the SF is the same. */
  capacity_tons: number;
  projected_remain_tons: number;
  overshoot_tons: number;
  overloads: boolean;
}

/**
 * Predicate: would adding `added_tons` to a hold's existing remaining tonnage
 * push the hold beyond its FillPercent capacity? (TZ §8 rule 2, AT-05.)
 * Layers with different SF are counted each by its own (FR-20): the volume they
 * leave free is what the added cargo has, at its own SF.
 *
 * Floating-point tolerance: an overshoot below 1e-6 is treated as no overload
 * (so adding exactly the remaining capacity does not trip the guard).
 */
export function wouldOverload(input: OverloadCheckInput): OverloadCheckResult {
  const whole = capacityTons({
    hold_volume_m3: input.hold_volume_m3,
    sf: input.sf,
    fill_percent: input.fill_percent,
  });
  const capacity_tons = whole - input.current_volume_m3 / input.sf + input.current_remain_tons;
  const projected_remain_tons = input.current_remain_tons + input.added_tons;
  const rawOvershoot = projected_remain_tons - capacity_tons;
  const overloads = rawOvershoot > 1e-6;
  const overshoot_tons = overloads
    ? Math.round(rawOvershoot * 1000) / 1000
    : 0;
  return {
    capacity_tons,
    projected_remain_tons,
    overshoot_tons,
    overloads,
  };
}

/**
 * Capacity in tons at the configured fill percent.
 * Throws if SF <= 0 — division-by-zero guard (TZ §8 rule 1).
 */
export function capacityTons({
  hold_volume_m3,
  sf,
  fill_percent,
}: HoldCapacityInput): number {
  if (sf <= 0) {
    throw new Error(`SF must be > 0, got ${sf}`);
  }
  if (fill_percent < 0 || fill_percent > 1) {
    throw new Error(`fill_percent must be in [0, 1], got ${fill_percent}`);
  }
  return (hold_volume_m3 * fill_percent) / sf;
}

/** The different SF of the layers aboard one hold, ascending; empty when nothing is left. */
export function layerSfs(layers: readonly { tons: number; sf: number }[]): number[] {
  return [...new Set(layers.filter((l) => l.tons > 0).map((l) => l.sf))].sort((a, b) => a - b);
}

/**
 * One SF for cargo moved from several layers: their volume over their tonnage, to check the room it
 * needs. Never shown: no cargo has this SF. Null without cargo. Layers of one SF give that SF exactly.
 */
export function layersSf(layers: readonly { tons: number; sf: number }[]): number | null {
  const aboard = layers.filter((l) => l.tons > 0);
  const first = aboard[0];
  if (!first) return null;
  if (aboard.every((l) => l.sf === first.sf)) return first.sf;
  const volume = aboard.reduce((s, l) => s + l.tons * l.sf, 0);
  return volume / aboard.reduce((s, l) => s + l.tons, 0);
}

/**
 * Empty space for a single hold. Negative values are NOT clamped here —
 * callers display them as discrepancy (TZ §8 rule 3). The TotalEmpty
 * aggregate is the one that clamps to 0 (TZ §5).
 */
export function emptySpace(
  capacity_tons: number,
  remain_tons: number,
): number {
  return capacity_tons - remain_tons;
}

/** Total empty space across holds, clamping negatives to 0. */
export function totalEmpty(emptySpaces: number[]): number {
  return emptySpaces.reduce((sum, x) => sum + Math.max(0, x), 0);
}

/** Empty volume percent for a hold. */
export function emptyVolumePercent(
  loaded_volume_m3: number,
  hold_volume_m3: number,
): number {
  if (hold_volume_m3 <= 0) {
    throw new Error(`hold volume must be > 0, got ${hold_volume_m3}`);
  }
  return 100 - (loaded_volume_m3 / hold_volume_m3) * 100;
}

/** Crane corrected weight (TZ §5). */
export function correctedWeight(
  scale_weight: number,
  crane_coefficient: number,
): number {
  if (crane_coefficient <= 0) {
    throw new Error(`crane coefficient must be > 0, got ${crane_coefficient}`);
  }
  return scale_weight / crane_coefficient;
}
