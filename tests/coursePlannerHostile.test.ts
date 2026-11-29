import { describe, it, expect } from 'vitest';
import { coursePlan } from '../src/ai/coursePlanner';
import { planAt, type PlanEgo } from '../src/ai/planner';
import type { TrafficBox } from '../src/ai/sensors';
import { laneCenter } from '../src/road/coords';
import { STREET_RACER } from '../src/vehicles/cars/streetRacer';

/**
 * A police car out to stop it (TrafficBox.hostile) swerves at a racer passing it: the planner keeps out of where it
 * could get to (COURSE.hostile), not just of where it is going straight on.
 */
describe('coursePlan past a police car', () => {
  const p = STREET_RACER.params;
  const ego: PlanEgo = {
    s: 0, d: laneCenter(1), v: 50, speedCap: 60, yaw: 0, vLat: 0, vD: 0, halfLength: p.length / 2, halfWidth: p.width / 2,
    accel: STREET_RACER.ai.accel, latAccel: STREET_RACER.ai.latAccel, brake: STREET_RACER.ai.brake,
    turnMax: Math.tan(p.maxSteer) / p.wheelbase, rearOffset: p.wheelbase / 2,
  };
  // 40 m ahead in its lane, 20 km/h slower (as one guarding the road ahead of it)
  const police = (hostile: boolean): TrafficBox => ({ id: -2_000_000, s: 40, dMin: laneCenter(1) - 1, dMax: laneCenter(1) + 1, v: 50 - 20 / 3.6, length: 4.9, hostile });
  /** How near across the road (m, middle to middle) the plan has it while level with the car. */
  const nearest = (b: TrafficBox) => {
    const plan = coursePlan(ego, [b], null);
    let least = Infinity;
    for (let t = 0; t <= 6; t += 0.05) {
      const at = planAt(plan, t);
      if (Math.abs(at.s - (b.s + b.v * t)) < (b.length + p.length) / 2) least = Math.min(least, Math.abs(at.d - (b.dMin + b.dMax) / 2));
    }
    return least;
  };

  it('a car going straight on: passed in the lane beside it', () => {
    expect(nearest(police(false))).toBeLessThan(5);
  });

  it('a police car: passed a lane further over, out of its reach', () => {
    expect(nearest(police(true))).toBeGreaterThan(5);
  });
});
