import * as THREE from 'three';
import type { P3 } from '../render/cameraArm';

/**
 * The jump's show (as the street racing games' jump camera): the player's car off the ground (a crest, a crash's
 * tumble - every wheel up) for long enough (minAir s of race time, foreseen as it leaves: airTime), the race slowed
 * down (to `scale` over `ease` s, real time) and the camera cut to a low shot of it - beside the road where it comes
 * down, going round it, or ahead of it from the ground - picked at random from those the ground hides it from at no
 * point of its flight (lineClear); none: no show. Cut back to the chase camera after `seconds` s (real time; the
 * user's call: not the whole flight), `landed` s after it is down, or the moment the ground comes between; the race
 * eased back up to full speed over `back` s. Not again for `cooldown` s (race time).
 */
export const JUMP_SHOW = {
  minAir: 0.5,
  /**
   * Up this long first (s, race time), every wheel off the ground and its body touching nothing: a bounce off a wall
   * (thrown up, but held against it - down again at once) not taken for a flight.
   */
  confirm: 0.12,
  seconds: 2,
  landed: 0.35,
  /** Once on, never shorter than this (s, real time): down again sooner, not cut in and out at once. */
  minShow: 1,
  scale: 0.4,
  ease: 0.15,
  /** Back up to full speed over this (s, real time; the bust's curve - 0.3 at first, then the bust's 1: the user's call 0.5). */
  back: 0.5,
  cooldown: 2,
  /** The camera this far over the ground (m: low, the user's call) under it. */
  height: 0.5,
  /** The side shot this far (share) along the flight the show sees: the car flies at it, then past it. */
  sideAlong: 0.7,
  /** Every engine (the player's, the others') this loud at its slowest (the user's call: half - on top of the race's sound turned down). */
  engine: 0.5,
};
const G = 9.81;
/** The shots: beside the road (fixed there, turning after the car), round it, ahead of it (looking back up at it: the user's call, not behind). */
export type JumpShot = 'side' | 'orbit' | 'front';
const SHOT = {
  side: { fov: 40, far: 45 },
  orbit: { fov: 50, radius: 6, rate: 0.55 },
  front: { fov: 62, ahead: 8, aside: 1.5 },
};
/** The car's middle, this far over its centre, is what the shot must see. */
const LOOK_UP = 0.3;

type Ground = (x: number, z: number) => number;

/** Where a car thrown from `p` at `v` is `t` s on (falling under gravity). */
export function flight(p: P3, v: P3, t: number): P3 {
  return { x: p.x + v.x * t, y: p.y + v.y * t - 0.5 * G * t * t, z: p.z + v.z * t };
}

/**
 * How long a car at `p` thrown at `v` stays up (s, race time): till its centre comes down to `rest` m over the
 * ground under it (where it sits on its wheels); looked at `step` s apart, no further than `maxT`.
 */
export function airTime(p: P3, v: P3, ground: Ground, rest: number, maxT = 3, step = 1 / 120): number {
  for (let t = step; t < maxT; t += step) {
    const q = flight(p, v, t);
    if (q.y - rest <= ground(q.x, q.z)) return t;
  }
  return maxT;
}

/** Does the ground leave the line from `a` to `b` clear (its ends - the camera's ground, the car's - not counted)? */
export function lineClear(a: P3, b: P3, ground: Ground, samples = 16, clear = 0.05): boolean {
  for (let i = 1; i < samples; i++) {
    const f = i / samples;
    const x = a.x + (b.x - a.x) * f, y = a.y + (b.y - a.y) * f, z = a.z + (b.z - a.z) * f;
    if (y < ground(x, z) + clear) return false;
  }
  return true;
}

/** How fast the race runs `t` s (real) into the show. */
export function jumpTimeScale(t: number): number {
  return THREE.MathUtils.lerp(1, JUMP_SHOW.scale, THREE.MathUtils.smoothstep(t, 0, JUMP_SHOW.ease));
}

/** How fast the race runs `t` s (real) after the show, from `from` (where it was cut) back up to full speed. */
export function jumpRecoverScale(t: number, from: number): number {
  return THREE.MathUtils.lerp(from, 1, THREE.MathUtils.smoothstep(t, 0, JUMP_SHOW.back));
}

/** How loud every engine is with the race running at `timeScale` in a jump's show: down to JUMP_SHOW.engine as slowed. */
export function jumpEngineVolume(timeScale: number): number {
  const k = THREE.MathUtils.clamp((1 - timeScale) / (1 - JUMP_SHOW.scale), 0, 1);
  return THREE.MathUtils.lerp(1, JUMP_SHOW.engine, k);
}

/** The car as the show sees it: where it is, and whether it is up (no wheel down, its body touching nothing). */
export interface JumpCar {
  readonly position: THREE.Vector3;
  readonly airborne: boolean;
}

