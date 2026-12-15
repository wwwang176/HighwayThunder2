import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { PHYSICS_DT } from '../config';
import { laneCenter } from '../road/coords';
import { Centerline, STRAIGHT_ROAD } from '../road/centerline';
import { EntityRef, PLAYER_GROUPS, PhysicsWorld, RIVAL_GROUPS } from '../physics/physicsWorld';
import { arcadeEnterFrom, arcadeShare, arcadeTurn, CarParams, DriveInput, driveCommand, DriveMode, drivenOmega, escPowerTrim, escTargetYawRate, escTorque, freeDrag, freeRevs, Gearbox, revsFalling, heelToeRevs, HEEL_TOE, rollInfluenceAt, shuntRevs, limiterBounce, LIMITER_SHARE, SHUNT_MIN_SPEED, SHUNT_OFF, SHUNT_ON, smoothSteer, aeroGripScale, pressureGripScale, steerAngle, tractionTrim, driftShare, driftSpeed, driftEsc, driftDrive, driftLimit, driftCarve, driftCarveCost, driftInto, driftHeld, driftFollow, driftSpin } from './handling';
import { CarSpec, CarStyle, STREET_RACER } from './cars';
import { Nitro, NITRO } from './nitro';
import { outlineOf, reachAhead } from './outline';
import { buildCar, buildWheel, mergeStillParts, MIRROR_X, setBrake, VehicleLights } from './models';
import { SmokeLight, smokeLightFromSpot } from '../world/tireSmoke';
import { AIM_DOWN, createHeadlight, HEADLIGHT_DECAY, HEADLIGHTS, HIGH_BEAM_DECAY } from './headlight';
import { ExhaustFlames } from '../render/exhaustFlames';
import { mergePlainParts } from '../render/plainParts';
import { Backfire } from './backfire';
import { emitFlares } from './npcVehicle';
import type { LightFlares } from '../render/lightFlares';
import type { BodyInstances } from '../render/bodyInstances';
import { TireParams } from './tireModel';
import { ChassisWheel, makeWheel, TyreChassis } from './tyreChassis';
import { BRAKE_HEAT, discGlow, discHeatStep } from './brakeHeat';
import { FILE_GROUND, modelScale, tyreGrowth } from './modelScale';

/** How to build a PlayerCar (the player's, a rival's, or a training ghost). */
export interface PlayerCarOptions {
  /** Car type (default: the street racer). */
  spec?: CarSpec;
  /** Who the collider is: the player (default), a rival or a police car. Without a scene and without this: a ghost. */
  entity?: Extract<EntityRef, { type: 'player' } | { type: 'rival' } | { type: 'police' }>;
  /** Body colour (default: the spec's). */
  color?: number;
  /** Paint job, for a car with a model file (carModels.ts; default: its own). */
  livery?: string;
  /** Real headlights that light the scene (default true; rivals use glowing beams instead). */
  realLights?: boolean;
}

/** The street racer's size (each car's own: CarParams.width, length; PlayerCar.width, length). */
export const PLAYER_W = 1.86;
export const PLAYER_H = 1.1;
export const PLAYER_L = 4.4;

const WHEEL_W = 0.3;
const HALF_TRACK = 0.8;
/** The rear tyres' grip in a burnout, times: the front brakes alone hold the car. */
const BURNOUT_REAR_GRIP = 0.6;
/** The handbrake: on the rear wheels, this share of the whole brakes' force. */
const HANDBRAKE = 0.5;
/**
 * Launch control (CarParams.launchSlip): it works while the tail follows the nose - the rear axle's slip angle under
 * LAUNCH_ALIGNED rad - and lets go as the tail steps out, its hold falling off by e every LAUNCH_FADE rad past that
 * (whatever the steering: a tap to hold the line keeps it, a power slide gets the drive back as it grows). It lets at
 * least LAUNCH_LEAST of the drive through, and moves its share LAUNCH_RATE per second per target's worth of slip off it.
 */
const LAUNCH_ALIGNED = 0.035;
const LAUNCH_FADE = 0.05;
const LAUNCH_LEAST = 0.2;
const LAUNCH_RATE = 8;
const CONNECTION_Y = 0; // suspension hard points, chassis space
const RIDE_Y = 0.55; // chassis center height at static ride
const G = 9.81;
/** A wheel has no lamps. */
const NO_LIGHTS: VehicleLights = { left: [], right: [], brake: [], third: [] };
const CALIPER_AT = new THREE.Matrix4();
const SHOW_FWD = new THREE.Vector3();
const LOAD_AXIS = new THREE.Vector3();
const LOAD_Q = new THREE.Quaternion();

/**
 * The body's friction on what it touches (the road, the rails, other cars; the lesser of the two: Min), by how far
 * over it is. Upright, 0.02: its underside grounding under a hard brake hardly slows it, and it slides along a rail
 * or another car rather than catching (at 0.1 grounding dragged it; at 0.3 light knocks rolled it). On its side or
 * its roof, 0.4 - metal on asphalt: at 0.02 a car rolled over at 100 km/h slid on ~1.2 km. Between, from 45 degrees
 * over to 90, an S-curve.
 */
export const BODY_FRICTION = { upright: 0.02, rolled: 0.4, fromDeg: 45 };
/**
 * What holds a car back besides its tyres and the air (mutable: training/railGrassDrag measures them on and off).
 * `rail`: scraping a guardrail, as metal sliding on metal - this times how hard it presses on the rail, at its centre
 * of mass (not the rail's own friction: the body's above - at its side, it tipped the car over); `railLow` sliding
 * along it slowly, easing up to `rail` at `railFullKmh` and over (slow, a scrape stopped it dead). `grass`: its tyres
 * in grass - this times the weight on them (rolling in soft ground; asphalt's ~0.015; 0.3 was too little held back),
 * `grassLow` slowly, easing up to `grass` at `grassFullKmh` and over (all of it slow, a car stuck in it could not
 * drive out).
 */
export const SURFACE_DRAG = { rail: 1.2, railLow: 0.2, railFullKmh: 150, grass: 0.6, grassLow: 0.1, grassFullKmh: 120 };

/** The body's friction with its up pointing `upY` (its roof's way, world y: 1 upright, 0 on its side, -1 on its roof). */
export function bodyFriction(upY: number): number {
  const from = Math.cos(THREE.MathUtils.degToRad(BODY_FRICTION.fromDeg));
  const t = Math.min(1, Math.max(0, (from - upY) / from));
  return BODY_FRICTION.upright + (BODY_FRICTION.rolled - BODY_FRICTION.upright) * t * t * (3 - 2 * t);
}

/** The mass one wheel carries standing still (kg): half its axle's share (comFwd puts more on the front). */
/**
 * How much faster the left rear wheel rolls than the right (rad/s) turning at `yawRate` (rad/s, + to the right: the
 * left one outside), neither slipping: the wheels HALF_TRACK either side of the middle, `r` their radius.
 */
export function lsdSpread(yawRate: number, r: number): number {
  return (yawRate * 2 * HALF_TRACK) / r;
}

export function wheelLoad(p: Pick<CarParams, 'mass' | 'comFwd' | 'wheelbase'>, front: boolean): number {
  const frontShare = 0.5 + p.comFwd / p.wheelbase;
  return (p.mass * (front ? frontShare : 1 - frontShare)) / 2;
}

export function quatFromYaw(yaw: number): { x: number; y: number; z: number; w: number } {
  return { x: 0, y: Math.sin(-yaw / 2), z: 0, w: Math.cos(-yaw / 2) };
}

