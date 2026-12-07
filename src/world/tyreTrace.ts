import * as THREE from 'three';
import type { ChassisWheel } from '../vehicles/tyreChassis';

/**
 * A tyre braking under the ABS (rolling at its limit - not sliding): faint marks and a little smoke, the user's call (a
 * real one leaves light marks on a hard stop). None under `from` km/h, rising to `mark` (of a full skid's) and `smoke`
 * (the smoke's slip, m/s: TireSmoke puffs from 3) at `full` km/h. Its squeal (of a full squeal's loudness) on its own:
 * none under `squealFrom` km/h, `squeal` at `squealFull` - as loud as a full slide (the user's call: faint, as the
 * marks, a stop from 100 km/h was all but silent).
 */
export const ABS_TRACE = { from: 50, full: 200, mark: 0.25, smoke: 4.5, squeal: 1, squealFrom: 30, squealFull: 150 };

/** How much of ABS_TRACE's marks and smoke a tyre braking under the ABS at `speed` m/s shows (0..1). */
const absShare = (speed: number): number => THREE.MathUtils.smoothstep(Math.abs(speed) * 3.6, ABS_TRACE.from, ABS_TRACE.full);

/**
 * A sliding tyre's squeal (of a full one's loudness) by its slip, m/s: from `start` rising to all of it at `full`, and
 * a little slip heard too, quietly (the user's call - one rule for every car, road and moment): none under `from`,
 * `low` by `lowAt`, held at that up to where the rise passes it. (Traction control holds the mountain road's launches
 * at about 1 m/s of slip: under `start` they were silent. One mountain race had its tyres there 0.4% of the time.)
 */
export const SQUEAL = { from: 0.5, lowAt: 1, low: 0.2, start: 1.5, full: 11.5 };

/** A sliding tyre's squeal (0..1) at `slip` m/s (SQUEAL). */
export function squealOf(slip: number): number {
  const S = SQUEAL;
  const low = S.low * Math.min(1, Math.max(0, (slip - S.from) / (S.lowAt - S.from)));
  return Math.max(low, Math.min(1, Math.max(0, (slip - S.start) / (S.full - S.start))));
}

/**
 * A tyre nearing its limit, not sliding yet (its contact patch's tail slipping: a real one squeals before it slides -
 * the user's call): none under `from` of its grip used, rising to `top` of a full squeal at all of it (the user's call:
 * at a little slip's 0.2 it was not heard). None rolling under `fromKmh`. (`from` 0.7 at first: the mountain road's
 * fast bends were silent - at 200+ km/h the aero grip has the tyres at 40-70% of theirs, the AI pulling 3-4 g.)
 */
export const GRIP_SQUEAL = { from: 0.4, top: 0.5, fromKmh: 5 };

/** A car's tyres nearing their limit, as heard (0..1): its hardest-worked rolling tyre's; 0: none. */
export function gripSqueal(wheels: readonly Pick<ChassisWheel, 'inContact' | 'sliding' | 'grip' | 'omega' | 'r'>[]): number {
  let g = 0;
  for (const w of wheels) if (w.inContact && !w.sliding && Math.abs(w.omega * w.r) * 3.6 >= GRIP_SQUEAL.fromKmh) g = Math.max(g, w.grip);
  return GRIP_SQUEAL.top * Math.min(1, Math.max(0, (g - GRIP_SQUEAL.from) / (1 - GRIP_SQUEAL.from)));
}

/** A car's tyres braking under the ABS, as heard (0..1): ABS_TRACE.squeal at most - its fastest such tyre's; 0: none at work. */
export function absSqueal(wheels: readonly Pick<ChassisWheel, 'inContact' | 'absWorking' | 'omega' | 'r'>[]): number {
  let t = 0;
  for (const w of wheels) if (w.inContact && w.absWorking) t = Math.max(t, THREE.MathUtils.smoothstep(Math.abs(w.omega * w.r) * 3.6, ABS_TRACE.squealFrom, ABS_TRACE.squealFull));
  return ABS_TRACE.squeal * t;
}

/** How a tyre marks the road (0..1) and smokes (slip, m/s; 0: none) this step. */
export interface TyreTrace {
  mark: number;
  smoke: number;
}

/** A wheel's marks and smoke: sliding (or the car in an arcade drift, `sideways`) by its slip; braked under the ABS, faint. */
export function tyreTrace(w: Pick<ChassisWheel, 'inContact' | 'sliding' | 'slip' | 'absWorking' | 'omega' | 'r'>, sideways: boolean): TyreTrace {
  if (!w.inContact) return { mark: 0, smoke: 0 };
  if (w.sliding || sideways) return { mark: w.slip > 1.5 ? Math.min(1, (w.slip - 1.5) / 8) : 0, smoke: w.slip };
  if (!w.absWorking) return { mark: 0, smoke: 0 };
  const t = absShare(w.omega * w.r);
  return t > 0 ? { mark: ABS_TRACE.mark * t, smoke: 3 + (ABS_TRACE.smoke - 3) * t } : { mark: 0, smoke: 0 };
}
