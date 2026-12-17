import { GRASS_GRIP, LANE_WIDTH, MEDIAN_NEAR_X, RAIL_D, ROAD_HALF_WIDTH } from '../config';
import { laneAt, laneCenter } from '../road/coords';
import type { TrafficBox } from './sensors';
import { boxesApart, depthInto, depthIntoCS, reachAlong, whollyBehind } from './bodies';
import { maxAccel, maxBrake, PLANNER, planAt, type Plan, type PlanEgo, type PlanPoint, type PreviousPlan } from './planner';
import { STREET_RACER } from '../vehicles/cars/streetRacer';

/**
 * Plans by direction of travel: the car's state is where it is,
 * how fast, and which way it is going (its course, off the road's heading) - and how far its nose is off that (its
 * slip, dying away). Each step it holds a turn (a share of the tightest it can take: its grip, `latAccel / v²`, or its
 * steering lock, `turnMax`, whichever is less) and a pedal (braking and turning share the grip: a friction ellipse),
 * moved along in sub-steps - its path a run of arcs, any angle to the road (across it, standing, after a crash).
 * Collisions with its body as it points (course + slip), turned, against each box. Scored by progress, off a lane
 * centre, the last plan's course, room beside cars passed, the speed it ends with - along the road (PLANNER).
 */
export const COURSE = {
  step: 0.25, // s between plan points, and a step for the first `fine` s
  fine: 2,
  /** s a step after that (its points' halves filled in): the far end needs less detail. */
  longStep: 0.5,
  /**
   * s looked ahead. 6 against 8, computed (beam 180): a plan 20.7 -> 15.4 ms; fast onto queues with the free lane two
   * over taken 36 of 36 (5.5 s: 31, 5 s and less: 24 - into the nearer open lane, then blocked); rollouts from a
   * recorded police race +0.07 +- 1.19 m in 8 s (4.5 s and less: -1 to -2 m); gaps, standing starts, recovery the same.
   */
  horizon: 6,
  sub: 3, // sub-steps a step (moved along and checked)
  /**
   * m/s by which turning about its rear axle (PlanEgo.rearOffset) has faded out: standing, its course leads its nose
   * into a turn by the whole of it; faster, the rear tyres slip and it goes (crossways starts kept at it to 7 m/s
   * spun out and off the road: recovery 16/18; by 6 m/s 17/18, by 3 and 4 18/18 - 4 got out from behind a standing
   * car as often as with no fading, 24 of 48 standing starts 2.5-8 m behind it, 12 before). 0: never.
   */
  pivotTo: 4,
  /** Shares of the tightest turn a step may hold. */
  turns: [-1, -0.4, 0, 0.4, 1], // (seven, with 0.2 and 0.5: no better, half as fast again)
  /**
   * Nodes kept per step (the most promising). 180 against 250, computed: a plan 28.0 -> 20.9 ms; gaps taken 77 of
   * 108 against 79, standing starts got past 34 of 60 against 35, recovery 18/18 both, rollouts from a recorded
   * police race -0.05 +- 0.95 m in 8 s, contact runs 98 against 102 of 402. (200: 79 and 34, 23.1 ms; 175 and
   * below: 74-75 gaps; 150: 33 standing. Sub-steps 2 with it, 18.8 ms: built cases touched 31 times against 20.)
   */
  beam: 180,
  /** States closer than these count as the same: m across, m/s, rad of course. */
  dCell: 0.25,
  vCell: 2,
  psiCell: 0.015,
  /** 1/s: how fast a slip (the nose off the course) dies away in the plan. */
  slipDecay: 2,
  /** Share of the car's cornering grip (PlanEgo.latAccel) a plan may use. */
  latGrip: 1,
  /** Below this speed (m/s) the course is where the nose points. */
  still: 0.5,
  /** Share of the tightest turn its steering lock gives (PlanEgo.turnMax) a plan may hold: the car never quite gets
   * it (turning out of a crossways start at full lock it ran wide onto the shoulder and stopped). */
  lockShare: 0.8,
  /** s: a plan cut short (ending more than `reuseShort` s before the horizon) is made again from where the last one,
   * at most this old, has the car now (0: never). */
  reuseAge: 0.3,
  reuseShort: 0.5,
  /** Speed bands (over a step's speeds) the beam's shared-out half is also kept by; 0 / 1: none. */
  speedBands: 3,
  // (Room round the traffic kept by walls - PLANNER.sideMargin, gapBehind, headway. A cost the nearer anything comes
  // in their place was tried and not taken: docs/ai-experiments.md, 2026-11-14.)
  /** Every way ends against something before the horizon (cut short): 1 - the plan that ends slowest (braking the
   * most; the most promising of those), not the one going on furthest and fastest; 0 - as any plan. */
  deadEnd: 1,
  /**
   * A hostile car (TrafficBox.hostile: a police car out to stop it) swerves at a racer beside it and brakes in front of
   * one behind it: going by where it heads straight on, the AI passed it a lane over with a hand's breadth to spare
   * and was rammed as it turned. Its box grown `across` m either side (a lane: as far as one moves over to block, in
   * ~1.3 s - 0.3 s late, 9 m/s²) and `back` m behind it (braking as hard as long) - each m of the car's body in that, a
   * step, costs `cost` m of progress (a cost, not a wall: boxed in, it still gets by; its body itself a wall as any
   * car's). The whole of it from now on: grown from now (nothing for 0.3 s), every plan had the lane change a second
   * later than the last, till it was too late to get clear (worked out: training/policeReach.train.ts). cost 3: worked
   * out, coming up on one guarding the road, catchable 20 of 32 times -> 2 (the street racer), 14 (the muscle car: it is
   * on it so fast), 4 (the JDM), getting past it as soon (1: next to one from the outer lane it took the lane beside it
   * rather than cross behind it to the far side). cost 0: off.
   */
  hostile: { cost: 3, across: LANE_WIDTH, back: 4.5 },
};