/** A car's inertia (kg繚m簡) about its own axes: a box its length and width, 0.8 m high. */
function inertiaOf(p: CarParams): { x: number; y: number; z: number } {
  return {
    x: (p.mass / 12) * (0.8 * 0.8 + p.length * p.length),
    y: (p.mass / 12) * (p.width * p.width + p.length * p.length),
    z: (p.mass / 12) * (p.width * p.width + 0.8 * 0.8),
  };
}

const TMP_Q = new THREE.Quaternion();
const RESET_EULER = new THREE.Euler();
const TMP_V = new THREE.Vector3();
/** s its acceleration is smoothed over (a crash's spike, the springs' shake). */
const ACCEL_SMOOTH = 0.1;

/** Heading of an arbitrarily rotated body, measured on the road plane. */
function headingYaw(q: { x: number; y: number; z: number; w: number }): number {
  TMP_V.set(0, 0, -1).applyQuaternion(TMP_Q.set(q.x, q.y, q.z, q.w));
  return Math.atan2(TMP_V.x, -TMP_V.z);
}

type WheelState = ChassisWheel;

/**
 * The hood camera on each body (its own terms, m: up from its middle, along it - the nose -z): over the back of its
 * hood (36 % of its length back from the nose), 0.3 m above the hood there - measured on the model files (as made: a
 * body drawn bigger, its eye moved with it - modelScale.ts).
 */
const HOOD_EYE: Record<CarStyle, [y: number, z: number]> = {
  super: [0.6, -0.65], // (0.15 m over its hood: its short sloping hood seen at all)
  muscle: [0.68, -0.51],
  jdm: [0.78, -0.53],
  suv: [1.0, -0.9], // (the police SUV's stand-in body: models.ts buildPoliceSuv)
};

/**
 * The player's car: a Rapier chassis on four ray-cast wheels with our own
 * spring/damper suspension, anti-roll bars, rear-wheel drive and a tyre model
 * with a friction limit (wheelspin, lock-up, slides, oversteer).
 */
export class PlayerCar {
  readonly body: RAPIER.RigidBody;
  /** The body's collision shape: a box, or its spec's convex pieces (none for ghosts). */
  readonly colliders: RAPIER.Collider[];
  readonly mesh: THREE.Group;
  /** The hood camera's place on the car (its own terms: HOOD_EYE). */
  readonly hoodEye = new THREE.Vector3();
  private readonly lights: VehicleLights;
  private flames: ExhaustFlames | null = null;
  private held = false;
  private readonly backfire = new Backfire();
  private readonly visuals: ReturnType<typeof buildWheel>[] = [];
  /** Its suspension's hard points' height (chassis space: CONNECTION_Y, up as much as its tyres grew - modelScale.ts). */
  private readonly hardY: number;
  /** Its wheels drawn this much farther out than they are (its body drawn bigger than its file: modelScale.ts). */
  private readonly drawnScale: number;
  /** Its brake discs' temperatures (簞C; the wheels' order: FL, FR, RL, RR). */
  readonly discTemp = [BRAKE_HEAT.ambient, BRAKE_HEAT.ambient, BRAKE_HEAT.ambient, BRAKE_HEAT.ambient];
  /**
   * For show (the race's intro, game/intro): drawn this far ahead of where it is (m; behind: < 0), its wheels
   * rolled to it; the engine's rpm and throttle as heard and seen at the exhaust, and its brake lights (null: its
   * own).
   */
  showOffset = 0;
  /**
   * For show (the mountain road's intros: a car through its first hairpin): drawn here instead (a world pose), its
   * wheels rolled `rolled` m, its front ones turned `steer` rad (left +); heard going `vel` (world, m/s), its tyres
   * sliding `slip` m/s (its squeal: 0 gripping); null: where it is, as it is.
   */
  showPose: { pos: THREE.Vector3; quat: THREE.Quaternion; rolled: number; steer: number; vel: THREE.Vector3; slip: number } | null = null;
  showRev: { rpm: number; throttle: number } | null = null;
  showBrake: boolean | null = null;
  readonly chassis: TyreChassis;
  readonly wheels: WheelState[];
  params: CarParams;
  /** Its body and engine: which car it is (its engine's sound by it). */
  readonly style: CarStyle;
  private steer = 0;
  private throttle = 0;
  readonly gearbox = new Gearbox();
  /** Its nitro (full at the race's start: the game's; a reset on the road keeps it). */
  readonly nitro = new Nitro();
  readonly headlights: THREE.SpotLight[] = [];
  rpm = 900;
  /** The revs without the shunt (rpm is them with it); how long since the drive bit again (s); off the throttle since. */
  private baseRpm = 900;
  private sinceBite = Infinity;
  private offThrottle = false;
  /** A heel-and-toe blip under way (a downshift off the throttle: HEEL_TOE): s into it, the revs from and up to. */
  private toe: { t: number; from: number; top: number } | null = null;
  /** Launch control's share of the drive it lets through (CarParams.launchSlip): 1 while the rears are not over it. */
  private launchTrim = 1;
  /** Of the drive, what launch control lets through: launchTrim as much as it holds (the tail following the nose). */
  private launchShare = 1;
  /** Of the drive, what traction control lets through (CarParams.tractionSlip, tractionTrim). */
  private tractionShare = 1;
  /** In a burnout last step (four-wheel drive: the rears alone driven then). */
  private burnoutWas = false;
  /** Drift assist (CarParams.drift): how much it drifts (0..1: driftShare, by its slide). */
  private driftNow = 0;
  /** The body's slide (rad, signed) last step: its growing, for the drift assist's limit. */
  private lastSlide = 0;
  /** The slide its drift is held to (rad: the steering's, followed - driftFollow). */
  private driftHold = 0;
  /**
   * It drifts the keyboard racers' way (DriftAssist.arcade: turned by the inputs, no ceiling, its drive kept whole) -
   * any car set up with it, the player's and the AI's alike (the mountain road's).
   */
  get arcadeDrift(): boolean {
    return !!this.params.drift?.arcade;
  }
  /** An arcade drift: in it; thrown into it (the handbrake, braking with the wheel over) - s left to slide in. */
  private driftIn = false;
  private driftArm = 0;

  /** Every wheel off the ground (last step): flying - off a crest, or a crash's tumble (on its roof too). */
  get airborne(): boolean {
    return this.grounded() === 0;
  }

  /** Its wheels on the ground (0..1: their share, last step). */
  grounded(): number {
    let n = 0;
    for (const w of this.wheels) if (w.inContact) n++;
    return n / this.wheels.length;
  }
  /** How much it drifts (0..1: drift assist, by its slide). */
  get drifting(): number {
    return this.driftNow;
  }
  /**
   * Sliding sideways in an arcade drift: its rear's drive kept whole, the tyres are not "sliding" to the tyre model -
   * they grip straight on - yet slide sideways (marked, smoking and squealing as they do).
   */
  get slidingSideways(): boolean {
    return this.arcadeDrift && this.driftNow > 0.5;
  }
  /** s on the rev limiter (-1: off it). */
  private onLimiter = -1;
  driveMode: DriveMode = 'D';
  /** Optional grip multiplier by where across the road (d: e.g. the median's grass). */
  surfaceGrip: (d: number) => number = () => 1;
  /** The world it is in (its rail scrapes: PhysicsWorld.railPush). */
  private readonly physics: PhysicsWorld;
  /** The road it drives on (its s, d and road-relative yaw measured along it). */
  road: Centerline = STRAIGHT_ROAD;

