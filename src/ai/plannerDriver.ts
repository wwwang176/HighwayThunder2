import { PHYSICS_DT } from '../config';
import { clamp01 } from '../math';
import { CarParams, DEFAULT_CAR, DriveInput } from '../vehicles/handling';
import type { Driver } from './driver';
import type { Brain } from './brain';
import { ACROSS_YAW, baseSteer, netDrive, trackerFrom } from './netTracker';
import { AccelTable, maxAccel, maxBrake, Plan, planAt, PlanEgo, PLANNER, PreviousPlan } from './planner';
import { coursePlan } from './coursePlanner';
import { reachAlong } from './bodies';
import { followSteer, STANDING, tractionShare } from './courseFollow';
import { STREET_RACER } from '../vehicles/cars/streetRacer';
import type { SelfState, TrafficBox } from './sensors';

/** s between new plans. */
export const REPLAN_EVERY = 0.25;
/** s of plan the acceleration it wants is read over. */
const ACCEL_WINDOW = 0.3;
/** 1/s: how hard it pulls back to the plan's speed when off it. */
const SPEED_GAIN = 1.5;
/** m/s² the car loses with no pedal (drag, rolling). */
const COAST_DECEL = 1;

/**
 * Pedals for the acceleration the plan wants now (read straight off it, so a
 * plan going flat out gets the throttle all the way down - a speed-error
 * controller only gave ~70 % and the car fell behind its plans), plus a pull
 * back toward the plan's speed.
 */
export function planPedals(p: Plan, age: number, v: number, table?: AccelTable, brakeTable?: AccelTable | null): { throttle: number; brake: number } {
  const now = planAt(p, age);
  const a = (planAt(p, age + ACCEL_WINDOW).v - now.v) / ACCEL_WINDOW + SPEED_GAIN * (now.v - v);
  if (a >= 0) return { throttle: clamp01(a / (0.95 * maxAccel(v, table))), brake: 0 }; // near flat out is flat out
  if (a > -COAST_DECEL) return { throttle: 0, brake: 0 };
  return { throttle: 0, brake: clamp01((-a - COAST_DECEL) / maxBrake(v, brakeTable)) };
}
/** The state the plans are made from, the car's as it is. */
export function egoOf(self: SelfState, p: CarParams, accel: AccelTable, latAccel: AccelTable, brake: AccelTable | null): PlanEgo {
  return {
    s: self.s,
    d: self.d,
    v: self.vLong,
    speedCap: self.speedCap,
    vD: self.vLong * Math.sin(self.yaw) + self.vLat * Math.cos(self.yaw),
    accel,
    latAccel,
    ...(brake ? { brake } : {}),
    halfWidth: self.halfWidth,
    halfLength: self.halfLength,
    yaw: self.yaw,
    vLat: self.vLat,
    turnMax: Math.tan(p.maxSteer) / p.wheelbase,
    rearOffset: p.wheelbase / 2, // (the wheels at +- wheelbase / 2 of its middle)
  };
}

const HALF_LENGTH = 2.2; // the car's, unless its SelfState says (the street racer's)
const HALF_WIDTH = 0.93;
/** Bumper gap (m) the emergency brake keeps when it has to step in, at speed or closing fast (DRIVER_TUNING.stopGapMin slower). */
const STOP_GAP = 1.5;
/** s of the closing speed, and of its own speed, added to `stopGapMin` (up to STOP_GAP). */
const STOP_GAP_CLOSING = 0.4;
const STOP_GAP_SPEED = 0.05;
/**
 * Mutable: the tuning panel and benchmarks change it. `emergencyFrom`: m/s² of
 * braking it takes before the brake steps in (tailgate, brake late and hard).
 */