/** How plans came out, and the time they took (benchmarks). */
export const COURSE_STATS = { normal: 0, relaxed: 0, fallback: 0, reused: 0, deadEnd: 0, ms: 0, slowest: 0 };

interface Node {
  s: number;
  d: number;
  v: number;
  psi: number; // course, rad off the road's heading (+ toward +d)
  beta: number; // the nose off the course (rad)
  /** The steering's own share of `beta` (about its rear axle: -atan(rearOffset * the turn)); the rest a slide that dies away. */
  bk?: number;
  /** The turn it took to get here from its parent (1/m, its rear axle's, + toward +d). */
  k?: number;
  score: number;
  t: number; // s into the plan
  /** What the beam keeps it by (value: the score, the speed it has, the turn it still has to make). */
  val: number;
  parent: Node | null;
  /** How far (m) it is into each box it was in at the start (search's `stuck`): never further, on from here. */
  pen?: number[];
  /** Its cornering grip (m/s², its speed's on its ground): worked out once (search's gripOf). */
  grip?: number;
}

const NO_PEN: number[] = [];

const ON_CENTRE = 0.3; // m off a lane centre that still counts as on it
/** Other ways besides the plan it hands back (Plan.alts: drawn fainter beside it). */
const ALTERNATIVES = 2;
/** Ways it may be heading the beam keeps some of each of (45 deg each). */
const SECTORS = 8;
/** Value taken off a dead end (heading for the edge, no room to turn either way). */
const DOOMED = 1000;
/** m of value per rad it still has to turn beyond TURN_FREE rad (lane changes' few degrees cost nothing). */
const TURN_COST = 20;
const TURN_FREE = 0.5;
/** m of progress a plan point on the shoulder costs (past the paved road's edge: allowed up to the rail). */
const OFF_ROAD = 5;
/** PlanEgo.preferD's cost by default: m of progress a plan point costs per m off that line - on the paved road's edge,
 * the shoulder's middle 1.25 m out, over OFF_ROAD (3: it stood on the edge, short of the shoulder it was pulling onto). */
const PREFER_COST = 6;
/** m of progress a plan point costs per m it is outside where it may go (it heads back in). */
const OUT_COST = 2;
/** The ground's grip at d (the median's grass) as a share of the road's. */
const surface = (d: number) => (d < MEDIAN_NEAR_X ? GRASS_GRIP : 1);
/** rad its nose off the road beyond which it is across the road (a crash): the shoulder allowed. */
const ACROSS = 0.4;
/** m across / along the car may be off the last plan for it to be planned again from there (COURSE.reuseAge). */
const REUSE_NEAR_D = 1;
const REUSE_NEAR_S = 5;
const wrap = (a: number) =>
  a > Math.PI ? (a > 3 * Math.PI ? Math.atan2(Math.sin(a), Math.cos(a)) : a - 2 * Math.PI) : a < -Math.PI ? (a < -3 * Math.PI ? Math.atan2(Math.sin(a), Math.cos(a)) : a + 2 * Math.PI) : a;

