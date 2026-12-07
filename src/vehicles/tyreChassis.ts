import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { G_PLAYER, G_STATIC, groups, PhysicsWorld } from '../physics/physicsWorld';
import { solveWheel, TireParams } from './tireModel';

const WHEEL_RAY_GROUPS = groups(G_PLAYER, G_STATIC); // wheels only stand on the road
/** How far past its reach a wheel's ray looks for the ground's mesh (m: the road's own surface over it, on a slope). */
const GROUND_SEEK = 0.15;

/** One wheel: fixed geometry/setup plus the state the simulation updates every step. */
export interface ChassisWheel {
  // setup
  x: number; // hard point, chassis space
  z: number;
  connY: number;
  r: number;
  front: boolean;
  springK: number; // N/m
  bump: number; // N·s/m
  rebound: number; // N·s/m
  mEff: number; // mass this wheel carries (kg)
  gripScale: number; // per-wheel grip multiplier (e.g. wider rear tyres)
  longScale: number; // ...and its grip driving / braking straight only (the brakes' balance)
  dragged: boolean; // sliding, its friction straight against the slide (a locked tyre dragged: tireModel WheelIn.dragged)
  abs: boolean; // its brake under the ABS (tireModel WheelIn.abs)
  // state
  /** The ABS let its brake off this step (the tyre at its limit braking: faint marks). */
  absWorking: boolean;
  /** The share of its grip it used this step (tireModel WheelOut.grip): heard nearing its limit. */
  grip: number;
  omega: number;
  spin: number; // accumulated visual rotation
  susp: number; // current suspension length
  steer: number;
  inContact: boolean;
  sliding: boolean;
  slip: number;
  load: number;
  /** The ground's grip where it last touched (surfaceGrip: 1 the road, less e.g. grass). */
  surface: number;
  fx: number;
  fy: number;
  alpha: number;
  contactX: number;
  /** Its contact point's height (0 on flat ground). */
  contactY: number;
  contactZ: number;
  dirX: number;
  dirZ: number;
}

/**
 * "Tripping": a tyre dragged sideways digs in (sidewall folds, rim catches) and
 * grips far harder than in a normal slide - that is what flips cars in real
 * crashes. From `from` to `to` (rad of slip angle, normally 30 -> 90 deg) the grip
 * rises along a cubic curve up to `mu`: a spinning car mostly slides, and only
 * when it is dragged nearly sideways does it dig in and roll.
 */
export interface SideTrip {
  from: number;
  to: number;
  mu: number;
}

/** Grip multiplier for a slip angle under a SideTrip setup (1 = no change). */
export function tripGripScale(alpha: number, trip: SideTrip | undefined, muPeak: number): number {
  if (!trip) return 1;
  const a = Math.abs(alpha);
  if (a <= trip.from) return 1;
  const k = Math.min(1, (a - trip.from) / (trip.to - trip.from));
  return 1 + (trip.mu / muPeak - 1) * k * k * k;
}

export interface ChassisSetup {
  sideTrip?: SideTrip; // only for traffic wrecks (spectacular rollovers)
  rest: number; // suspension rest length (m)
  travel: number; // max compression from rest (m)
  /** Progressive springs (springForce): stiffer from this share of the travel on, `progressMult` x at full travel. */
  progressFrom?: number;
  progressMult?: number;
  inertia: number; // wheel + driveline inertia (kg·m²)
  antiRoll: [number, number, number][]; // [left wheel, right wheel, N/m]
  /**
   * Share (0..1) of the tyres' rolling torque the body gets: their forces act
   * this far up from the road toward the centre of mass' height (1: at the road,
   * real; 0: level with it, no roll). The body still leans, but grip that would
   * tip it over does not (cannon.js RaycastVehicle's rollInfluence). Default 1.
   */
  rollInfluence?: number;
  tire: TireParams;
  /** The ground's grip where a tyre touches it (world x, z). */
  surfaceGrip: (x: number, z: number) => number;
  /** The front tyres brake apart from their cornering grip (tireModel WheelIn.brakeApart). */
  frontBrakeApart?: boolean;
}