/** One shot of the jump: where the camera is `t` s (real) in, the car at `car`. */
interface Shot {
  kind: JumpShot;
  at(t: number, car: P3, out: P3): P3;
}

/**
 * A jump's show: made (plan) as the car leaves the ground, if a shot sees it all the way; stepped on real time while
 * the race is on (a pause holds it).
 */
export class JumpShow {
  private elapsed = 0;
  private downFor = 0;
  private blocked = false;
  private readonly cam = { x: 0, y: 0, z: 0 };
  private readonly look = new THREE.Vector3();

  private constructor(
    private readonly camera: THREE.PerspectiveCamera,
    private readonly car: JumpCar,
    private readonly ground: Ground,
    private readonly shot: Shot,
  ) {}

  get kind(): JumpShot {
    return this.shot.kind;
  }

  /**
   * The show for a car at `p` thrown at `v`, `air` s from coming down (airTime): a shot the ground hides it from at
   * no point of what is shown, at random (`roadside`: points beside the road a little past where it comes down, for the
   * side shot); none: null.
   */
  static plan(camera: THREE.PerspectiveCamera, car: JumpCar, p: P3, v: P3, air: number, ground: Ground, roadside: P3[], rand = Math.random): JumpShow | null {
    const flat = Math.hypot(v.x, v.z);
    const fx = flat > 0.5 ? v.x / flat : 0, fz = flat > 0.5 ? v.z / flat : 1; // (its way along the ground)
    const low = (x: number, z: number, out: P3): P3 => ((out.x = x), (out.z = z), (out.y = ground(x, z) + JUMP_SHOW.height), out);
    const shots: Shot[] = [];
    for (const r of roadside) {
      const x = r.x, z = r.z;
      shots.push({ kind: 'side', at: (_t, _c, out) => low(x, z, out) });
    }
    const turn = rand() < 0.5 ? 1 : -1;
    const a0 = Math.atan2(-fx, -fz) + 0.9 * turn; // (behind it, to a side)
    shots.push({ kind: 'orbit', at: (t, c, out) => low(c.x + Math.sin(a0 + turn * SHOT.orbit.rate * t) * SHOT.orbit.radius, c.z + Math.cos(a0 + turn * SHOT.orbit.rate * t) * SHOT.orbit.radius, out) });
    const side = rand() < 0.5 ? 1 : -1;
    shots.push({ kind: 'front', at: (_t, c, out) => low(c.x + fx * SHOT.front.ahead - fz * SHOT.front.aside * side, c.z + fz * SHOT.front.ahead + fx * SHOT.front.aside * side, out) });
    // Each looked at over what it would show (race time, its slow motion), every 0.1 s.
    const shown = Math.min(air, JUMP_SHOW.seconds * JUMP_SHOW.scale);
    const ok = shots.filter((s) => {
      const out = { x: 0, y: 0, z: 0 };
      for (let tau = 0; tau <= shown + 1e-9; tau += 0.1) {
        const c = flight(p, v, tau);
        const cam = s.at(tau / JUMP_SHOW.scale, c, out);
        if (s.kind === 'side' && Math.hypot(cam.x - c.x, cam.z - c.z) > SHOT.side.far) return false;
        if (!lineClear(cam, { x: c.x, y: c.y + LOOK_UP, z: c.z }, ground)) return false;
      }
      return true;
    });
    if (!ok.length) return null;
    return new JumpShow(camera, car, ground, ok[Math.min(ok.length - 1, Math.floor(rand() * ok.length))]);
  }

  /** How fast the race runs now. */
  get timeScale(): number {
    return jumpTimeScale(this.elapsed);
  }

  /** Over: its time up, the car down a moment (and its least shown), or the ground come between. */
  get done(): boolean {
    return this.elapsed >= JUMP_SHOW.seconds || (this.downFor >= JUMP_SHOW.landed && this.elapsed >= JUMP_SHOW.minShow) || this.blocked;
  }

  /** Did the car come down in it (a landing: the chase camera shaken)? */
  get landed(): boolean {
    return this.downFor > 0;
  }

  /** `dt` s (real) on. */
  step(dt: number): void {
    this.elapsed += dt;
    if (!this.car.airborne || this.downFor > 0) this.downFor += dt;
  }

  /** The camera on its shot, looking at the car (the ground come between: over, the chase camera's next frame). */
  placeCamera(): void {
    const c = this.car.position;
    const cam = this.shot.at(this.elapsed, c, this.cam);
    this.look.set(c.x, c.y + LOOK_UP, c.z);
    if (!lineClear(cam, this.look, this.ground)) this.blocked = true;
    this.camera.position.set(cam.x, cam.y, cam.z);
    this.camera.lookAt(this.look);
    const fov = SHOT[this.shot.kind].fov;
    if (Math.abs(this.camera.fov - fov) > 0.01) {
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
    }
  }
}