/** The plan for the next `COURSE.horizon` s (see COURSE). Falls back to braking along its course when nothing is clear. */
export function coursePlan(ego: PlanEgo, traffic: TrafficBox[], previous: PreviousPlan | null = null): Plan {
  const t0 = performance.now();
  const hl = ego.halfLength ?? 2.2;
  // Street racing does not look back (PLANNER.lookBehind): what is wholly behind brakes for us.
  const horizon = ego.horizon ?? COURSE.horizon;
  const reach = ego.s + Math.max(ego.v, ego.speedCap) * horizon + 50;
  const boxes = traffic.filter((t) => t.s < reach && t.s > ego.s - 150 && (PLANNER.lookBehind || t.s + t.length / 2 >= ego.s - hl));
  const start = startNode(ego);
  let found = search(ego, start, boxes, previous, false);
  if (found) COURSE_STATS.normal++;
  else {
    found = search(ego, start, boxes.filter((t) => t.s + t.length / 2 > ego.s - hl), previous, true);
    if (found) COURSE_STATS.relaxed++;
  }
  // Cut short (every way ends against something within the horizon) or none at all: planned again from where the last
  // plan has the car now, if that one is recent (reuseAge) - its plans ride the edge of what is clear (the side room,
  // the room to brake), and a few cm or km/h off the last one the way it was on can be closed to it.
  const ends = (p: Plan | null) => (p ? p.points[p.points.length - 1].t : 0);
  if (COURSE.reuseAge > 0 && previous && previous.age <= COURSE.reuseAge && ends(found) < horizon - COURSE.reuseShort) {
    const at = planAt(previous.plan, previous.age);
    const pts = previous.plan.points;
    const k = Math.min(pts.length - 1, Math.floor(previous.age / COURSE.step));
    const u = k + 1 < pts.length ? (previous.age - pts[k].t) / (pts[k + 1].t - pts[k].t) : 0;
    const psi = (pts[k].psi ?? 0) + (k + 1 < pts.length ? wrap((pts[k + 1].psi ?? 0) - (pts[k].psi ?? 0)) * Math.min(1, Math.max(0, u)) : 0);
    const onIt: PlanEgo = { ...ego, s: at.s, d: at.d, v: at.v, vD: at.v * Math.sin(psi), yaw: psi, vLat: 0 };
    const from = startNode(onIt);
    // (only near it: a car knocked off it - a crash - plans from where it is)
    const again = Math.abs(ego.d - at.d) > REUSE_NEAR_D || Math.abs(ego.s - at.s) > REUSE_NEAR_S ? null : search(onIt, from, boxes, previous, false) ?? search(onIt, from, boxes.filter((t) => t.s + t.length / 2 > ego.s - hl), previous, true);
    if (again && ends(again) > ends(found)) {
      found = again;
      COURSE_STATS.reused++;
    }
  }
  if (!found) {
    COURSE_STATS.fallback++;
    const dt = COURSE.step;
    const v = Math.max(0, start.v - maxBrake(start.v, ego.brake) * dt);
    const run = ((start.v + v) / 2) * dt;
    found = {
      points: [
        { t: 0, s: start.s, d: start.d, v: start.v, psi: start.psi, turn: 0 },
        { t: dt, s: start.s + run * Math.cos(start.psi), d: start.d + run * Math.sin(start.psi), v, psi: start.psi, turn: 0 },
      ],
    };
  }
  const ms = performance.now() - t0;
  COURSE_STATS.ms += ms;
  COURSE_STATS.slowest = Math.max(COURSE_STATS.slowest, ms);
  return found;
}

/** Where the plan starts: the car's velocity in road terms (its course), and its nose off it. */
function startNode(ego: PlanEgo): Node {
  const yaw = ego.yaw ?? 0;
  let vS: number, vD: number;
  if (ego.vLat !== undefined) {
    vS = ego.v * Math.cos(yaw) - ego.vLat * Math.sin(yaw);
    vD = ego.v * Math.sin(yaw) + ego.vLat * Math.cos(yaw);
  } else {
    vD = ego.vD ?? 0;
    vS = ego.v;
  }
  const speed = Math.hypot(vS, vD);
  const moving = speed > COURSE.still;
  const psi = moving ? Math.atan2(vD, vS) : yaw;
  return { s: ego.s, d: ego.d, v: speed, psi, beta: moving ? wrap(yaw - psi) : 0, score: 0, t: 0, val: 0, parent: null };
}