  // Read back from the body after each physics step.
  s = 0;
  d = 0;
  /** Its heading against the road's where it is (0 along it, > 0 turned toward +d). */
  yaw = 0;
  /** Its heading in the world (0 along -z, > 0 turned toward +x): `yaw` on a straight road. */
  worldYaw = 0;
  vLong = 0;
  vLat = 0;
  /** Its acceleration (m/s簡) along its nose and across it (+ toward its right, +d), over the last ~ACCEL_SMOOTH s. */
  aLong = 0;
  aLat = 0;
  private lastVx = NaN;
  private lastVz = 0;

  /** Its body's outline from above (outlineOf): how far along the road it reaches (`lead`). */
  private readonly outline: number[];

  private prevPos = new THREE.Vector3();
  private currPos = new THREE.Vector3();
  private prevQuat = new THREE.Quaternion();
  private currQuat = new THREE.Quaternion();

  /**
   * @param scene where to add the car's model (and, for the player, its real
   * headlights). Null and no `opts.entity`: an AI training "ghost" - same
   * physics, no visuals, and it only touches the road.
   */
  constructor(physics: PhysicsWorld, scene: THREE.Scene | null, opts: PlayerCarOptions = {}) {
    this.physics = physics;
    const spec = opts.spec ?? STREET_RACER;
    this.style = spec.style;
    this.params = { ...spec.params };
    const p = this.params;
    this.outline = outlineOf(spec.collider, p.width, p.length);
    const ghost = !opts.entity && scene === null;
    const entity = opts.entity ?? { type: 'player' };
    // The mass is the body's own (COM at body y + comY, comFwd toward the nose), not its colliders' (they
    // weigh nothing): the collision shape can follow the car's body without changing how it drives.
    const bodyDesc = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(laneCenter(1), RIDE_Y, 0)
      .setCanSleep(false)
      .setAdditionalMassProperties(p.mass, { x: 0, y: p.comY, z: -p.comFwd }, inertiaOf(p), { x: 0, y: 0, z: 0, w: 1 });
    if (ghost) {
      // No collider at all: a ghost stands on its wheel rays only, and with dozens
      // of them stacked on the start line, the rays must not have to test each other.
      this.body = physics.world.createRigidBody(bodyDesc);
      this.colliders = [];
    } else {
      // No CCD: pressed along another car's side, it cut each step's whole travel short (its speed kept) - the
      // traffic car seen leaping ahead, as if tugged, then thrown off. A step is under a metre, a car's body wider
      // than that; scraping the rails (planes) it never cut, the same with it or without.
      this.body = physics.world.createRigidBody(bodyDesc);
      const shapes = spec.collider?.map((pts) => RAPIER.ColliderDesc.convexHull(new Float32Array(pts))!) ?? [
        RAPIER.ColliderDesc.roundCuboid(p.width / 2 - 0.05, 0.3, p.length / 2 - 0.05, 0.05).setTranslation(0, 0.1, 0),
      ];
      this.colliders = shapes.map((shape) => {
        const c = physics.world.createCollider(
          shape
            .setDensity(0)
            // The body slides on what it touches (BODY_FRICTION: upright; rolled over, more - set each step by
            // how far over it is, prePhysics). The tyres grip apart.
            .setFriction(BODY_FRICTION.upright)
            .setFrictionCombineRule(RAPIER.CoefficientCombineRule.Min)
            .setRestitution(0.05)
            .setCollisionGroups(entity.type === 'player' ? PLAYER_GROUPS : RIVAL_GROUPS) // (a police car: as a rival)
            .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS),
          this.body,
        );
        physics.register(c, entity);
        return c;
      });
    }

    // Wheels: 0 FL, 1 FR, 2 RL, 3 RR. A body drawn bigger than its file (modelScale.ts): its hard points up as much
    // as its tyres grew (the body as high off the road, its centre of mass too), its wheels drawn as far out as its
    // arches went (HALF_TRACK, what it drives on, as it was: its weight shifting in a turn the same).
    this.hardY = CONNECTION_Y + tyreGrowth(spec.style, p.wheelRadius);
    this.drawnScale = modelScale(spec.style);
    const wheels: WheelState[] = [];
    for (const [x, z] of [
      [-HALF_TRACK, -p.wheelbase / 2],
      [HALF_TRACK, -p.wheelbase / 2],
      [-HALF_TRACK, p.wheelbase / 2],
      [HALF_TRACK, p.wheelbase / 2],
    ]) {
      wheels.push(
        makeWheel(
          // Each spring as stiff as its corner is heavy (springK at a quarter of the weight; set each step,
          // prePhysics): the car sits level.
          { x, z, connY: this.hardY, r: p.wheelRadius, front: z < 0, springK: p.springK, bump: p.damperBump, rebound: p.damperRebound, mEff: wheelLoad(p, z < 0) * 0.9, gripScale: 1 },
          p.suspensionRest - 0.09,
        ),
      );
    }
    this.wheels = wheels;
    this.chassis = new TyreChassis(physics, this.body, wheels, this.chassisSetup());