export const DRIVER_TUNING = {
  emergencyFrom: 9.5,
  /** Once braking it lets go only below this share of `emergencyFrom` (else it braked and let go every step). */
  emergencyRelease: 0.6,
  /**
   * m kept clear of a car its plan's path takes it past (on top of the car's own offset from the plan now): the
   * tracking error's p95 a plan on (0.4-0.6 m, 60 races). Above the planner's side room it braked for every pass.
   */
  pathMargin: 0.45,
  /** m off its plan's line (or sliding: OFF_PLAN_YAW) beyond which the plan's path is not believed: straight on it is. */
  pathTrust: 1,
  /**
   * Plans in a row (the last ones made, every REPLAN_EVERY s) that must all take it past on the same side. One alone
   * was not believed: plans changed their minds left / right / left while it stayed behind the car, unbraked - twice
   * the crashes, 60 races.
   */
  pathAgree: 2,
  /**
   * m of the car's width at most behind the car ahead for the plans to count: partly beside it already, on its way
   * past. Wholly behind one, it brakes as ever - plans pulling out from there gave up halfway (a car coming up the
   * other lane), too late to stop: twice the crashes.
   */
  pathOverlap: 1.2,
  /**
   * s the car's sideways speed lagging the plan's is carried on for: off by that much more by then (its offset from
   * the plan grows while it catches up). Without it, cutting past a car's corner the JDM lagged 0.2-0.4 m by the
   * time it got there and clipped it.
   */
  pathLag: 0.3,
  /**
   * m the emergency brake keeps behind a car it creeps up on (+ STOP_GAP_CLOSING s of the closing speed and
   * STOP_GAP_SPEED s of its own, up to STOP_GAP): under the planner's gapBehind (0.3 m). 1.5 m at any speed, crawling up
   * behind a standing car it braked wherever the plan crept on (throttle and brake by turns, every 0.05-0.1 s, for good),
   * and it stopped pull-outs from 2-4 m back halfway (150 standing starts: 65 got away, now 78). 1.5: as before.
   */
  stopGapMin: 0.25,
  /** Steer with the car type's trained network (PlannerDriver.tracker) where it has one; off: the plain tracker. */
  netTracker: true,
};
/** m/s sideways that counts as getting out of the way. */
const SWERVING = 0.5;
/** rad off the road's heading beyond which the car is not on any plan (sliding, spun). */
const OFF_PLAN_YAW = 0.25;
/** Where the car is going: its plan, `age` s into it. */
export interface PlanPath {
  plan: Plan;
  age: number;
}

/**
 * Brake (0..1) for what is right ahead of the car's own width: nothing until
 * matching the leader's speed in the room left would take
 * `DRIVER_TUNING.emergencyFrom` m/s², then the brake that takes - so it runs
 * flat out up to the last moment and stops hard on the leader's bumper. (Left
 * to the plans it braked early and gently: every new plan puts the hard
 * braking a moment later, and the car only ever drove their soft first part.)
 *
 * With `paths` (the plan it follows, then the ones before it) a car its plans take it past is no reason: where each
 * has it from when it gets there until it is alongside - shifted by how far off that plan's line it is now - clears
 * the car by `pathMargin`, all on the same side, `pathAgree` plans at least. (Straight on it braked for cars the plan
 * was about to go round: hard, 30 s of 6 min racing, on and off at every step.) Off a plan by more than `pathTrust`,
 * or sliding, straight on it is again.
 * `from`: m/s² it steps in at (lower while it is braking already: DRIVER_TUNING.emergencyRelease).
 */
