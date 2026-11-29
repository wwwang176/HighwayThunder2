// The racer's plans round a police car, worked out - no physics: does the AI keep out of where the police car could
// swerve or brake to (COURSE.hostile), and what does it cost it?
//   npx vitest run --config training/vitest.config.ts training/policeReach.train.ts
// Each case planned again every 0.25 s for RUN_S s, the car taken to be where its plan has it (as the tracker would
// drive it, perfectly), the police car going straight on. front: it 20 km/h slower GAP m ahead (guarding); behind: 40
// km/h faster GAP m behind (chasing). Every lane of each, no traffic or a slow car in two lanes (busy). Per cost
// (COSTS, COURSE.hostile.cost): the time spent where the police car could get to (its box grown a lane either side
// and 4.5 m back: as far as it swerves or brakes in COURSE.hostile's 1.3 s), the nearest across while level with it,
// the time to get past it (front), the ground covered, ms a plan.
import { it } from 'vitest';
import { COURSE, coursePlan } from '../src/ai/coursePlanner';
import { planAt, type Plan, type PlanEgo } from '../src/ai/planner';
import type { TrafficBox } from '../src/ai/sensors';
import { KMH, LANE_COUNT, LANE_WIDTH } from '../src/config';
import { laneCenter } from '../src/road/coords';
import { depthInto } from '../src/ai/bodies';
import { CARS } from '../src/vehicles/cars';

const COSTS = (process.env.COSTS ?? '0,0.5,1,3').split(',').map(Number);
const RUN_S = Number(process.env.RUN_S ?? 10);
const V = 200 * KMH;
const COP_HL = 2.45, COP_HW = 1.0;
/** The police car's reach: 0.3 s late, 9 m/s² across (a lane at most) or braking, for 1 s. */
const H = { react: 0.3, accel: 9, brake: 9, window: 1, most: LANE_WIDTH };
const BACK = (H.brake * H.window ** 2) / 2;

type Case = { mode: 'front' | 'behind'; gap: number; egoLane: number; copLane: number; busy: boolean };

function cases(): Case[] {
  const out: Case[] = [];
  for (const mode of ['front', 'behind'] as const)
    for (const gap of mode === 'front' ? [30, 70] : [15, 40])
      for (const busy of [false, true])
        for (let e = 0; e < LANE_COUNT; e++) for (let c = 0; c < LANE_COUNT; c++) out.push({ mode, gap, egoLane: e, copLane: c, busy });
  return out;
}

function rollout(carId: string, k: Case) {
  const spec = CARS[carId], p = spec.params;
  const hl = p.length / 2, hw = p.width / 2;
  const copV = k.mode === 'front' ? V - 20 * KMH : V + 40 * KMH;
  const cop0 = k.mode === 'front' ? k.gap : -k.gap;
  // (busy: two slow cars, 120 km/h, in the lanes beside the police car's, 90 and 120 m on)
  const slow: TrafficBox[] = k.busy
    ? [(k.copLane + 1) % LANE_COUNT, (k.copLane + 3) % LANE_COUNT].map((l, i) => ({ id: 10 + i, s: 90 + 30 * i, dMin: laneCenter(l) - 0.95, dMax: laneCenter(l) + 0.95, v: 120 * KMH, length: 4.4 }))
    : [];
  let s = 0, d = laneCenter(k.egoLane), v = V, psi = 0;
  let previous: { plan: Plan; age: number } | null = null;
  let exposed = 0, nearest = Infinity, passedAt: number | null = null, hit = false, ms = 0, plans = 0;
  // where the car was every 0.05 s (and the police car, going straight on): for `catchable` below
  const path: { t: number; s: number; d: number; head: number; copS: number }[] = [];
  const dt = 0.25, look = 0.05;
  for (let t = 0; t < RUN_S - 1e-9; t += dt) {
    const copS = cop0 + copV * t;
    const cop: TrafficBox = { id: -2_000_000, s: copS, dMin: laneCenter(k.copLane) - COP_HW, dMax: laneCenter(k.copLane) + COP_HW, v: copV, length: 2 * COP_HL, hostile: true };
    const traffic = [cop, ...slow.map((b) => ({ ...b, s: b.s + b.v * t }))];
    const ego: PlanEgo = {
      s, d, v, speedCap: 300 * KMH, yaw: psi, vLat: 0, vD: v * Math.sin(psi), halfLength: hl, halfWidth: hw,
      accel: spec.ai.accel, latAccel: spec.ai.latAccel, brake: spec.ai.brake, turnMax: Math.tan(p.maxSteer) / p.wheelbase, rearOffset: p.wheelbase / 2,
    };
    const t0 = performance.now();
    const plan = coursePlan(ego, traffic, previous);
    ms += performance.now() - t0;
    plans++;
    // the 0.25 s driven along it, looked at every 0.05 s
    for (let u = look; u <= dt + 1e-9; u += look) {
      const at = planAt(plan, u);
      const k2 = Math.min(plan.points.length - 1, Math.floor(u / 0.25));
      const head = plan.points[k2].psi ?? 0;
      const cs = copS + copV * u;
      path.push({ t: t + u, s: at.s, d: at.d, head, copS: cs });
      const reach: TrafficBox = { s: cs - BACK / 2, dMin: cop.dMin - LANE_WIDTH, dMax: cop.dMax + LANE_WIDTH, v: 0, length: 2 * COP_HL + BACK };
      if (depthInto(at.s, at.d, head, hl, hw, reach, 0) > 0) exposed += look;
      const body: TrafficBox = { s: cs, dMin: cop.dMin, dMax: cop.dMax, v: 0, length: 2 * COP_HL };
      if (depthInto(at.s, at.d, head, hl, hw, body, 0) > 0) hit = true;
      if (Math.abs(at.s - cs) < hl + COP_HL) nearest = Math.min(nearest, Math.abs(at.d - laneCenter(k.copLane)) - hw - COP_HW);
      if (k.mode === 'front' && passedAt === null && at.s - hl > cs + COP_HL) passedAt = t + u;
    }
    // TRACE=<car>:<egoLane><copLane>@<gap>: where it is and what its plan has it doing, every replan
    if (process.env.TRACE === `${carId}:${k.egoLane}${k.copLane}@${k.gap}` && k.mode === 'front' && !k.busy) {
      const e = plan.points[plan.points.length - 1], a2 = planAt(plan, 2);
      process.stdout.write(`  t${t.toFixed(2)} s ${s.toFixed(1)} d ${d.toFixed(2)} v ${(v * 3.6).toFixed(0)} | cop ${(copS - s).toFixed(1)} m ahead | plan 2 s: d ${a2.d.toFixed(2)} v ${(a2.v * 3.6).toFixed(0)}, end t${e.t} d ${e.d.toFixed(2)} v ${(e.v * 3.6).toFixed(0)}\n`);
    }
    const end = planAt(plan, dt);
    s = end.s; d = end.d; v = end.v;
    psi = plan.points[1]?.psi ?? psi;
    previous = { plan, age: dt };
  }
  // Catchable: the seconds at which a police car setting off at the car then (swerving 9 m/s² across, up to a lane, or
  // braking 9 m/s², 0.3 s late: H) would have reached it within the next 1.3 s, the car going on as it did.
  let catchable = 0;
  for (let i = 0; i < path.length; i++) {
    for (let j = i; j < path.length && path[j].t - path[i].t <= H.react + H.window + 1e-9; j++) {
      const u = Math.max(0, path[j].t - path[i].t - H.react);
      const across = Math.min(H.most, (H.accel * u * u) / 2), back = (H.brake * u * u) / 2;
      const cs = path[j].copS;
      const zone: TrafficBox = { s: cs - back / 2, dMin: laneCenter(k.copLane) - COP_HW - across, dMax: laneCenter(k.copLane) + COP_HW + across, v: 0, length: 2 * COP_HL + back };
      if (depthInto(path[j].s, path[j].d, path[j].head, hl, hw, zone, 0) > 0) { catchable += look; break; }
    }
  }
  return { exposed, catchable, nearest, passedAt, hit, run: s, ms: ms / plans };
}