    if (scene === null) {
      this.mesh = new THREE.Group();
      this.lights = { left: [], right: [], brake: [], third: [] };
      this.readBack();
      this.snapInterpolation();
      return;
    }
    const realLights = opts.realLights ?? true;
    // Without real lights it shows NPC-style glowing beams instead (rivals: real lights are expensive).
    const model = buildCar(p.width, PLAYER_H, p.length, opts.color ?? spec.color, spec.style, false, !realLights, opts.livery);
    mergeStillParts(model); // (its lamps and pipes a draw a material)
    mergePlainParts(model); // (its plain parts a draw, its shadows one)
    // Real low-beam headlights, one per lamp: the only car lights that actually
    // light the scene. Each is aimed a few degrees down (beams parallel) and
    // shaped by the low-beam cookie, so the road gets a sharp cut-off instead
    // of a round cone; the two beams overlap ahead and each casts its own shadow.
    for (const side of realLights ? [-1, 1] : []) {
      const x = side * (p.width / 2 - 0.4);
      const hl = createHeadlight(HEADLIGHTS.pair / 2);
      hl.position.set(x, -0.05, -p.length / 2 - 0.15);
      model.root.add(hl, hl.target);
      this.headlights.push(hl);
    }
    this.setHighBeam(false);
    this.mesh = model.root;
    const [eyeY, eyeZ] = HOOD_EYE[spec.style];
    // (measured on the files: where it is on the body as drawn)
    this.hoodEye.set(0, FILE_GROUND + (eyeY - FILE_GROUND) * this.drawnScale, eyeZ * this.drawnScale);
    this.lights = model.lights;
    const tips = (model.root.userData.exhausts ?? []) as THREE.Vector3[];
    if (tips.length) this.flames = new ExhaustFlames(this.mesh, tips);
    for (let i = 0; i < 4; i++) {
      const w = buildWheel(p.wheelRadius, WHEEL_W, spec.style, i % 2 === 0); // even: the left wheels
      this.mesh.add(w.steer);
      this.visuals.push(w);
    }
    scene!.add(this.mesh);
    this.readBack();
    this.snapInterpolation();
  }

  get speed(): number {
    return this.vLong;
  }

  /** Its body's size (m): its collider, the box others see. */
  get width(): number {
    return this.params.width;
  }

  get length(): number {
    return this.params.length;
  }

  /**
   * How far along the road (m, as `s`) the frontmost point of its body is, whichever way it faces (going backwards:
   * its tail): the race's places and its finish go by it.
   */
  get lead(): number {
    return this.s + reachAhead(this.outline, this.yaw);
  }

  /** Yaw rate (rad/s), positive turning toward +d like `yaw`: against the road's, as `yaw` (on a bend the road turns as it goes along it). */
  get yawRate(): number {
    const w = -this.body.angvel().y;
    if (this.road.straight) return w;
    const k = this.road.curvature(this.s);
    const along = this.vLong * Math.cos(this.yaw) - this.vLat * Math.sin(this.yaw);
    return w - (k * along) / Math.max(0.2, 1 - k * this.d);
  }

  /** Roll rate (rad/s about its own nose, + leaning onto its right side) and pitch rate (+ nose up). */
  get rollRate(): number {
    return -this.localSpin().z;
  }

  get pitchRate(): number {
    return this.localSpin().x;
  }

  /** The body's angular velocity in its own axes (x its right, y up, z its tail). */
  private localSpin(): THREE.Vector3 {
    const w = this.body.angvel();
    const q = this.body.rotation();
    return TMP_V.set(w.x, w.y, w.z).applyQuaternion(TMP_Q.set(q.x, q.y, q.z, q.w).invert());
  }

  /** Where the steering is now (-1..1): the input after its rise / return ramp. */
  get wheel(): number {
    return this.steer;
  }

  /** Strongest tyre slide this step (m/s of slip), for sound. */
  get maxSlip(): number {
    if (!this.slidingSideways) return this.chassis.maxSlip;
    let m = 0; // (sliding sideways in an arcade drift: every tyre on the ground)
    for (const w of this.wheels) if (w.inContact) m = Math.max(m, w.slip);
    return m;
  }

  private chassisSetup(speed = 0) {
    const p = this.params;
    const tire: TireParams = {
      muPeak: p.muPeak,
      muSlide: p.muSlide,
      slipAnglePeak: p.slipAnglePeak,
      rollingResistance: 0.012,
      regripSpeed: 0.6,
      slipFalloff: p.slipFalloff,
      latGrip: (p.latGrip ?? 1) * pressureGripScale(speed, p), // (the pressure: cornering only)
      longGrip: p.longGrip,
    };
    return {
      rest: p.suspensionRest,
      travel: p.suspensionTravel,
      progressFrom: p.springProgressFrom,
      progressMult: p.springProgressMult,
      inertia: p.wheelInertia,
      antiRoll: [
        [0, 1, p.antiRollFront],
        [2, 3, p.antiRollRear],
      ] as [number, number, number][],
      rollInfluence: rollInfluenceAt(speed, p),
      tire,
      surfaceGrip: (x: number, z: number) => this.surfaceGrip(this.road.project(x, z, this.s).d),
      frontBrakeApart: p.frontBrakeApart,
    };
  }

  /** The body's friction as it is lying now (bodyFriction: upright, or over on its side or roof). */
  private rollFriction(): void {
    const q = this.body.rotation();
    const upY = 1 - 2 * (q.x * q.x + q.z * q.z); // (its up's world y)
    const f = bodyFriction(upY);
    // (set only as it changes - but always onto its ends, not left a little off them)
    const end = f === BODY_FRICTION.upright || f === BODY_FRICTION.rolled;
    if (f === this.bodyFrictionNow || (!end && Math.abs(f - this.bodyFrictionNow) < 0.002)) return;
    this.bodyFrictionNow = f;
    for (const c of this.colliders) c.setFriction(f);
  }
  private bodyFrictionNow = BODY_FRICTION.upright;

  /** Driver input ??wheel torques ??tyre forces, plus suspension and aero. Call before world.step. */
  prePhysics(input: DriveInput, dt: number): void {
    const p = this.params;
    this.readBack();
    this.rollFriction();

    // (a wheel's or a stick's taken as it is; the keys' smoothed)
    this.steer = input.analogSteer ? Math.max(-1, Math.min(1, input.steer)) : smoothSteer(this.steer, input.steer, p, dt);
    const slide = Math.atan2(this.vLat, Math.max(Math.abs(this.vLong), 1));
    const bodySlip = Math.abs(slide);
    // Drift assist (drift): the more it slides, the more the car the driver's - no switch; the handbrake only by the
    // slide it starts (the player's: at once its grip dropped and the car turned round).
    const assist = p.drift && !input.hold ? p.drift : undefined;
    const share = assist ? driftShare(slide, this.vLong, assist) : 0;
    const keyboard = assist?.arcade;
    if (keyboard) {
      // (an arcade drift: in on the handbrake or braking with the wheel over - enterArm s on from either - else a big
      // slide; in, till the slide is gone)
      const thrown = input.handbrake || (input.brake >= 0.5 && Math.abs(this.steer) >= keyboard.enterSteer);
      this.driftArm = thrown ? keyboard.enterArm : Math.max(0, this.driftArm - dt);
      const big = driftShare(slide, this.vLong, { ...assist, from: arcadeEnterFrom(this.vLong, keyboard), full: keyboard.enterFull });
      if (share <= 0) this.driftIn = false;
      else if (this.driftArm > 0 || big >= 1) this.driftIn = true;
      this.driftNow = arcadeShare(share, big, this.driftIn, this.driftNow, dt, keyboard);
    } else this.driftNow = share;
    const dw = this.driftNow; // (how much it drifts: `w` the wheels below)
    // Driver input: relative to the nose, range from speed. Hands off: wheels trail the slide.
    const steerAngleCmd = steerAngle(this.steer, this.vLong, this.vLat, p, input.directSteer && input.analogSteer);
    // Stability control: nudge the rotation toward what the steering asks for (not on the handbrake: the slide
    // it asks for let be - with the drift assist, by the slide only, as the rest of it; drifting, not till the slide
    // nears a spin).
    const yawRate = -this.body.angvel().y;
    let esc = input.handbrake && !input.hold && !p.drift ? 0 : escTorque(yawRate, escTargetYawRate(steerAngleCmd, this.vLong, p), this.vLong, p);
    const slideRate = (slide - this.lastSlide) / dt;
    this.lastSlide = slide;
    // (drifting, as much as it does: the stability control only near a spin; the slide pulled back to what the steering
    // sets, at any slide - the stability control can't, full lock asks for the spin: the wheel let go straight on,
    // slowly; held into the turn, more, slowly. From the slide it starts at; on the handbrake too - its swing as quick
    // as the angle held grows (the player's: let be, the locked rear turned the car round at once). The spring all of it
    // from any slide, at speed (the player's: as it drifted, it turned quick at 1-6簞 before the spring took hold).
    const atSpeed = assist ? driftSpeed(this.vLong, assist) : 0;
    const arcade = this.arcadeDrift ? assist?.arcade : undefined;
    if (assist && arcade) {
      // The player's car (ArcadeDrift): turned by the inputs - into the turn and the gas more slide, counter-steering and
      // off the gas less, its change damped - no ceiling; its drive kept whole (below), pushing along the nose: it
      // circles. Past `safe` the spring, and the stability control from escFrom: a last net.
      const into = driftInto(slide, this.steer);
      if (atSpeed > 0) {
        esc = esc * (1 + (driftEsc(bodySlip, { ...assist, escFrom: arcade.escFrom, escFull: arcade.escFull }) - 1) * dw);
        // (the tyres' doing: as much as they are on the ground - off it, in the air, no turning it)
        esc += atSpeed * this.grounded() * (arcadeTurn(slide, slideRate, into, this.throttle, dw, arcade) + driftLimit(slide, slideRate, assist, arcade.safe));
      }
    } else if (assist) {
      const target = driftHeld(driftInto(slide, this.steer), assist);
      if (atSpeed === 0) this.driftHold = bodySlip;
      else {
        this.driftHold = driftFollow(this.driftHold, target, dt, assist);
        esc = esc * (1 + (driftEsc(bodySlip, assist) - 1) * dw) + atSpeed * driftLimit(slide, slideRate, assist, this.driftHold);
        // (on the throttle, the body turned to slide more - the spring above holding it some way past the steering's)
        esc += driftSpin(slide, this.throttle, dw, assist);
      }
    }
    if (esc !== 0) this.body.applyTorqueImpulse({ x: 0, y: -esc * dt, z: 0 }, true);
    const targetThrottle = input.throttle;
    this.throttle += Math.sign(targetThrottle - this.throttle) * Math.min(Math.abs(targetThrottle - this.throttle), p.throttleRise * dt);

    // Engine power is limited by how fast the driven wheels turn (wheelspin eats power). Four-wheel drive (frontDrive):
    // the front axle's too, by its share (a burnout: the rears alone, the front brakes holding the car).
    const fd = this.burnoutWas ? 0 : (p.frontDrive ?? 0);
    const rearOmega = (this.wheels[2].omega + this.wheels[3].omega) / 2;
    const driveOmega = drivenOmega((this.wheels[0].omega + this.wheels[1].omega) / 2, rearOmega, fd);
    const gear = this.gearbox.gear, wasShifting = this.gearbox.shifting, heard = this.heardRpm;
    this.gearbox.update(this.vLong, dt, p, driveOmega);
    // Displayed / audible rpm bounces off the limiter but never far past it; it winds down, not drops, as the
    // wheels slow (revsFalling) - but for a shift, whose own fall (the gearbox's) is the gearbox's speed.
    // (the driven wheels off the ground - rolled over, flying - off the throttle the engine let go of them: freeRevs)
    const drivenFree = this.wheels[2].load <= 0 && this.wheels[3].load <= 0 && (fd === 0 || (this.wheels[0].load <= 0 && this.wheels[1].load <= 0));
    const wheelRevs = this.gearbox.engineRpm(driveOmega, p);
    const revs = Math.min(p.redline * 1.03, drivenFree ? freeRevs(wheelRevs, this.gearbox.engineRpm(this.vLong / p.wheelRadius, p), this.throttle) : wheelRevs);
    const shifting = this.gearbox.shifting || this.gearbox.gear !== gear;
    this.baseRpm = shifting ? revs : revsFalling(this.baseRpm, revs, dt);
    // The drive biting again - an upshift's, or the throttle back on (driving) after it was let off: the
    // driveline's slack taken up, the revs shudder a moment (shuntRevs) as they carry on.
    if (this.throttle < SHUNT_OFF) this.offThrottle = true;
    const tipIn = this.offThrottle && this.throttle > SHUNT_ON && Math.abs(this.vLong) > SHUNT_MIN_SPEED;
    if (tipIn || (wasShifting && !this.gearbox.shifting)) {
      this.sinceBite = 0;
      this.offThrottle = false;
    } else this.sinceBite += dt;
    this.rpm = this.baseRpm + shuntRevs(this.sinceBite, input.throttle);
    // A downshift off the throttle: heel and toe - blipped from the revs heard up past the lower gear's, let go onto
    // them (heard and seen: heardRpm, shownThrottle; its exhaust popping as it is let go).
    if (this.gearbox.gear < gear && this.throttle < HEEL_TOE.off) {
      this.toe = { t: 0, from: heard, top: Math.min(p.redline, revs + HEEL_TOE.over * p.redline) };
    } else if (this.toe && (this.toe.t += dt) > HEEL_TOE.hold && heelToeRevs(this.toe.t, this.toe.from, this.toe.top, this.rpm) <= this.rpm) {
      this.toe = null;
    }
    // On the rev limiter: how long (the gauge's needle bounces by it, gaugeRpm).
    this.onLimiter = this.rpm >= p.redline * LIMITER_SHARE && this.throttle > 0.5 ? Math.max(0, this.onLimiter) + dt : -1;
    // Nitro: a harder push, a little past the limiter (on the throttle only).
    const boost = this.nitro.update(dt, !!input.nitro && input.throttle > 0, p.nitroBurn ?? 1);
    const limit = boost ? { ...p, maxSpeed: p.maxSpeed * NITRO.topSpeed } : p;
    const cmd = driveCommand({ ...input, throttle: this.throttle }, this.vLong, limit, this.driveMode);
    this.driveMode = cmd.mode;
    this.burnoutWas = !!cmd.burnout;
    const frontShare = cmd.burnout ? 0 : (p.frontDrive ?? 0); // (the drive's to the front axle, now)
    // Forward drive comes from the engine through the current gear (reverse keeps
    // the simple pedal force). The rev limiter bounds wheelspin.
    if (cmd.engineForce > 0) cmd.engineForce = this.gearbox.wheelTorque(this.throttle, driveOmega, p) / p.wheelRadius;
    if (boost && this.driveMode === 'D') cmd.engineForce *= NITRO.force * (p.nitroForce ?? 1);
    // Stability control also trims power once the car is sliding sideways (never all of it: escPowerTrim) - the less
    // the more it drifts (the throttle the driver's).
    if (p.escGain > 0 && cmd.engineForce > 0) cmd.engineForce *= 1 + (escPowerTrim(bodySlip) - 1) * (1 - dw);
    // Drifting, the drive eased as the slide grows big (driftDrive: full throttle on the keys spun it round).
    // (the player's arcade drift: none - its drive kept whole, pushing along the nose: it circles)
    if (dw > 0 && p.drift && !arcade && cmd.engineForce > 0) cmd.engineForce *= 1 + (driftDrive(bodySlip, p.drift) - 1) * dw;
    // Launch control (launchSlip): the tail following the nose, the drive eased back to hold the rear tyres' slip at its
    // target - near their grip's peak, a little smoke - not all of it lost spinning them up; the tail stepping out, it
    // lets them be (power slides).
    if (p.launchSlip !== undefined && cmd.engineForce > 0 && !cmd.burnout) {
      // The rear axle's sideways speed: the body's, and the turning swinging the tail (it sits wheelbase / 2 + comFwd
      // behind the centre of mass); its hold on the drive, 1 while the tail follows the nose, fading as it steps out.
      const rearLat = this.vLat + this.body.angvel().y * (p.wheelbase / 2 + p.comFwd);
      const rearSlipAngle = Math.abs(Math.atan2(rearLat, Math.max(Math.abs(this.vLong), 1)));
      const hold = Math.exp(-Math.max(0, rearSlipAngle - LAUNCH_ALIGNED) / LAUNCH_FADE);
      const slip = driveOmega * p.wheelRadius - this.vLong; // (the driven wheels': four-wheel drive, both axles by their shares)
      // (Learning as much as it holds: let go in a slide, it comes back where it left off.)
      this.launchTrim = Math.min(1, Math.max(LAUNCH_LEAST, this.launchTrim + hold * LAUNCH_RATE * dt * ((p.launchSlip - slip) / p.launchSlip)));
      this.launchShare = 1 - hold * (1 - this.launchTrim);
      cmd.engineForce *= this.launchShare;
    } else this.launchTrim = this.launchShare = 1;
    // Traction control (tractionSlip): the drive eased to hold the rear tyres' slip, sliding or not - the one spinning
    // more (the diff lets the inside one spin up: their mean hid it), each against its own ground speed round a bend.
    // (the more it drifts, the less of it: a drift is the tail on wheelspin)
    if (p.tractionSlip !== undefined && cmd.engineForce > 0 && !cmd.burnout && dw < 1) {
      const turn = yawRate * HALF_TRACK;
      let slip = Math.max(this.wheels[2].omega * p.wheelRadius - (this.vLong + turn), this.wheels[3].omega * p.wheelRadius - (this.vLong - turn));
      // (four-wheel drive: the front tyres' too)
      if (frontShare > 0) slip = Math.max(slip, this.wheels[0].omega * p.wheelRadius - (this.vLong + turn), this.wheels[1].omega * p.wheelRadius - (this.vLong - turn));
      this.tractionShare = tractionTrim(this.tractionShare, slip, p.tractionSlip, dt);
      cmd.engineForce *= 1 + (this.tractionShare - 1) * (1 - dw);
    } else this.tractionShare = 1;
    // Braking, the tyres' grip straight on times brakeGrip (each car's stopping distance, the user's: the ABS braking at
    // the tyres' limit stopped them shorter than real cars), the rears' times rearBrakeGrip too (the police SUV's: its
    // rear tyres' grip, made for pulling away, braked at a road car's share).
    const braking = cmd.brake > 0 && !cmd.burnout;
    const bias = p.brakeFrontBias;
    let frontLong = 1, rearLong = 1;
    if (braking) {
      frontLong *= p.brakeGrip ?? 1;
      rearLong *= (p.brakeGrip ?? 1) * (p.rearBrakeGrip ?? 1);
    }
    rearLong *= p.rearLongGrip ?? 1;
    const brakeTorqueFront = (input.hold ? 1 : cmd.brake) * p.brakeForceMax * bias * 0.5 * p.wheelRadius;
    // A burnout (both keys, stopped): the front brakes hold it, the driven rear wheels spin free of theirs.
    let brakeTorqueRear = cmd.burnout ? 0 : (input.hold ? 1 : cmd.brake) * p.brakeForceMax * (1 - bias) * 0.5 * p.wheelRadius;
    // The handbrake lever: the rear wheels alone (HANDBRAKE of the whole brakes' force on them), the drive cut (the
    // clutch down) - skidding, the rear tyres lose their grip sideways, the tail steps out.
    const lever = !!input.handbrake && !input.hold;
    if (lever) brakeTorqueRear = Math.max(brakeTorqueRear, HANDBRAKE * p.brakeForceMax * 0.5 * p.wheelRadius);
    // (each axle its share of the drive: four-wheel drive's front one frontShare, the rest the rear's)
    const driveTorqueRear = lever ? 0 : (1 - frontShare) * cmd.engineForce * 0.5 * p.wheelRadius;
    const driveTorqueFront = lever ? 0 : frontShare * cmd.engineForce * 0.5 * p.wheelRadius;
    setBrake(this.lights, this.showBrake ?? (cmd.brake > 0 && (Math.abs(this.vLong) > 0.5 || !!cmd.burnout)));

    // Limited-slip diff: torque moves from the faster-spinning rear wheel to the slower one,
    // so both rears light up (and hook up) together instead of one-wheel peel. Only past the speeds the turning asks
    // of them (lsdSpread: the outer wheel rolling faster; lsdTurnFree of it): one spinning it locks, rolling round a
    // bend it lets them be (locking those too it holds the car straight - the muscle car's 600 turned it half as fast
    // as the supercar on a light steer).
    const spread = (this.wheels[2].omega - this.wheels[3].omega) - (p.lsdTurnFree ?? 1) * lsdSpread(yawRate, p.wheelRadius);
    const lsd = Math.max(-p.lsdMax, Math.min(p.lsdMax, p.lsd * spread));
    this.chassis.setup = this.chassisSetup(this.vLong);
    const speedNow = Math.hypot(this.vLong, this.vLat);
    const grip = aeroGripScale(speedNow, p);
    for (const w of this.wheels) {
      w.springK = (p.springK * wheelLoad(p, w.front)) / (p.mass / 4); // as stiff as its corner is heavy
      w.bump = p.damperBump;
      w.rebound = p.damperRebound;
      // In a burnout the spinning rear tyres push less (arcade): the front brakes hold every car, even a tail-heavy one.
      // Drifting, the rear's grip less, sideways and straight on, the throttle on or off: drift.rearGrip of it drifting
      // all the way, as much less as it drifts.
      const driftRear = p.drift ? 1 + (p.drift.rearGrip - 1) * dw : 1;
      w.gripScale = (w.front ? 1 : p.rearGrip * (cmd.burnout ? BURNOUT_REAR_GRIP : 1) * driftRear) * grip;
      // (the player's arcade drift: the rear's grip less sideways only - its drive straight on kept whole)
      w.longScale = w.front ? frontLong : rearLong * (arcade && driftRear > 0 ? 1 / driftRear : 1);
      w.dragged = lever && !w.front; // (the handbrake's locked rear tyres: dragged, holding sideways as their tail swings out)
      w.abs = !!p.abs && !w.dragged; // (the handbrake's lever: past the ABS)
    }
    const brakes = [brakeTorqueFront, brakeTorqueFront, brakeTorqueRear, brakeTorqueRear];
    // (the driven wheels off the ground: the driveline dragging them down off the throttle - freeDrag)
    const free = freeDrag(this.gearbox, p, this.vLong, this.throttle);
    const frontFree = frontShare > 0 ? free : undefined;
    this.chassis.step(dt, [steerAngleCmd, steerAngleCmd, 0, 0], [driveTorqueFront, driveTorqueFront, driveTorqueRear - lsd, driveTorqueRear + lsd], brakes, [frontFree, frontFree, free, free]);
    // The brake discs heated by what their brakes take out of the wheels, cooled by the air - each wheel as if turning
    // at least with the road (the ABS keeps them turning; under a crawl, or a car without it, a locked disc would take
    // in nothing: heated as a real car's), but for the handbrake's rear wheels, locked as they are.
    const rolling = Math.abs(this.vLong) / p.wheelRadius;
    for (let i = 0; i < 4; i++) {
      const omega = Math.abs(this.wheels[i].omega);
      const turning = lever && i >= 2 ? omega : Math.max(omega, rolling);
      this.discTemp[i] = discHeatStep(this.discTemp[i], brakes[i], turning, speedNow, dt);
    }

    // 3) Aerodynamics: drag against motion, downforce growing with speed.
    const lv = this.body.linvel();
    const sp = Math.hypot(lv.x, lv.z);
    // Sliding, the car pushed toward its nose (driftCarve: by its slide, from any): square to its motion, its speed as it
    // was - on the handbrake too (the player's: the handbrake only locks the rear wheels).
    if (p.drift && !input.hold && this.vLong > 0 && sp > 1) {
      const a = Math.min(driftCarve(slide, this.vLong, this.throttle, p.drift), (bodySlip * sp) / dt);
      const h = this.worldYaw, phi = Math.atan2(this.vLat, this.vLong), way = Math.sign(phi);
      // (its motion turned toward the nose: in the body's frame (sin phi, -cos phi) the side it slides, along (fx, fz), lateral (cos h, sin h))
      const pl = way * Math.sin(phi), pt = -way * Math.cos(phi);
      // (the player's arcade drift: the tyres' push, as much as they are on the ground)
      const k = this.body.mass() * a * dt * (this.arcadeDrift && p.drift.arcade ? this.grounded() : 1);
      this.body.applyImpulse({ x: k * (pl * Math.sin(h) + pt * Math.cos(h)), y: 0, z: k * (-pl * Math.cos(h) + pt * Math.sin(h)) }, true);
      // ...and paid for: slowed against its motion, the more the more sideways it slides (driftCarveCost), never past a stop
      const cost = driftCarveCost(slide, p.drift);
      if (cost > 0) {
        const slow = Math.min(k * cost, (this.body.mass() * sp) / 2) / sp;
        this.body.applyImpulse({ x: -lv.x * slow, y: 0, z: -lv.z * slow }, true);
      }
    }
    if (sp > 0.1) {
      const drag = p.dragK * sp * dt;
      const down = p.downforceK * sp * sp * dt;
      this.body.applyImpulse({ x: -lv.x * drag, y: -down, z: -lv.z * drag }, true);
    }
    // 4) Scraping a guardrail and the tyres in grass: held back, at its centre of mass (no roll from it - a rail's own
    // friction at the body's side tipped it over). The rail: against its sliding along the rail only (straight into it,
    // none - the hit itself stops that), by how hard it presses on it (its contacts' last step); never past a stop
    // along it. The grass: against the way it goes, by the weight on its tyres in it, less slowly (SURFACE_DRAG.
    // grassLow); never past a stop.
    if (sp > 0.1) {
      const rail = this.physics.railPush(this.body.handle);
      if (rail) {
        const into = lv.x * rail.nx + lv.z * rail.nz;
        const ax = lv.x - into * rail.nx;
        const az = lv.z - into * rail.nz;
        const along = Math.hypot(ax, az);
        const u = Math.min(1, (along * 3.6) / SURFACE_DRAG.railFullKmh);
        const mu = SURFACE_DRAG.railLow + (SURFACE_DRAG.rail - SURFACE_DRAG.railLow) * u * u * (3 - 2 * u);
        const back = Math.min(mu * rail.impulse, this.body.mass() * along);
        if (along > 0.1 && back > 0) this.body.applyImpulse({ x: (-ax / along) * back, y: 0, z: (-az / along) * back }, true);
      }
      let grass = 0;
      for (const w of this.wheels) if (w.inContact && w.surface < 1) grass += w.load;
      const g = Math.min(1, (sp * 3.6) / SURFACE_DRAG.grassFullKmh);
      const grassMu = SURFACE_DRAG.grassLow + (SURFACE_DRAG.grass - SURFACE_DRAG.grassLow) * g * g * (3 - 2 * g);
      const back = Math.min(grassMu * grass * dt, this.body.mass() * sp);
      if (back > 0) this.body.applyImpulse({ x: (-lv.x / sp) * back, y: 0, z: (-lv.z / sp) * back }, true);
    }

    this.prevPos.copy(this.currPos);
    this.prevQuat.copy(this.currQuat);
  }

  /** Call after world.step. */
  postPhysics(): void {
    this.readBack();
    const v = this.body.linvel();
    if (!Number.isNaN(this.lastVx)) {
      const ax = (v.x - this.lastVx) / PHYSICS_DT;
      const az = (v.z - this.lastVz) / PHYSICS_DT;
      const k = PHYSICS_DT / (ACCEL_SMOOTH + PHYSICS_DT);
      const h = this.worldYaw;
      this.aLong += k * (ax * Math.sin(h) - az * Math.cos(h) - this.aLong);
      this.aLat += k * (ax * Math.cos(h) + az * Math.sin(h) - this.aLat);
    }
    this.lastVx = v.x;
    this.lastVz = v.z;
    const t = this.body.translation();
    const q = this.body.rotation();
    this.currPos.set(t.x, t.y, t.z);
    this.currQuat.set(q.x, q.y, q.z, q.w);
  }

  private readBack(): void {
    const t = this.body.translation();
    const v = this.body.linvel();
    const h = headingYaw(this.body.rotation());
    this.worldYaw = h;
    const at = this.road.project(t.x, t.z, this.s);
    this.s = at.s;
    this.d = at.d;
    const rel = h - this.road.heading(at.s);
    this.yaw = this.road.straight ? h : Math.atan2(Math.sin(rel), Math.cos(rel));
    const fx = Math.sin(h);
    const fz = -Math.cos(h);
    this.vLong = v.x * fx + v.z * fz;
    this.vLat = v.x * Math.cos(h) + v.z * Math.sin(h);
  }

  private snapInterpolation(): void {
    this.lastVx = NaN; // (moved: no acceleration from the jump)
    this.aLong = 0;
    this.aLat = 0;
    const t = this.body.translation();
    const q = this.body.rotation();
    this.currPos.set(t.x, t.y, t.z);
    this.prevPos.copy(this.currPos);
    this.currQuat.set(q.x, q.y, q.z, q.w);
    this.prevQuat.copy(this.currQuat);
  }

  /** Its body given its params' mass, centre of mass and inertia anew (read only when it was built: a setup changing them, vehicles/mountainSetup). */
  applyMass(): void {
    const p = this.params;
    this.body.setAdditionalMassProperties(p.mass, { x: 0, y: p.comY, z: -p.comFwd }, inertiaOf(p), { x: 0, y: 0, z: 0, w: 1 }, true);
  }

  /** Place the car in a lane, upright, pointing down the road, at the given speed. */
  /** Take the car out of the world for good (another car type takes its place): body, collider, model and lights. */
  dispose(physics: PhysicsWorld): void {
    for (const c of this.colliders) physics.unregister(c);
    physics.world.removeRigidBody(this.body); // its colliders go with it
    this.flames?.dispose();
    // What is its own on the GPU (not its file's shared parts): its lamps' and pipes' merged meshes, its headlights'
    // shadow maps (three frees them only so).
    this.mesh.traverse((o) => {
      if (!(o as THREE.Mesh).isMesh) return;
      if (o.userData.ownGeometry) (o as THREE.Mesh).geometry.dispose();
      if (o.userData.ownMaterial) ((o as THREE.Mesh).material as THREE.Material).dispose(); // (the police SUV's light bar)
    });
    for (const hl of this.headlights) hl.dispose();
    this.mesh.removeFromParent();
  }

  /**
   * Its exhaust's flames this frame (`dt` s; 0 paused): a backfire lifting off at high revs, blue on nitro. Whether
   * a flame lit (its pop's cue; not on nitro, its flame not shown).
   */
  exhaust(dt: number): boolean {
    const pops = this.backfire.update(dt, this.shownThrottle, this.shownRpm / this.params.redline);
    this.flames?.update(dt, pops, this.nitro.active);
    return this.backfire.lit && !this.nitro.active;
  }

  /**
   * A braking load for show (call before each physics step): what braking at `decel` m/s簡 does to the body -
   * the grip at the road behind its centre of mass pitching it nose down (mass x decel x the centre's height) - as
   * a torque on its own springs, while it stands held (the intro's cars, drawn arriving: they dive and come back
   * on their own suspension, as tuned).
   */
  brakeLoad(decel: number, dt: number): void {
    if (decel <= 0) return;
    const q = this.body.rotation();
    LOAD_AXIS.set(1, 0, 0).applyQuaternion(LOAD_Q.set(q.x, q.y, q.z, q.w)); // its right: nose down is about it, negative
    const height = this.body.translation().y + this.params.comY;
    const impulse = -this.params.mass * decel * height * dt;
    this.body.applyTorqueImpulse({ x: LOAD_AXIS.x * impulse, y: LOAD_AXIS.y * impulse, z: LOAD_AXIS.z * impulse }, true);
  }

  /** The engine as heard and seen at the exhaust: its own (a heel-and-toe blip in it), or a blip put on for show (`showRev`). */
  get shownRpm(): number {
    return this.showRev?.rpm ?? this.heardRpm;
  }

  /** Its own revs as heard: the engine's, a heel-and-toe blip on them. */
  private get heardRpm(): number {
    return this.toe ? heelToeRevs(this.toe.t, this.toe.from, this.toe.top, this.rpm) : this.rpm;
  }

  /** The rpm on the gauge: the engine's (a heel-and-toe blip in it), its needle bouncing on the rev limiter (limiterBounce). */
  get gaugeRpm(): number {
    return this.heardRpm + (this.onLimiter >= 0 ? limiterBounce(this.onLimiter) : 0);
  }

  /** A heel-and-toe blip's throttle on (HEEL_TOE.hold s of it). */
  get blipping(): boolean {
    return !!this.toe && this.toe.t < HEEL_TOE.hold;
  }

  get shownThrottle(): number {
    return this.showRev?.throttle ?? (this.blipping ? Math.max(HEEL_TOE.throttle, this.throttle) : this.throttle);
  }

  /**
   * Held to its spot (the start grid) or let go: it can't move along the ground nor turn, but rises, squats and
   * rocks on its springs and spins its wheels as it pleases (a burnout on the line goes nowhere).
   */
  holdInPlace(on: boolean): void {
    if (on === this.held) return;
    this.held = on;
    this.body.setEnabledTranslations(!on, true, !on, true);
    this.body.setEnabledRotations(true, !on, true, true);
    if (on) {
      const v = this.body.linvel();
      const w = this.body.angvel();
      this.body.setLinvel({ x: 0, y: v.y, z: 0 }, true);
      this.body.setAngvel({ x: w.x, y: 0, z: w.z }, true);
    }
  }

  resetTo(s: number, lane: number, speed: number): void {
    this.resetAt(s, laneCenter(lane), speed);
  }

  /** Place the car at road position (s, d), upright on the road (pitched to its grade, leaning with its bank), pointing down it, at `speed`. */
  resetAt(s: number, d: number, speed: number): void {
    const p = this.params;
    if (this.road.hilly) {
      const at = this.road.toWorld(s, d);
      const th = this.road.heading(s);
      const pitch = Math.atan(this.road.grade(s));
      const roll = Math.atan(this.road.crossSlope(s)); // (+: its right side up)
      this.body.setTranslation({ x: at.x, y: this.road.surfaceHeight(s, d) + RIDE_Y + 0.02, z: at.z }, true);
      const q = TMP_Q.setFromEuler(RESET_EULER.set(pitch, -th, roll, 'YXZ'));
      this.body.setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }, true);
      const c = Math.cos(pitch);
      this.body.setLinvel({ x: speed * c * Math.sin(th), y: speed * Math.sin(pitch), z: -speed * c * Math.cos(th) }, true);
    } else if (this.road.straight) {
      this.body.setTranslation({ x: d, y: RIDE_Y + 0.02, z: -s }, true);
      this.body.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true);
      this.body.setLinvel({ x: 0, y: 0, z: -speed }, true);
    } else {
      // Along the road where it is put.
      const at = this.road.toWorld(s, d);
      const th = this.road.heading(s);
      this.body.setTranslation({ x: at.x, y: RIDE_Y + 0.02, z: at.z }, true);
      this.body.setRotation(quatFromYaw(th), true);
      this.body.setLinvel({ x: speed * Math.sin(th), y: 0, z: -speed * Math.cos(th) }, true);
    }
    this.s = s; // (the projection's hint: from where it is now)
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.steer = 0;
    this.throttle = 0;
    this.driftNow = 0;
    this.driftIn = false;
    this.driftArm = 0;
    this.lastSlide = 0;
    this.driftHold = 0;
    this.backfire.reset();
    this.toe = null;
    this.gearbox.reset();
    // (the revs from the idle: kept, a race restarted at speed wound down from them under the new intro)
    this.rpm = this.baseRpm = p.idleRpm;
    this.sinceBite = Infinity;
    this.offThrottle = false;
    this.driveMode = 'D';
    this.discTemp.fill(BRAKE_HEAT.ambient); // (put back on the road: its discs cold)
    for (const w of this.wheels) {
      w.omega = speed / p.wheelRadius;
      w.susp = p.suspensionRest - (p.mass * G) / 4 / p.springK; // the same at every corner (springs as stiff as it is heavy)
      w.sliding = false;
    }
    this.readBack();
    this.snapInterpolation();
  }

  /** Interpolated chassis pose and current wheel poses for rendering (`showOffset` ahead, its wheels rolled to it). */
  render(alpha: number, flares?: LightFlares): void {
    this.mesh.position.lerpVectors(this.prevPos, this.currPos, alpha);
    this.mesh.quaternion.slerpQuaternions(this.prevQuat, this.currQuat, alpha);
    // Along its heading on the ground, level (its pitch left out: a dive's few degrees over the arrival's tens of
    // metres lifted the whole car, wheels and all, off the road).
    if (this.showOffset !== 0) {
      SHOW_FWD.set(0, 0, -1).applyQuaternion(this.mesh.quaternion).setY(0).normalize();
      this.mesh.position.addScaledVector(SHOW_FWD, this.showOffset);
    }
    const pose = this.showPose;
    if (pose) {
      this.mesh.position.copy(pose.pos);
      this.mesh.quaternion.copy(pose.quat);
    }
    const roll = (pose ? pose.rolled : this.showOffset) / this.params.wheelRadius;
    if (flares) {
      this.mesh.updateMatrix();
      emitFlares(this.mesh, this.lights, flares);
    }
    this.wheels.forEach((w, i) => {
      const v = this.visuals[i];
      v.steer.position.set(w.x * this.drawnScale, this.hardY - w.susp, w.z);
      v.steer.rotation.y = pose && i < 2 ? pose.steer : -w.steer;
      v.spin.rotation.x = w.spin + roll;
    });
  }

  /** Its file wheels and their calipers into this frame's instanced drawing (after render: where they are). */
  addWheels(bodies: BodyInstances): void {
    if (!this.visuals.some((v) => v.file)) return;
    this.mesh.updateMatrixWorld(true);
    this.visuals.forEach((v, i) => {
      if (!v.file) return;
      const glow = discGlow(this.discTemp[i]); // (its disc glowing hot, its caliper lit by it)
      bodies.add(v.file.key, v.file.wheel, v.file.wheel.matrixWorld, NO_LIGHTS, undefined, glow);
      const c = v.file.caliper;
      if (c) bodies.add(c.key, c.template, c.mirrored ? CALIPER_AT.multiplyMatrices(c.place.matrixWorld, MIRROR_X) : c.place.matrixWorld, NO_LIGHTS, undefined, glow);
    });
  }

  /** The high beam on (X held: the game sets it each frame): its lamps plain spots aimed level, brighter (HEADLIGHTS.high: the game sets their brightness). */
  highBeam = false;

  /** The low beam (aimed a little down, its cut-off) or the high beam (level, no cut-off). */
  setHighBeam(on: boolean): void {
    this.highBeam = on;
    const p = this.params;
    for (const hl of this.headlights) {
      const x = hl.position.x;
      hl.decay = on ? HIGH_BEAM_DECAY : HEADLIGHT_DECAY;
      hl.target.position.set(x, -0.05 - (on ? 0 : Math.tan(AIM_DOWN) * 30), -p.length / 2 - 30);
    }
  }

  /** The headlights as seen by tyre smoke (call after render). Tail and brake lamps don't light it. */
  smokeLights(): SmokeLight[] {
    this.mesh.updateMatrixWorld();
    return this.headlights.map(smokeLightFromSpot);
  }

  /** Road-space AABB for AI / reset checks, and its body as it lies in it (TrafficBox.body). */
  footprint(): { s: number; dMin: number; dMax: number; length: number; body: { yaw: number; halfLength: number; halfWidth: number } } {
    const c = Math.abs(Math.cos(this.yaw));
    const sn = Math.abs(Math.sin(this.yaw));
    const { width: w, length: l } = this.params;
    const halfD = (w / 2) * c + (l / 2) * sn;
    const halfS = (l / 2) * c + (w / 2) * sn;
    return { s: this.s, dMin: this.d - halfD, dMax: this.d + halfD, length: halfS * 2, body: { yaw: this.yaw, halfLength: l / 2, halfWidth: w / 2 } };
  }
}
