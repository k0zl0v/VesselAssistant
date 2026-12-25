import { describe, expect, it } from 'vitest';
import {
  capacityTons,
  correctedWeight,
  emptySpace,
  emptyVolumePercent,
  totalEmpty,
  layerSfs,
  layersSf,
  wouldOverload,
} from '../capacity';

describe('capacityTons', () => {
  it('computes capacity at 0.98 fill percent', () => {
    expect(capacityTons({ hold_volume_m3: 1000, sf: 1.25, fill_percent: 0.98 }))
      .toBeCloseTo(784, 3);
  });

  it('throws on SF = 0', () => {
    expect(() =>
      capacityTons({ hold_volume_m3: 1000, sf: 0, fill_percent: 0.98 }),
    ).toThrow(/SF must be > 0/);
  });

  it('throws on fill_percent out of range', () => {
    expect(() =>
      capacityTons({ hold_volume_m3: 1000, sf: 1.25, fill_percent: 1.5 }),
    ).toThrow(/fill_percent/);
  });
});

describe('emptySpace and totalEmpty', () => {
  it('emptySpace can be negative (per-hold discrepancy is preserved)', () => {
    expect(emptySpace(100, 150)).toBe(-50);
  });

  it('totalEmpty clamps negatives to 0 in the sum', () => {
    expect(totalEmpty([100, -50, 200])).toBe(300);
  });
});

describe('emptyVolumePercent', () => {
  it('matches Excel formula', () => {
    expect(emptyVolumePercent(800, 1000)).toBe(20);
  });

  it('throws on zero hold volume', () => {
    expect(() => emptyVolumePercent(0, 0)).toThrow(/hold volume/);
  });
});

describe('wouldOverload', () => {
  // KAVKAZ IV Hold 3: volume 10749.8, sf 1.44, fill 0.98
  // capacity = 10749.8 * 0.98 / 1.44 = 7315.836111...
  const HOLD = { hold_volume_m3: 10749.8, sf: 1.44, fill_percent: 0.98 };

  it('AT-05: adding tons that exactly reach 98% capacity does NOT overload', () => {
    // 2825 already loaded; remaining headroom ~ 4490.836 t. Add 4490 → fits.
    const r = wouldOverload({
      ...HOLD,
      current_remain_tons: 2825,
      current_volume_m3: 2825 * 1.44,
      added_tons: 4490,
    });
    expect(r.overloads).toBe(false);
    expect(r.overshoot_tons).toBe(0);
    expect(r.capacity_tons).toBeCloseTo(7315.836, 3);
  });

  it('AT-05: 1 t too much overshoots by ~0.164 t', () => {
    const r = wouldOverload({
      ...HOLD,
      current_remain_tons: 2825,
      current_volume_m3: 2825 * 1.44,
      added_tons: 4491,
    });
    expect(r.overloads).toBe(true);
    expect(r.overshoot_tons).toBeCloseTo(0.164, 3);
    expect(r.projected_remain_tons).toBeCloseTo(7316, 3);
  });

  it('throws on SF = 0 (delegates to capacityTons)', () => {
    expect(() =>
      wouldOverload({
        hold_volume_m3: 1000,
        sf: 0,
        fill_percent: 0.98,
        current_remain_tons: 0,
        current_volume_m3: 0 * 0,
        added_tons: 100,
      }),
    ).toThrow(/SF must be > 0/);
  });

  it('current already at capacity, added_tons = 0 → no overload', () => {
    const r = wouldOverload({
      ...HOLD,
      current_remain_tons: 7315.836,
      current_volume_m3: 7315.836 * 1.44,
      added_tons: 0,
    });
    expect(r.overloads).toBe(false);
    expect(r.overshoot_tons).toBe(0);
  });

  it('floating-point edge: 1e-7 t over → not an overload', () => {
    const r = wouldOverload({
      hold_volume_m3: 1000,
      sf: 1.25,
      fill_percent: 0.98,
      current_remain_tons: 784,
      current_volume_m3: 784 * 1.25,
      added_tons: 0.0000001,
    });
    expect(r.overloads).toBe(false);
    expect(r.overshoot_tons).toBe(0);
  });
});