function search(ego: PlanEgo, start: Node, boxes: TrafficBox[], previous: PreviousPlan | null, relaxed: boolean): Plan | null {
  const P = PLANNER, K = COURSE;
  // The steps: fine ones first, then longer.
  const stepAt: number[] = [];
  const horizon = ego.horizon ?? K.horizon;
  for (let t = 0; t < horizon - 1e-9; ) {
    const dt = t < K.fine - 1e-9 ? K.step : K.longStep;
    stepAt.push(dt);
    t += dt;
  }
  const hl = ego.halfLength ?? 2.2, hw = ego.halfWidth ?? 0.93;
  const side = relaxed ? 0 : P.sideMargin;
  const along = relaxed ? 0 : P.gapBehind;
  const margin = relaxed ? 0 : 1;
  const turnMax = K.lockShare * (ego.turnMax ?? Math.tan(0.55) / 2.5);
  const lr = ego.rearOffset ?? 2.5 / 2; // (the default: the street racer's, as turnMax's)
  const latTable = ego.latAccel ?? STREET_RACER.ai.latAccel;
  // How far out its centre may go: the paved road's edge, or - off it already, or across the
  // road (a crash: ACROSS) - up to the rail, the shoulder at a cost (OFF_ROAD). (Allowed always, it passed a car on
  // the shoulder rather than take the gap.)
  const edge = ego.shoulder || Math.abs(start.d) > ROAD_HALF_WIDTH || Math.abs(start.psi + start.beta) > ACROSS ? RAIL_D - hw : ROAD_HALF_WIDTH;
  // Outside that (on the median's grass, say) it still plans - going out further only to turn back in, at a cost the
  // further out (OUT_COST); once in it never goes out again. (Outside, every move out was refused: heading away from
  // the road it could not even start turning back, and stood braking.) Never past our rails: the right one, the
  // median's on the left (the oncoming carriageway beyond it).
  const out = (d: number) => Math.abs(d) > edge;
  // (the same for its value as for its moves: once a node)
  const gripOf = (n: Node) => n.grip ?? (n.grip = K.latGrip * maxAccel(n.v, latTable) * surface(n.d));
  const hardHi = RAIL_D - hw, hardLo = MEDIAN_NEAR_X + hw;
  // (the least it brakes at any speed from standing up - its table's least, a hair under for rounding in between; one
  // starting above 0 km/h: 0, no bound - for tooClose)
  const brakeLo = !ego.brake ? P.hardBrake : ego.brake[0][0] <= 0 ? Math.min(...ego.brake.map(([, a]) => a)) * (1 - 1e-9) : 0;
  // How far (rad) a node still has to turn to run along the road, the way round there is room for at its tightest
  // turn: the short way (toward the edge it is heading for), or else the long way (away from it, through backward);
  // Infinity: neither - a dead end, kept only if nothing else is. Turning a long way round costs (TURN_COST) in the
  // value the beam keeps nodes by: both ways start alike, and the short way looks better at first (it gains ground)
  // - nodes heading for the edge filled the beam and a car standing at 120 or 135 deg off the road stayed put.
  const turnLeft = (n: Node) => {
    const a = Math.abs(n.psi);
    if (a < 1e-3) return 0;
    // (to its edge: `edge`; outside, to the hard limits)
    const hi = out(n.d) ? hardHi : edge, lo = out(n.d) ? hardLo : -edge;
    const toward = n.psi > 0 ? hi - n.d : n.d - lo;
    const away = n.psi > 0 ? n.d - lo : hi - n.d;
    const grip = gripOf(n);
    const r =Math.max(1 / turnMax, (n.v * n.v) / Math.max(1, grip));
    const c = Math.cos(a);
    if (r * (1 - c) <= toward + 0.05) return a;
    if (r * (1 + c) <= toward + 0.05 && r * (1 - c) <= away + 0.05) return 2 * Math.PI - a;
    return Infinity;
  };
  const value = (n: Node) => {
    const turn = turnLeft(n);
    return n.score + P.endSpeedValue * n.v * Math.cos(n.psi) - (turn === Infinity ? DOOMED : TURN_COST * Math.max(0, turn - TURN_FREE));
  };

  // What it is in already at the start (touching it, or within its margins: a knock, two cars turned side by side):
  // not a wall - every way out of it went into it, and it stood there (both did) - but no further into it (Node.pen).
  const stuck = boxes.filter((b) => depthInto(start.s, start.d, start.psi + start.beta, hl + along, hw + side, b, 0) > 0);
  const hostile = K.hostile.cost > 0 ? boxes.filter((b) => b.hostile) : [];
  const inStart = new Set(stuck);
  const first: Node = { ...start, pen: stuck.map((b) => depthInto(start.s, start.d, start.psi + start.beta, hl + along, hw + side, b, 0)) };
  let layer: Node[] = [first];
  let deepest: Node[] = [first];
  let tA = 0;
  // (made again for every node: kept)
  const accels = [0, 0, 0, 0, 0];
  const local: TrafficBox[] = [], inWay: TrafficBox[] = [];
  // (a move's sub-steps: its centre, its nose's cosine and sine)
  const subS = new Float64Array(K.sub + 1), subD = new Float64Array(K.sub + 1), subC = new Float64Array(K.sub + 1), subSn = new Float64Array(K.sub + 1);
  for (let k = 0; k < stepAt.length; tA += stepAt[k], k++) {
    const dt = stepAt[k], h = dt / K.sub;
    const decay = Math.exp(-K.slipDecay * h);
    const w = dt / K.step; // (costs a point: per K.step s)
    const next = new Map<number, Node>();
    // Boxes that can be near this step's nodes.
    let sLo = Infinity, sHi = -Infinity;
    for (const n of layer) {
      sLo = Math.min(sLo, n.s);
      sHi = Math.max(sHi, n.s + n.v * dt + 10 * dt * dt);
    }
    const near = boxes.filter((b) => {
      const lo = Math.min(b.s + b.v * tA, b.s + b.v * (tA + dt)) - b.length / 2;
      const hi = Math.max(b.s + b.v * tA, b.s + b.v * (tA + dt)) + b.length / 2;
      return hi > sLo - 40 && lo < sHi + 40;
    });
    const wasD = previous ? planAt(previous.plan, previous.age + tA + dt).d : null;
    for (const n of layer) {
      const surf = surface(n.d); // (the grass: less of everything)
      const top = maxAccel(n.v, ego.accel) * surf;
      const brakeMax = maxBrake(n.v, ego.brake) * surf;
      accels[0] = top;
      accels[1] = top / 2;
      accels[2] = 0;
      accels[3] = -P.softBrake * surf;
      accels[4] = -brakeMax;
      const grip = gripOf(n);
      const kMax = n.v > 1 ? Math.min(turnMax, grip / (n.v * n.v)) : turnMax;
      // The boxes its body can touch this step, wherever its moves take it (most of `near` is lanes away) - `local` -
      // and those ahead it may have to brake for (in its way, however far) - `inWay`.
      const run = Math.max(n.v, n.v + top * dt) * dt;
      const reachS = run + hl + along + 1, reachD = run + hl + hw + side + 1;
      local.length = 0;
      inWay.length = 0;
      for (const b of near) {
        if (!(b.dMax > n.d - reachD && b.dMin < n.d + reachD)) continue;
        inWay.push(b);
        if (inStart.has(b)) continue; // (by its own rule: Node.pen)
        const bs = b.s + b.v * (tA + dt / 2);
        if (Math.abs(bs - n.s) < reachS + b.length / 2 + Math.abs(b.v - n.v) * dt) local.push(b);
      }
      for (const f of K.turns) {
        const kappa = f * kMax;
        // It turns about its rear axle (ego.rearOffset behind its middle, the turn `kappa` the rear axle's): its middle
        // goes round a circle a little wider (kc), its course leading its nose into the turn by atan(rearOffset *
        // kappa) - as soon as the wheel is turned, its nose where it was (its course swings). Its middle on the arc
        // with its nose along it, a car standing behind one needed 4.25 m to pull out round it; the car itself ~3.
        const bk = K.pivotTo > 0 ? -Math.atan(lr * kappa) * Math.max(0, 1 - n.v / K.pivotTo) : 0;
        const kc = kappa * Math.cos(bk);
        const aLat = kc * n.v * n.v;
        for (const a of accels) {
          // Braking and turning share the grip - and so do driving and turning: flat out with the wheel at full
          // lock the rear tyres spun and the tail slid out (a crossways start).
          if ((aLat / grip) ** 2 + (a / (a < 0 ? brakeMax : grip)) ** 2 > 1 + 1e-9) continue;
          let s = n.s, d = n.d, v = n.v;
          let beta = bk + (n.beta - (n.bk ?? 0)); // (the slide it had, and the steering's share now)
          let psi = wrap(n.psi + n.beta - beta); // (its nose where it was)
          // Moved along first (the sub-steps' bodies kept), checked against the boxes only if it could be kept: most
          // moves end in a state one already there scores as well as (never better, if it hits nothing).
          for (let j = 1; j <= K.sub; j++) {
            const v1 = Math.max(0, Math.min(ego.speedCap, v + a * h));
            const vm = (v + v1) / 2;
            const dpsi = kc * vm * h;
            const pm = psi + dpsi / 2;
            s += vm * h * Math.cos(pm);
            d += vm * h * Math.sin(pm);
            psi = wrap(psi + dpsi);
            v = v1;
            beta = bk + (beta - bk) * decay; // (the slide dies away)
            if (v < K.still) {
              psi = wrap(psi + beta - bk); // (standing: it goes where its nose and its wheels point)
              beta = bk;
            }
            subS[j] = s;
            subD[j] = d;
            subC[j] = Math.cos(psi + beta); // (its nose's, for every box)
            subSn[j] = Math.sin(psi + beta);
          }
          let score = n.score + (s - n.s);
          // (the shoulder free to a police car - ego.shoulder: the user's call, it kept off it at OFF_ROAD's cost)
          if (Math.abs(d) > ROAD_HALF_WIDTH) score -= ((ego.shoulder ? 0 : OFF_ROAD) + (out(d) ? OUT_COST * (Math.abs(d) - edge) : 0)) * w;
          else if (Math.abs(d - laneCenter(laneAt(d))) > ON_CENTRE) score -= P.lineCost * w;
          if (wasD !== null && Math.abs(d - wasD) < LANE_WIDTH / 4) score += P.keepCourseBonus * w;
          const preferred = ego.preferD !== undefined ? (ego.preferCost ?? PREFER_COST) * Math.abs(d - ego.preferD) * w : 0;
          const key = (Math.round(d / K.dCell) * 1000 + Math.round(v / K.vCell)) * 1000 + Math.round(wrap(psi) / K.psiCell) + 500;
          const old = next.get(key);
          // (the same state: the same speed and turn left - passShort and inReach only take off, so the most it can
          // score is without them)
          if (old && old.score >= score - preferred) continue;
          let hit = false;
          const pen = stuck.length ? n.pen!.slice() : NO_PEN;
          for (let j = 1; j <= K.sub && !hit; j++) {
            const sj = subS[j], dj = subD[j], ac = subC[j], as = subSn[j];
            if ((dj > hardHi && dj > n.d) || (dj < hardLo && dj < n.d) || (!out(n.d) && out(dj))) hit = true; // (`edge`, `out`)
            else hit = touches(sj, dj, ac, as, hl + along, hw + side, local, tA + j * h);
            // (what it is in at the start: no further into it than it was - out of it, once out never in again)
            for (let i = 0; i < stuck.length && !hit; i++) {
              const into = depthIntoCS(sj, dj, ac, as, hl + along, hw + side, stuck[i], tA + j * h);
              if (into > n.pen![i] + 1e-3) hit = true;
              else pen[i] = Math.max(0, into);
            }
          }
          if (hit) continue;
          if (P.passCost > 0) score -= passShort(local, s, d, psi + beta, hl, hw, tA + dt) * w;
          if (hostile.length) score -= inReach(hostile, s, d, psi + beta, hl, hw, tA + dt) * w;
          if (ego.preferD !== undefined) score -= preferred;
          if (old && old.score >= score) continue;
          // (only then whether it can brake in time: one the beam would drop anyway needs no asking)
          if (!relaxed && tooClose(s, d, v, psi + beta, psi, hl, hw, side, inWay, tA + dt, margin, ego, brakeLo)) continue;
          next.set(key, { s, d, v, psi, beta, bk, k: kappa, score, t: tA + dt, val: 0, parent: n, pen });
        }
      }
    }
    if (next.size === 0) break;
    for (const n of next.values()) n.val = value(n); // (those kept only: one beaten to its state needs none)
    let nodes = [...next.values()];
    if (K.beam > 0 && nodes.length > K.beam) {
      // The most promising, but half the beam shared out over where across the road it is (half lanes) and which way
      // it is heading (SECTORS): waiting to take a gap on the left and passing on the right both kept, and turning
      // one way round and the other - not only what looks best this early. (By value alone, with 250 kept, nodes
      // speeding off to the right filled it and the way through a gap on the left was lost; with 1000 it was found.)
      nodes = beamOf(nodes, K.beam, K.speedBands);
    }
    layer = nodes;
    deepest = nodes;
  }
  // The best end, and the next best that go another way (another order of lanes along it): shown beside the plan.
  const cut = deepest[0].t < horizon - 1e-6;
  const slowest = (x: Node, y: Node) => Math.round(x.v / K.vCell) - Math.round(y.v / K.vCell) || y.val - x.val;
  const ends = [...deepest].sort(cut && K.deadEnd > 0 ? slowest : (x, y) => y.val - x.val);
  if (cut && K.deadEnd > 0 && ends.length && ends[0].parent) COURSE_STATS.deadEnd++;
  if (!ends.length || !ends[0].parent) return null;
  const picked: Node[] = [], ways = new Set<string>(), paths: number[][] = [];
  for (const n of ends) {
    const way = lanesOf(n);
    if (ways.has(way)) continue;
    // ...and apart from each picked: on average DISTINCT m across (two ways that only lean toward a line and back,
    // a little differently, are one way).
    const path = acrossOf(n);
    if (paths.some((q) => meanApart(q, path) < DISTINCT)) continue;
    ways.add(way);
    paths.push(path);
    picked.push(n);
    if (picked.length === 1 + ALTERNATIVES) break;
  }
  return { points: pointsOf(picked[0]), alts: picked.slice(1).map(pointsOf) };
}