/**
 * Spring force (N) at compression `x` (m): `k` N/m up to `from` x `travel`, then stiffening steadily to `mult`
 * times that at full travel, and on stiffening past it (a bump stop: the body doesn't sink onto the road).
 * `from` 1 or `mult` 1: linear.
 */
export function springForce(k: number, x: number, travel: number, from = 1, mult = 1): number {
  const x0 = from * travel;
  if (x <= x0 || mult === 1 || from >= 1) return k * x;
  const u = x - x0;
  return k * x + (k * (mult - 1) * u * u) / (2 * (travel - x0));
}

export function makeWheel(
  w: Pick<ChassisWheel, 'x' | 'z' | 'connY' | 'r' | 'front' | 'springK' | 'bump' | 'rebound' | 'mEff' | 'gripScale'>,
  susp: number,
): ChassisWheel {
  return {
    ...w,
    omega: 0, spin: 0, susp, steer: 0, inContact: true, sliding: false, slip: 0, load: 0, surface: 1, longScale: 1, dragged: false,
    abs: false, absWorking: false, grip: 0,
    fx: 0, fy: 0, alpha: 0, contactX: 0, contactY: 0, contactZ: 0, dirX: 0, dirZ: -1,
  };
}

const TMP_Q = new THREE.Quaternion();
const TMP_V = new THREE.Vector3();
const UP = new THREE.Vector3();
const FWD = new THREE.Vector3();
const RIGHT = new THREE.Vector3();
const HARD = new THREE.Vector3();
const NRM = new THREE.Vector3();
const CONTACT = new THREE.Vector3();

/**
 * Ray-cast wheels with spring/damper suspension, anti-roll bars and the tyre
 * model (grip limit, wheelspin, lock-up, slides) on a Rapier chassis. Shared by
 * the player's car and by traffic vehicles once they are wrecks, so both follow
 * the same rules. Chassis space: nose toward -Z, +X to the right.
 */