describe('S-2 scenario: TIGHT BARGE hold 1 (1000 m³, SF 1.25), lot A 500 t + lot B 285 t', () => {
  it('chains wouldOverload → emptySpace → totalEmpty to the scenario\'s own numbers', () => {
    const r = wouldOverload({
      hold_volume_m3: 1000,
      sf: 1.25,
      fill_percent: 0.98,
      current_remain_tons: 500,
      current_volume_m3: 500 * 1.25,
      added_tons: 285,
    });
    expect(r.capacity_tons).toBeCloseTo(784, 3);
    expect(r.projected_remain_tons).toBeCloseTo(785, 3); // RemainHold[1] per scenarios.md S-2
    expect(r.overshoot_tons).toBeCloseTo(1, 3);
    expect(r.overloads).toBe(true);

    const empty98 = emptySpace(r.capacity_tons, r.projected_remain_tons);
    expect(empty98).toBeCloseTo(-1, 3); // EmptySpace98[1]

    // TotalEmpty98 treats hold 1's negative empty space as zero, not as a subtraction.
    expect(totalEmpty([empty98, 500])).toBeCloseTo(500, 3);
  });
});

describe('correctedWeight', () => {
  it('divides scale weight by crane coefficient', () => {
    expect(correctedWeight(100, 0.95)).toBeCloseTo(105.263, 3);
  });

  it('throws on non-positive coefficient', () => {
    expect(() => correctedWeight(100, 0)).toThrow(/crane coefficient/);
  });
});

describe('layers with different SF in one hold: each counted by its own SF, then summed', () => {
  it('given 1000 t of SF 1.3 and 1000 t of SF 1.5, when the SF of the hold is read, then it is 2800 m³ over 2000 t = 1.4', () => {
    expect(layersSf([{ tons: 1000, sf: 1.3 }, { tons: 1000, sf: 1.5 }])).toBeCloseTo(1.4, 12);
  });

  it('given different tonnage per layer, when the SF of the hold is read, then the layers weigh by tonnage', () => {
    expect(layersSf([{ tons: 3000, sf: 1.3 }, { tons: 1000, sf: 1.5 }])).toBeCloseTo(1.35, 12);
  });

  it('given layers of one SF, when the SF of the hold is read, then it is that SF without rounding noise', () => {
    // The plain average of these layers is 1.2259999999999998.
    expect(layersSf([{ tons: 1003, sf: 1.226 }, { tons: 1287, sf: 1.226 }, { tons: 1712, sf: 1.226 }])).toBe(1.226);
  });

  it('given no cargo left, when the SF of the hold is read, then there is none', () => {
    expect(layersSf([])).toBeNull();
    expect(layersSf([{ tons: 0, sf: 1.3 }])).toBeNull();
  });

  it('given an emptied layer of another SF, when the SF of the hold is read, then it does not count', () => {
    expect(layersSf([{ tons: 0, sf: 1.3 }, { tons: 500, sf: 1.5 }])).toBe(1.5);
  });

  it('AT-05: given 4000 t of SF 1.3 in 10 000 m³, when a lot of SF 1.5 is added, then 3066.667 t of it fit', () => {
    const hold = { hold_volume_m3: 10_000, sf: 1.5, fill_percent: 0.98, current_remain_tons: 4000, current_volume_m3: 5200 };
    const over = wouldOverload({ ...hold, added_tons: 3067 });
    expect(over.capacity_tons).toBeCloseTo(7066.667, 3);
    expect(over.projected_remain_tons).toBe(7067);
    expect(over.overloads).toBe(true);
    expect(over.overshoot_tons).toBe(0.333);
    expect(wouldOverload({ ...hold, added_tons: 3066 }).overloads).toBe(false);
  });
});

describe('layerSfs (FR-20: the SF a hold shows)', () => {
  it('given layers in loading order, when listed, then each SF aboard is there once, ascending, and an emptied layer is not', () => {
    expect(layerSfs([{ tons: 10, sf: 1.5 }, { tons: 20, sf: 1.3 }, { tons: 5, sf: 1.4 }, { tons: 7, sf: 1.3 }, { tons: 0, sf: 1.1 }])).toEqual([1.3, 1.4, 1.5]);
    expect(layerSfs([{ tons: 0, sf: 1.3 }])).toEqual([]);
  });
});