/**
 * The `beam` nodes a layer keeps: the most promising, but half the beam shared out over where across the road they are
 * (half lanes), which way they are heading (SECTORS) and how fast they go (`bands` over the layer's speeds) - each
 * such group's best `quota` first, best first, then the best of the rest. Ties go by their order in `nodes`. (Only the
 * groups' best and the rest's best are sorted: sorting all of them was a tenth of the planning time.)
 */
function beamOf(nodes: Node[], beam: number, bands: number): Node[] {
  let vLo = Infinity, vHi = -Infinity;
  for (const n of nodes) {
    vLo = Math.min(vLo, n.v);
    vHi = Math.max(vHi, n.v);
  }
  const vSpan = Math.max(1e-6, vHi - vLo);
  const groups = new Map<number, number[]>();
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    const band = bands > 1 ? Math.min(bands - 1, Math.floor(((n.v - vLo) / vSpan) * bands)) : 0;
    const g = (Math.round(n.d / (LANE_WIDTH / 2)) * SECTORS + Math.min(SECTORS - 1, Math.floor(((n.psi + Math.PI) / (2 * Math.PI)) * SECTORS))) * 8 + band;
    const list = groups.get(g);
    if (list) list.push(i);
    else groups.set(g, [i]);
  }
  const quota = Math.max(2, Math.floor(beam / (2 * groups.size)));
  const better = (i: number, j: number) => nodes[j].val - nodes[i].val || i - j;
  const chosen: number[] = [];
  const top: number[] = [];
  for (const list of groups.values()) {
    if (list.length <= quota) {
      for (const i of list) chosen.push(i);
      continue;
    }
    // (a group's best few, kept in order as they come)
    top.length = 0;
    for (const i of list) {
      if (top.length === quota && better(i, top[quota - 1]) >= 0) continue;
      let k = top.length < quota ? top.length : quota - 1;
      while (k > 0 && better(i, top[k - 1]) < 0) {
        top[k] = top[k - 1];
        k--;
      }
      top[k] = i;
    }
    for (const i of top) chosen.push(i);
  }
  chosen.sort(better);
  if (chosen.length >= beam) return chosen.slice(0, beam).map((i) => nodes[i]);
  // The rest's best: those above the value the last one taken has, and of those at it the first.
  const taken = new Uint8Array(nodes.length);
  for (const i of chosen) taken[i] = 1;
  const want = beam - chosen.length;
  const vals = new Float64Array(nodes.length - chosen.length);
  for (let i = 0, k = 0; i < nodes.length; i++) if (!taken[i]) vals[k++] = nodes[i].val;
  const last = nthSmallest(vals, vals.length - want);
  let above = 0;
  for (let k = 0; k < vals.length; k++) if (vals[k] > last) above++;
  let atLast = want - above;
  const best: number[] = [];
  for (let i = 0; i < nodes.length; i++) {
    if (taken[i]) continue;
    const v = nodes[i].val;
    if (v > last) best.push(i);
    else if (v === last && atLast > 0) {
      best.push(i);
      atLast--;
    }
  }
  best.sort(better);
  return chosen.concat(best).map((i) => nodes[i]);
}

