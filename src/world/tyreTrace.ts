import * as THREE from 'three';
import type { ChassisWheel } from '../vehicles/tyreChassis';

/**
 * A tyre braking under the ABS (rolling at its limit - not sliding): faint marks, a little smoke and a faint squeal,
 * the user's call (a real one leaves light marks on a hard stop). None under `from` km/h, rising to `mark` (of a full
 * skid's), `smoke` (the smoke's slip, m/s: TireSmoke puffs from 3) and `squeal` (of a full squeal's loudness) at
 * `full` km/h.
 */
export const ABS_TRACE = { from: 50, full: 200, mark: 0.25, smoke: 4.5, squeal: 0.2 };

/** How much of ABS_TRACE's a tyre braking under the ABS at `speed` m/s shows (0..1). */
const absShare = (speed: number): number => THREE.MathUtils.smoothstep(Math.abs(speed) * 3.6, ABS_TRACE.from, ABS_TRACE.full);

/**
 * A car's tyres braking under the ABS, as heard: the slip (m/s) the squeal is played at (sound.ts: from 1.5, full at
 * 11.5) for ABS_TRACE.squeal of it at most - its fastest such tyre's; 0: none at work.
 */
export function absSquealSlip(wheels: readonly Pick<ChassisWheel, 'inContact' | 'absWorking' | 'omega' | 'r'>[]): number {
  let t = 0;
  for (const w of wheels) if (w.inContact && w.absWorking) t = Math.max(t, absShare(w.omega * w.r));
  return t > 0 ? 1.5 + 10 * ABS_TRACE.squeal * t : 0;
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