it('police reach', () => {
  const cars = process.env.CAR ? process.env.CAR.split(',') : ['street-racer'];
  const all = cases();
  const lines: string[] = [];
  const base: Record<string, number> = {};
  for (const cost of COSTS) {
    COURSE.hostile.cost = cost;
    for (const id of cars) {
      for (const mode of ['front', 'behind'] as const) for (const busy of [false, true]) {
        const ks = all.filter((c) => c.mode === mode && c.busy === busy);
        const rs = ks.map((c) => rollout(id, c));
        const key = `${id}:${mode}:${busy}`;
        // LIST=1: each case in its reach (lane of the car, of the police car, gap: seconds)
        if (process.env.LIST) lines.push(`  ${key} in reach: ` + ks.map((c, i) => [c, rs[i]] as const).filter(([, r]) => r.exposed > 0 || r.catchable > 0).map(([c, r]) => `${c.egoLane}${c.copLane}@${c.gap}:${r.catchable.toFixed(2)}/${r.exposed.toFixed(2)}`).join(' '));
        const n = rs.length;
        const exposedRuns = rs.filter((r) => r.exposed > 0).length;
        const meanExposed = rs.reduce((a, r) => a + r.exposed, 0) / n;
        const nears = rs.filter((r) => r.nearest !== Infinity).map((r) => r.nearest);
        const meanNear = nears.length ? nears.reduce((a, x) => a + x, 0) / nears.length : NaN;
        const passed = rs.filter((r) => r.passedAt !== null);
        const meanPass = passed.length ? passed.reduce((a, r) => a + r.passedAt!, 0) / passed.length : NaN;
        const run = rs.reduce((a, r) => a + r.run, 0) / n;
        if (cost === COSTS[0]) base[key] = run;
        lines.push(
          `cost ${String(cost).padEnd(4)} ${id.padEnd(12)} ${mode.padEnd(6)} ${busy ? 'busy ' : 'clear'}: catchable ${rs.filter((r) => r.catchable > 0).length}/${n} runs, ${(rs.reduce((a, r) => a + r.catchable, 0) / n).toFixed(2)} s on average | in its full reach ${exposedRuns}/${n}, ${meanExposed.toFixed(2)} s` +
            ` | level with it ${nears.length}/${n}, nearest ${meanNear.toFixed(2)} m` +
            (mode === 'front' ? ` | past it ${passed.length}/${n} in ${meanPass.toFixed(2)} s` : '') +
            ` | ${RUN_S} s: ${run.toFixed(1)} m (${(run - base[key]).toFixed(1)}) | hit ${rs.filter((r) => r.hit).length} | ${(rs.reduce((a, r) => a + r.ms, 0) / n).toFixed(0)} ms a plan`,
        );
      }
    }
  }
  process.stdout.write(lines.join('\n') + '\n');
}, 3_600_000);