/** The value `k` places up from the least in `a` (0: the least) - `a`'s order changed. */
function nthSmallest(a: Float64Array, k: number): number {
  let lo = 0, hi = a.length - 1;
  while (lo < hi) {
    const pivot = a[(lo + hi) >> 1];
    let i = lo, j = hi;
    while (i <= j) {
      while (a[i] < pivot) i++;
      while (a[j] > pivot) j--;
      if (i <= j) {
        const x = a[i];
        a[i] = a[j];
        a[j] = x;
        i++;
        j--;
      }
    }
    if (k <= j) hi = j;
    else if (k >= i) lo = i;
    else return a[k];
  }
  return a[k];
}

/**
 * The lanes a plan ending at `n` settles in, in order (near a lane's centre: crossing one on the way over is no
 * settling - cutting across now and a moment later are the same way, holding back in a lane between is another).
 */
function lanesOf(n: Node): string {
  const lanes: number[] = [];
  for (let m: Node | null = n; m; m = m.parent) {
    const lane = Math.round((m.d - laneCenter(0)) / LANE_WIDTH);
    if (Math.abs(m.d - laneCenter(0) - lane * LANE_WIDTH) > SETTLED) continue;
    if (lanes[lanes.length - 1] !== lane) lanes.push(lane);
  }
  return lanes.join(',');
}
/** m off a lane's centre that counts as settled in it (lanesOf). */
const SETTLED = 0.6;
/** m two ways must be apart across, on average, to be shown as two. */
const DISTINCT = 1;