export function emergencyBrake(
  self: SelfState,
  traffic: TrafficBox[],
  plannedVD = 0,
  paths: PlanPath[] = [],
  from = DRIVER_TUNING.emergencyFrom,
  brakeTable: AccelTable | null = null,
): number {
  let need = 0;
  const offsets = paths.map((p) => self.d - planAt(p.plan, p.age).d);
  const actualVD = self.vLong * Math.sin(self.yaw) + self.vLat * Math.cos(self.yaw);
  const lags = paths.map((p) => actualVD - planAt(p.plan, p.age).dRate);
  const onPlan = paths.length >= DRIVER_TUNING.pathAgree && Math.abs(self.yaw) < OFF_PLAN_YAW && offsets.every((o) => Math.abs(o) <= DRIVER_TUNING.pathTrust);
  // Sideways speed: what the car has, or what the plan is taking it to if more (the car lags the plan).
  const actual = actualVD;
  const vD = Math.abs(plannedVD) > Math.abs(actual) && Math.sign(plannedVD) !== -Math.sign(actual) ? plannedVD : actual;
  const halfW = self.halfWidth ?? HALF_WIDTH, halfL = self.halfLength ?? HALF_LENGTH;
  // Its body as it lies: how far across the road it reaches, how fast it goes down it. (Taken as heading down the
  // road, standing across it a car down the road it was not going toward stopped it for good.)
  const halfD = halfW * Math.abs(Math.cos(self.yaw)) + halfL * Math.abs(Math.sin(self.yaw));
  const vS = self.vLong * Math.cos(self.yaw) - self.vLat * Math.sin(self.yaw);
  for (const t of traffic) {
    if (t.phantom || t.s <= self.s || t.dMax < self.d - halfD || t.dMin > self.d + halfD) continue;
    const closing = vS - t.v;
    if (closing <= 0) continue;
    // (bumper to bumper by the two bodies as they lie: the corner that gets there first)
    const gap = reachAlong(self.s, self.d, self.yaw, halfL, halfW, t, 0);
    if (gap === Infinity) continue;
    const room = gap - Math.min(STOP_GAP, DRIVER_TUNING.stopGapMin + STOP_GAP_CLOSING * closing + STOP_GAP_SPEED * Math.max(0, vS));
    const overlap = Math.min(t.dMax, self.d + halfD) - Math.max(t.dMin, self.d - halfD);
    const needHere = room <= 0.1 ? Infinity : (closing * closing) / (2 * room);
    // (the plans believed whatever stopping straight on would take: braking anyway past a share of the full brake, the
    // muscle car's 60 game-contact races were 2-3 s slower for 5-10 fewer wrecks - most of those passes come off)
    if (onPlan && overlap <= DRIVER_TUNING.pathOverlap) {
      const t0 = Math.max(0, gap) / closing, t1 = (t.s - self.s) / closing;
      const sides = paths.map((p, i) => passSide(p, offsets[i], lags[i], halfD, t, t0, t1));
      if (sides[0] !== 0 && sides.every((x) => x === sides[0])) continue;
    }
    // Swerving away from it: no brake if the car is clear of it sideways before it gets there. With
    // `steerClear` (as the planner): pulling out from dead behind it too.
    const side = t.dMax < self.d ? 1 : t.dMin > self.d ? -1 : PLANNER.steerClear ? 0 : NaN;
    const away = vD > SWERVING ? side === 1 || side === 0 : vD < -SWERVING ? side === -1 || side === 0 : false;
    if (away) {
      const overlap = vD > 0 ? t.dMax - (self.d - halfD) : self.d + halfD - t.dMin;
      if (closing * (overlap / Math.abs(vD)) < room) continue;
    }
    need = Math.max(need, needHere);
  }
  return need < from ? 0 : Math.min(1, need / maxBrake(self.vLong, brakeTable));
}

/**
 * The side (+1 its right, -1 its left) the plan's line (plus `offset`, and `lag` m/s for up to `pathLag` s) takes the car's width past `t` on with
 * `pathMargin` to spare, from `t0` s to `t1` s on; 0: it does not.
 */
function passSide(path: PlanPath, offset: number, lag: number, halfW: number, t: TrafficBox, t0: number, t1: number): number {
  const m = halfW + DRIVER_TUNING.pathMargin;
  let side = 0;
  for (let k = 0; k <= 4; k++) {
    const tau = t0 + ((Math.max(t0, t1) - t0) * k) / 4;
    const d = planAt(path.plan, path.age + tau).d + offset + lag * Math.min(tau, DRIVER_TUNING.pathLag);
    const here = d - m >= t.dMax ? 1 : d + m <= t.dMin ? -1 : 0;
    if (here === 0 || (side !== 0 && here !== side)) return 0;
    side = here;
  }
  return side;
}

/**
 * Where plans come from when they are worked out elsewhere (a Web Worker, so
 * the game never waits on one): asked with the car's state at clock time
 * `stamp`, answered some time later with that stamp.
 */
export interface PlanSource {
  /** A request is out and not answered yet. */
  readonly busy: boolean;
  request(stamp: number, ego: PlanEgo, traffic: TrafficBox[], previous: PreviousPlan | null): void;
  /** The answer that came in since last asked, if any. */
  take(): { stamp: number; plan: Plan } | null;
  /** Done with it for good (a Web Worker is stopped). */
  dispose?(): void;
}

/**
 * Drives by plans by direction of travel (coursePlanner): a new plan every `REPLAN_EVERY` s, steered along by the
 * car type's network (or the plain tracker) at the plan's speed, with an emergency brake for what is right ahead;
 * across the road (a crash) the plan followed plainly (courseFollow).
 *
 * Plans are made right here (training, benchmarks: repeatable), or by a
 * `PlanSource` (the game): then a plan is followed from the moment it was
 * asked for, so it does not matter that it arrives a frame or two later.
 */
