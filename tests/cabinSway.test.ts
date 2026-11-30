import { describe, expect, it } from 'vitest';
import { CabinSway, CABIN_SWAY } from '../src/vehicles/cabinSway';

const DT = 1 / 120;
/** `seconds` of steady acceleration `a` (m/s², along its nose; braking negative): its pitch after, its deepest. */
const run = (c: CabinSway, seconds: number, a: number) => {
  let most = -Infinity;
  let least = Infinity;
  for (let t = 0; t < seconds - 1e-9; t += DT) {
    c.update(DT, a);
    most = Math.max(most, c.pitch);
    least = Math.min(least, c.pitch);
  }
  return { most, least };
};
const deg = (r: number) => (r * 180) / Math.PI;

describe('cabin sway', () => {
  it('standing on the brakes, the cabin settles nose down by CABIN_SWAY.perDecel a m/s²', () => {
    for (const a of [3, 6, 9]) {
      const c = new CabinSway();
      run(c, 5, -a);
      expect(deg(c.pitch)).toBeCloseTo(CABIN_SWAY.perDecel * a, 1);
    }
  });

  it('dives past where it settles, then rocks back past level once it stops (the brakes let go)', () => {
    const c = new CabinSway();
    const { most } = run(c, 3, -6);
    expect(most).toBeGreaterThan(c.pitch * 1.1);
    const { least } = run(c, 2, 0);
    expect(deg(least)).toBeLessThan(-0.3);
    run(c, 4, 0);
    expect(Math.abs(deg(c.pitch))).toBeLessThan(0.05);
  });

  it('a crash (a jolt far past braking) tips it no further than CABIN_SWAY.most', () => {
    const c = new CabinSway();
    const { most, least } = run(c, 0.2, -300);
    expect(deg(most)).toBeLessThanOrEqual(CABIN_SWAY.most + 1e-9);
    const back = new CabinSway();
    expect(deg(run(back, 0.2, 300).least)).toBeGreaterThanOrEqual(-CABIN_SWAY.most - 1e-9);
    expect(least).toBeGreaterThanOrEqual(-1e-9);
  });

  it('accelerating, it leans back', () => {
    const c = new CabinSway();
    run(c, 5, 1.5);
    expect(c.pitch).toBeLessThan(0);
  });
});