/** Where across the road a plan ending at `n` is, node by node from the start. */
function acrossOf(n: Node): number[] {
  const out: number[] = [];
  for (let m: Node | null = n; m; m = m.parent) out.push(m.d);
  return out.reverse();
}
const meanApart = (a: number[], b: number[]) => {
  const k = Math.min(a.length, b.length);
  let sum = 0;
  for (let i = 0; i < k; i++) sum += Math.abs(a[i] - b[i]);
  return k ? sum / k : 0;
};

/** The plan ending at `n`: its points every COURSE.step (a longer step's in between filled in on its straight). */
function pointsOf(end: Node): PlanPoint[] {
  const chain: Node[] = [];
  for (let n: Node | null = end; n; n = n.parent) chain.push(n);
  chain.reverse();
  const points: PlanPoint[] = [];
  for (let i = 0; i < chain.length; i++) {
    const n = chain[i], m = chain[i + 1];
    const turn = m?.k ?? 0; // (the turn it takes from here to the next)
    points.push({ t: n.t, s: n.s, d: n.d, v: n.v, psi: n.psi, turn });
    if (!m) break;
    for (let t = n.t + COURSE.step; t < m.t - 1e-9; t += COURSE.step) {
      const u = (t - n.t) / (m.t - n.t);
      points.push({ t, s: n.s + (m.s - n.s) * u, d: n.d + (m.d - n.d) * u, v: n.v + (m.v - n.v) * u, psi: n.psi + wrap(m.psi - n.psi) * u, turn });
    }
  }
  return points;
}

/**
 * Whether the body (centre s, d; pointing off the road's by the angle of cosine `ac`, sine `as`; half length / width)
 * overlaps a box at time t.
 */