export class PlannerDriver implements Driver {
  plan: Plan | null = null;
  /** Clock time of the car state the current plan was made from. */
  private madeAt = 0;
  /** Steps the emergency brake had to step in (the plan cut it too fine). */
  overrides = 0;
  /** The emergency brake is on (it lets go later than it steps in). */
  private emergency = false;
  /** The plans before the current one (newest first) and when they were asked for: the emergency brake's pathAgree. */
  private earlier: { plan: Plan; t: number }[] = [];
  /** How far the car ends up from where plans said it would be (benchmarks only: `measure()`). */
  tracking: TrackingStats | null = null;
  private recent: { plan: Plan; t: number }[] = [];
  private clock = 0;
  /** The car's full-throttle acceleration (CarSpec.ai.accel). */
  accel: AccelTable = STREET_RACER.ai.accel;
  /** The car's cornering grip (CarSpec.ai.latAccel): how hard its plans may turn. */
  latAccel: AccelTable = STREET_RACER.ai.latAccel;
  /** The car's full-brake deceleration by speed (CarSpec.ai.brake): plans, pedals and the emergency brake. None: 11 m/s² (PLANNER.hardBrake). */
  brake: AccelTable | null = STREET_RACER.ai.brake;
  /** The car type's trained steering network (CarSpec.ai.tracker), used with DRIVER_TUNING.netTracker. */
  tracker: Brain | null = trackerFrom(STREET_RACER.ai.tracker);
  /** Engine boost on top (the rivals' rubber band): the plan and the pedals count on it. */
  accelScale = 1;
  /** A line across the road (d) its plans would rather be on (PlanEgo.preferD: a police car's); null: none. */
  preferD: number | null = null;
  /** Its plans may go out onto the shoulder (PlanEgo.shoulder: a police car's, out on the road - its own rule). */
  shoulder = false;
  /** s between its plans (REPLAN_EVERY; the game's: twice that for a car far from the player). */
  replanEvery = REPLAN_EVERY;
  /** Answers to requests made up to this clock time are thrown away (the car was moved since). */
  private staleUpTo = -1;

  constructor(private readonly source: PlanSource | null = null) {}

  /** s since the current plan was made (to draw it from where the car is now). */
  get planAge(): number {
    return this.clock - this.madeAt;
  }

  /** Record plan-vs-actual errors from now on. */
  measure(): TrackingStats {
    this.tracking = { lateralMoving: [], lateralHolding: [], along: [], speedAtOverride: [], nowMoving: [], nowHolding: [] };
    return this.tracking;
  }

  /** Done with this driver: its plan source (a Web Worker in the game) is stopped. */
  dispose(): void {
    this.source?.dispose?.();
  }

  reset(): void {
    this.plan = null;
    this.emergency = false;
    this.earlier = [];
    this.recent = [];
    this.staleUpTo = this.clock; // answers for the car before it was moved are no use
  }