export class TyreChassis {
  private readonly ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 });
  /** The ground's normal under each wheel (x, y, z a wheel; on a sloped ground only: physics.sloped). */
  private readonly normals = new Float64Array(12).fill(0).map((_, k) => (k % 3 === 1 ? 1 : 0));
  /** Each wheel's last s on the road (physics.groundSurface's hint; NaN: none yet). */
  private readonly sAt = new Float64Array(4).fill(NaN);

  constructor(
    private physics: PhysicsWorld,
    readonly body: RAPIER.RigidBody,
    readonly wheels: ChassisWheel[],
    public setup: ChassisSetup,
  ) {}

  /**
   * Apply suspension and tyre forces for one step (call before world.step).
   * @param steer wheel angle per wheel (rad, + = right)
   * @param drive drive torque per wheel (N·m, + = forward)
   * @param brake brake torque per wheel (N·m)
   * @param free the driveline's drag per wheel while it is off the ground (the tyre model's freeDrag; none: spins free)
   */
  step(dt: number, steer: ArrayLike<number>, drive: ArrayLike<number>, brake: ArrayLike<number>, free?: ArrayLike<{ torque: number; floor: number } | undefined>): void {
    const s = this.setup;
    const t = this.body.translation();
    const r = this.body.rotation();
    TMP_Q.set(r.x, r.y, r.z, r.w);
    UP.set(0, 1, 0).applyQuaternion(TMP_Q);
    const raise = 1 - (s.rollInfluence ?? 1);
    const com = raise > 0 ? this.body.worldCom() : null;

    // 1) Suspension: ray from each hard point down along the chassis. On a sloped ground (the road's mesh) the
    // ground's normal under each wheel too: its tyre works along the road there (2).
    const comp: number[] = [];
    const sloped = this.physics.sloped;
    for (const [i, w] of this.wheels.entries()) {
      HARD.set(w.x, w.connY, w.z).applyQuaternion(TMP_Q).add(TMP_V.set(t.x, t.y, t.z));
      this.ray.origin = { x: HARD.x, y: HARD.y, z: HARD.z };
      this.ray.dir = { x: -UP.x, y: -UP.y, z: -UP.z };
      let hit: { timeOfImpact: number } | null;
      if (sloped) {
        const reach = s.rest + w.r;
        // (cast past its reach: the road's surface over its mesh by up to a few cm - a wheel on it reaching the mesh
        // only beyond, the ground still under it)
        const h = this.physics.world.castRayAndGetNormal(this.ray, reach + GROUND_SEEK, true, undefined, WHEEL_RAY_GROUPS, undefined, this.body);
        hit = h && h.timeOfImpact <= reach ? h : null;
        if (h) {
          // (a normal facing down: the mesh's underside, a car got under it - taken as up, the car pushed back up)
          this.normals.set(h.normal.y >= 0 ? [h.normal.x, h.normal.y, h.normal.z] : [-h.normal.x, -h.normal.y, -h.normal.z], 3 * i);
          // On the ground: the road's own surface there (physics.groundSurface: the mesh's facets set it bouncing) -
          // the ray's point on its plane through the surface under the mesh's hit, and its normal.
          const g = this.physics.isGround(h.collider) ? this.physics.groundSurface(HARD.x - UP.x * h.timeOfImpact, HARD.z - UP.z * h.timeOfImpact, Number.isFinite(this.sAt[i]) ? this.sAt[i] : undefined) : null;
          if (g) {
            this.sAt[i] = g.s;
            const dn = -(UP.x * g.nx + UP.y * g.ny + UP.z * g.nz); // (the ray's along the normal: down, < 0)
            const toi = dn < -0.2 ? h.timeOfImpact + ((g.y - (HARD.y - UP.y * h.timeOfImpact)) * g.ny) / dn : h.timeOfImpact;
            this.normals.set([g.nx, g.ny, g.nz], 3 * i);
            hit = toi >= 0 && toi <= reach ? { timeOfImpact: toi } : null;
          }
        }
      } else hit = this.physics.world.castRay(this.ray, s.rest + w.r, true, undefined, WHEEL_RAY_GROUPS, undefined, this.body);
      const prev = w.susp;
      let x = 0; // compression, past full travel too (the bump stop's)
      if (hit && UP.y > 0.2) {
        x = s.rest - (hit.timeOfImpact - w.r);
        w.susp = Math.max(s.rest - s.travel, hit.timeOfImpact - w.r);
        w.inContact = true;
      } else {
        w.susp = s.rest;
        w.inContact = false;
      }
      comp.push(w.inContact ? s.rest - w.susp : 0);
      const compVel = (prev - w.susp) / dt;
      const spring = springForce(w.springK, x, s.travel, s.progressFrom, s.progressMult);
      const f = w.inContact ? spring + (compVel > 0 ? w.bump : w.rebound) * compVel : 0;
      w.load = Math.max(0, f);
    }
    // Anti-roll bars move load from the lightly to the heavily compressed side.
    for (const [a, b, k] of s.antiRoll) {
      const ar = k * (comp[a] - comp[b]);
      if (this.wheels[a].inContact) this.wheels[a].load = Math.max(0, this.wheels[a].load + ar);
      if (this.wheels[b].inContact) this.wheels[b].load = Math.max(0, this.wheels[b].load - ar);
    }

    // 2) Tyres.
    this.wheels.forEach((w, i) => {
      w.steer = steer[i] ?? 0;
      HARD.set(w.x, w.connY, w.z).applyQuaternion(TMP_Q).add(TMP_V.set(t.x, t.y, t.z));
      if (w.load > 0) {
        this.body.applyImpulseAtPoint({ x: UP.x * w.load * dt, y: UP.y * w.load * dt, z: UP.z * w.load * dt }, HARD, true);
      }
      CONTACT.copy(HARD).addScaledVector(UP, -(w.susp + w.r));
      FWD.set(Math.sin(w.steer), 0, -Math.cos(w.steer)).applyQuaternion(TMP_Q);
      let vx: number;
      let vy: number;
      if (sloped && w.inContact) {
        // Along the ground under it: the wheel's heading laid on the road's plane there, its right across it.
        NRM.fromArray(this.normals, 3 * i);
        FWD.addScaledVector(NRM, -FWD.dot(NRM));
        if (FWD.lengthSq() < 1e-6) FWD.set(0, 0, -1);
        FWD.normalize();
        RIGHT.crossVectors(FWD, NRM).normalize();
        const v = this.body.velocityAtPoint(CONTACT);
        vx = v.x * FWD.x + v.y * FWD.y + v.z * FWD.z;
        vy = v.x * RIGHT.x + v.y * RIGHT.y + v.z * RIGHT.z;
      } else {
        FWD.y = 0;
        if (FWD.lengthSq() < 1e-6) FWD.set(0, 0, -1);
        FWD.normalize();
        RIGHT.set(-FWD.z, 0, FWD.x);
        const v = this.body.velocityAtPoint(CONTACT);
        vx = v.x * FWD.x + v.z * FWD.z;
        vy = v.x * RIGHT.x + v.z * RIGHT.z;
      }
      const alpha = Math.atan2(vy, Math.max(Math.abs(vx), 0.5));
      const trip = tripGripScale(alpha, s.sideTrip, s.tire.muPeak);
      w.surface = s.surfaceGrip(CONTACT.x, CONTACT.z);
      const res = solveWheel({
        vx,
        vy,
        omega: w.omega,
        Fz: w.inContact ? w.load : 0,
        driveTorque: drive[i] ?? 0,
        brakeTorque: brake[i] ?? 0,
        R: w.r,
        I: s.inertia,
        dt,
        mEff: w.mEff,
        tire: s.tire,
        muScale: w.surface * w.gripScale * trip,
        brakeApart: w.front && s.frontBrakeApart,
        longScale: w.longScale,
        dragged: w.dragged,
        freeDrag: free?.[i],
        abs: w.abs,
      });
      w.absWorking = !!res.abs;
      w.grip = res.grip ?? 0;
      w.omega = res.omega;
      w.spin -= res.omega * dt;
      w.sliding = res.sliding;
      w.slip = res.slip;
      w.fx = res.Fx;
      w.fy = res.Fy;
      w.alpha = alpha;
      w.contactX = CONTACT.x;
      w.contactY = sloped ? CONTACT.y : 0;
      w.contactZ = CONTACT.z;
      w.dirX = FWD.x;
      w.dirZ = FWD.z;
      if (w.inContact && (res.Fx !== 0 || res.Fy !== 0)) {
        const fx = FWD.x * res.Fx + RIGHT.x * res.Fy;
        const fz = FWD.z * res.Fx + RIGHT.z * res.Fy;
        // rollInfluence: the force acts part way up from the road toward the centre of mass' height.
        if (com) CONTACT.addScaledVector(UP, raise * ((com.x - CONTACT.x) * UP.x + (com.y - CONTACT.y) * UP.y + (com.z - CONTACT.z) * UP.z));
        const fy = sloped ? FWD.y * res.Fx + RIGHT.y * res.Fy : 0; // (on a slope the tyre's force lies along it)
        this.body.applyImpulseAtPoint({ x: fx * dt, y: fy * dt, z: fz * dt }, CONTACT, true);
      }
    });
  }

  /** Strongest tyre slide this step (m/s of slip). */
  get maxSlip(): number {
    let m = 0;
    for (const w of this.wheels) if (w.inContact && w.sliding) m = Math.max(m, w.slip);
    return m;
  }
}