function touches(s: number, d: number, ac: number, as: number, hl: number, hw: number, boxes: TrafficBox[], t: number): boolean {
  // (the boxes round the bodies first - roadReach's: the bodies' own test on everything far off cost 60% more
  // planning time)
  const c = Math.abs(ac), sn = Math.abs(as);
  const reachS = hl * c + hw * sn, reachD = hl * sn + hw * c;
  for (const b of boxes) if (!boxesApart(s, d, reachS, reachD, b, t) && depthIntoCS(s, d, ac, as, hl, hw, b, t) > 0) return true;
  return false;
}

/**
 * Whether a box ahead in its way is closer than it can brake down to its speed in (plus a headway) - unless it is
 * already steering out of its way and clears it sideways in time (PLANNER.steerClear). `brakeLo`: no more than it
 * brakes at any speed (m/s²; 0: not known).
 */
function tooClose(s: number, d: number, v: number, heading: number, psi: number, hl: number, hw: number, side: number, boxes: TrafficBox[], t: number, margin: number, ego: PlanEgo, brakeLo: number): boolean {
  const c = Math.abs(Math.cos(heading)), si = Math.abs(Math.sin(heading));
  const halfW = hw * c + hl * si;
  const reachS = hl * c + (hw + side) * si; // (the box round the body reachAlong goes by)
  const vS = v * Math.cos(psi), vD = v * Math.sin(psi);
  for (const b of boxes) {
    const bw = (b.dMax - b.dMin) / 2, bd = (b.dMin + b.dMax) / 2;
    const overlap = bw + halfW + side - Math.abs(bd - d);
    if (overlap <= 0) continue;
    // (the boxes round the bodies first: past it, or farther off than it has to keep - the bodies are no nearer than
    // their boxes - it is clear without reachAlong's sweep)
    if (whollyBehind(s, reachS, b, t)) continue;
    const closing = vS - b.v;
    if (closing <= 0) continue;
    const rear = b.s + b.v * t - b.length / 2;
    const room = rear - (s + reachS);
    // (farther off than it could ever need, braking its least at any speed: no braking table looked up - most are)
    const vm = v - closing / 2;
    if (vm >= 0 && room >= (closing * closing) / (2 * brakeLo) + PLANNER.headway * v * margin) continue;
    let keep = (closing * closing) / (2 * maxBrake(vm, ego.brake)) + PLANNER.headway * v * margin;
    const away = bd < d ? vD > 0.5 : bd > d ? vD < -0.5 : PLANNER.steerClear && Math.abs(vD) > 0.5;
    if (away) keep = Math.min(keep, closing * (overlap / Math.abs(vD)));
    if (room >= keep) continue;
    // How far down the road its body gets before it touches the other's (the corner that gets there first - a turned
    // car's box reaches back further than its body).
    const gap = reachAlong(s, d, heading, hl, hw + side, b, t);
    if (gap === Infinity) continue; // (past it)
    if (gap <= 0 && rear < s) continue; // (in it already and not ahead: what it is in is the walls')
    if (gap < keep) return true;
  }
  return false;
}

/** Where a hostile car could be (COURSE.hostile): its box grown across and back (one object: the search's hot loop). */
const REACH: TrafficBox = { s: 0, dMin: 0, dMax: 0, v: 0, length: 0 };

/**
 * COURSE.hostile's cost for the car at (s, d), pointing `heading`, `t` s on: its body's depth (m) into where each of the
 * hostile `boxes` could get to, times `cost`.
 */
function inReach(boxes: TrafficBox[], s: number, d: number, heading: number, hl: number, hw: number, t: number): number {
  const H = COURSE.hostile;
  const across = H.across, back = H.back;
  let cost = 0;
  for (const b of boxes) {
    REACH.s = b.s - back / 2;
    REACH.length = b.length + back;
    REACH.dMin = b.dMin - across;
    REACH.dMax = b.dMax + across;
    REACH.v = b.v;
    if (Math.abs(REACH.s + REACH.v * t - s) > REACH.length / 2 + hl + hw) continue;
    const depth = depthInto(s, d, heading, hl, hw, REACH, t);
    if (depth > 0) cost += H.cost * depth;
  }
  return cost;
}

/** passCost for the car at (s, d), pointing `heading`, at time t: what it is short of passRoom beside the boxes it is level with. */
function passShort(boxes: TrafficBox[], s: number, d: number, heading: number, hl: number, hw: number, t: number): number {
  const P = PLANNER;
  let cost = 0;
  const ac = Math.cos(heading), as = Math.sin(heading);
  for (const b of boxes) {
    if (Math.abs(b.s + b.v * t - s) > b.length / 2 + hl) continue;
    const gap = -depthIntoCS(s, d, ac, as, hl, hw, b, t); // (body to body, as they lie)
    if (gap < P.passRoom) cost += P.passCost * (P.passRoom - Math.max(0, gap));
  }
  return cost;
}