  drive(self: SelfState, traffic: TrafficBox[], p: CarParams = DEFAULT_CAR): DriveInput {
    this.clock += PHYSICS_DT;
    // (an answer in since the last step taken first: whether a plan is due goes by the newest one)
    const answer = this.source?.take();
    if (answer && answer.stamp > this.staleUpTo) this.adopt(answer.plan, answer.stamp);
    if (!this.plan || this.planAge >= this.replanEvery) {
      const previous = this.plan && { plan: this.plan, age: this.planAge };
      const ego = egoOf(self, p, this.accelTable(), this.latAccel, this.brake);
      if (this.preferD !== null) ego.preferD = this.preferD;
      if (this.shoulder) ego.shoulder = true;
      if (!this.source) this.adopt(coursePlan(ego, traffic, previous), this.clock);
      else if (!this.source.busy) this.source.request(this.clock, ego, traffic, previous);
    }
    if (!this.plan) return { steer: 0, throttle: 0, brake: 0 }; // the first plan is on its way
    if (this.tracking) this.record(self);
    const age = this.planAge;
    // Aims trackerLead s ahead on the plan (a longer lead ran the car 0.7 m ahead of the plan's sideways moves, into
    // what the plan was still waiting to clear).
    const aim = planAt(this.plan, age + PLANNER.trackerLead);
    const pedals = planPedals(this.plan, age, self.vLong, this.accelTable(), this.brake);
    // The car type's network steers, and takes back some of the throttle (wheelspin, a sliding tail).
    let steer: number;
    if (Math.abs(self.yaw) > ACROSS_YAW) {
      // Across the road (a crash): the plan by direction of travel followed plainly - the networks did not follow a
      // turn round (standing across the road 18/18 away so, 13-16/18 with the networks).
      steer = followSteer(this.plan, age, self, p);
      pedals.throttle *= tractionShare(self);
      if (pedals.brake > 0 && Math.abs(self.vLong) < STANDING) return { steer, throttle: 0, brake: 0, hold: true }; // (the brake would select reverse)
    } else if (DRIVER_TUNING.netTracker && this.tracker) {
      const net = netDrive(this.tracker, this.plan, age, self, p, pedals.throttle);
      steer = net.steer;
      pedals.throttle = net.throttle;
    } else steer = baseSteer(this.plan, age, self, p);
    // Sideways rate the plan has now, or (`steerClear`) where the steering already aims, if more: it is on its way out.
    const now = planAt(this.plan, age).dRate;
    const from = DRIVER_TUNING.emergencyFrom * (this.emergency ? DRIVER_TUNING.emergencyRelease : 1);
    const paths = [{ plan: this.plan, age }, ...this.earlier.map((e) => ({ plan: e.plan, age: this.clock - e.t }))];
    const brake = emergencyBrake(self, traffic, PLANNER.steerClear && Math.abs(aim.dRate) > Math.abs(now) ? aim.dRate : now, paths, from, this.brake);
    this.emergency = brake > 0;
    if (brake > pedals.brake) {
      this.overrides++;
      this.tracking?.speedAtOverride.push(self.vLong - planAt(this.plan, age).v);
      return { steer, throttle: 0, brake };
    }
    return { steer, ...pedals };
  }

  /** The acceleration it can count on now (the car's table times the boost). */
  private accelTable(): AccelTable {
    if (this.accelScale === 1) return this.accel;
    return this.accel.map(([kmh, a]) => [kmh, a * this.accelScale]);
  }

  private adopt(p: Plan, stamp: number): void {
    if (this.plan) this.earlier = [{ plan: this.plan, t: this.madeAt }, ...this.earlier].slice(0, DRIVER_TUNING.pathAgree - 1);
    this.plan = p;
    this.madeAt = stamp;
    if (this.tracking) this.recent.push({ plan: p, t: stamp });
  }

  /** Compare where the car is with where the plan made MEASURE_AFTER s ago put it now. */
  private record(self: SelfState): void {
    const st = this.tracking!;
    if (this.plan) {
      const now = planAt(this.plan, this.planAge);
      (Math.abs(now.dRate) > 0.1 ? st.nowMoving : st.nowHolding).push(self.d - now.d);
    }
    while (this.recent.length && this.clock - this.recent[0].t > MEASURE_AFTER + 1e-9) {
      const r = this.recent.shift()!;
      if (this.clock - r.t > MEASURE_AFTER + PHYSICS_DT) continue;
      const at = planAt(r.plan, MEASURE_AFTER);
      const moving = Math.abs(planAt(r.plan, MEASURE_AFTER - 0.25).d - at.d) > 0.05;
      (moving ? st.lateralMoving : st.lateralHolding).push(self.d - at.d);
      st.along.push(self.s - at.s);
    }
  }
}

/** s after a plan is made its prediction is checked (about where the next steps' collision checks look). */
const MEASURE_AFTER = 0.75;

export interface TrackingStats {
  /** Actual minus planned lateral position MEASURE_AFTER s after the plan, while the plan moved sideways / held. */
  lateralMoving: number[];
  lateralHolding: number[];
  /** Actual minus planned distance along the road (+: ahead of the plan). */
  along: number[];
  /** Actual minus planned lateral position right now on the plan being followed (the tracker alone, not replans), moving / holding. */
  nowMoving: number[];
  nowHolding: number[];
  /** Speed over the plan's when the emergency brake stepped in (+: faster than planned). */
  speedAtOverride: number[];
}
