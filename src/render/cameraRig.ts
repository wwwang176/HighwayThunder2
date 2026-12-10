import * as THREE from 'three';
import { ShakeManager, type Shake } from './shake';

export interface CameraParams {
  distance: number;
  height: number;
  lookAhead: number;
  fovMin: number;
  fovMax: number;
  yawTau: number; // seconds for the camera heading to catch up with the car
  /**
   * Slow (full up to `slowFull` km/h, reversing too; none from `slowUntil` on), one aim: the way the car goes, less
   * how far the camera is to trail it - as far as the car turns in `yawTauSlow` s, or, slower than
   * yawDistSlow / yawTauSlow (~30 km/h), in the time it takes to go `yawDistSlow` m (held at 3 m/s's), so a crawling
   * turn is trailed as far as a quicker one; easing to `yawLagMost` rad at most. Going straight: none. Turning with
   * the aim, and toward it as the gap over `yawSettle` s, gathering and easing off by at most `yawAccel` rad/s each
   * second (eased off in time to stop at it). The car's side seen in a tight turn; round to look back in ~0.8 s, in
   * line behind it in ~1.4 (trailing and catching up both by the slow delay, ~4 s).
   */
  yawTauSlow: number;
  yawDistSlow: number;
  yawLagMost: number;
  yawSettle: number;
  yawAccel: number;
  slowFull: number;
  slowUntil: number;
  /**
   * The road's shake up and down (m): none up to `bobFrom` of the car's top speed, rising evenly to all of it at
   * `bobFull`; how quick (noise steps a second) at 0 km/h, its rise per km/h, its most.
   */
  bob: number;
  bobFrom: number;
  bobFull: number;
  bobHz: number;
  bobHzPerKmh: number;
  bobHzMax: number;
  /** The hood camera's bob at its most (m; as the chase camera's otherwise). */
  hoodBob: number;
}

export const DEFAULT_CAMERA: CameraParams = {
  distance: 5.6, // close behind (was 6.8)
  height: 1.3, // low chase camera, close to the road

  lookAhead: 14,
  fovMin: 62,
  fovMax: 84,
  yawTau: 0.18,
  // (a 10 m turn at 20 km/h: the camera ~20 deg behind the nose, was ~6; from 10 km/h by the way gone, else ~11.
  // Round to look back: ~0.8 s, setting off and stopping eased - ~0.5 at once as at speed too quick, ~1.5 too slow.)
  yawTauSlow: 0.55,
  yawDistSlow: 4.6,
  yawLagMost: THREE.MathUtils.degToRad(35),
  yawSettle: 0.3,
  yawAccel: 20,
  slowFull: 25,
  slowUntil: 60,
  // The road's small unevenness: half the grass's shake (2.16 cm, Game.grassRumble), as quick.
  bob: 0.0108,
  bobFrom: 1 / 5,
  bobFull: 2 / 3,
  bobHz: 4,
  bobHzPerKmh: 0.12,
  bobHzMax: 25,
  hoodBob: 0.0025, // (0.25 cm, the user's call)
};

export function wrapAngle(a: number): number {
  a = (a + Math.PI) % (2 * Math.PI);
  if (a < 0) a += 2 * Math.PI;
  const r = a - Math.PI;
  return r <= -Math.PI ? r + 2 * Math.PI : r;
}

/** Move `current` toward `target` by fraction k, the short way round the circle. */
export function approachAngle(current: number, target: number, k: number): number {
  return current + wrapAngle(target - current) * k;
}

/** Look backwards while reversing (with hysteresis so it doesn't flicker at 0). */
export function reverseView(current: boolean, vForward: number): boolean {
  if (!current && vForward < -1) return true;
  if (current && vForward > 1) return false;
  return current;
}

const MOTION_SPEED = 3; // m/s above which the camera follows the direction of travel

/**
 * Camera heading: the direction the car is actually moving (so it trails a
 * sliding or reversing car naturally). At walking pace, where the velocity
 * direction is meaningless, it falls back to the car's heading (flipped when
 * reversing). Blends smoothly between the two.
 */
export function cameraTargetYaw(carYaw: number, velX: number, velZ: number, reversing: boolean): number {
  const headingYaw = carYaw + (reversing ? Math.PI : 0);
  const speed = Math.hypot(velX, velZ);
  if (speed < 0.5) return headingYaw;
  const motionYaw = Math.atan2(velX, -velZ);
  const k = Math.min(1, Math.max(0, (speed - 0.5) / (MOTION_SPEED - 0.5)));
  return approachAngle(headingYaw, motionYaw, k);
}

/**
 * How much of the slow camera (0..1): all of it up to `slowFull` km/h, reversing too, none from `slowUntil` km/h.
 */
export function slowShare(speed: number, p: CameraParams): number {
  return THREE.MathUtils.clamp((p.slowUntil - speed * 3.6) / Math.max(1, p.slowUntil - p.slowFull), 0, 1);
}

/** The car's turn (for how far the slow camera trails it) smoothed over this long (s). */
const TURN_SMOOTH = 0.15;

/** How far (rad, + behind a turn to + yaw) the slow camera is to trail a car turning `turn` rad/s at `speed` m/s. */
export function slowTrail(turn: number, speed: number, p: CameraParams): number {
  const delay = Math.max(p.yawTauSlow, p.yawDistSlow / Math.max(3, speed));
  return p.yawLagMost * Math.tanh((turn * delay) / p.yawLagMost);
}

/**
 * The camera's heading `dt` s on toward `target` (the way the car goes, turning `turn` rad/s), how quick it turns now
 * (rad/s; `rate` the last), and how far it trails the car's turn now (rad; `trail` the last): as ever (yawTau) at
 * speed, the slow camera's (CameraParams.yawTauSlow) by `slow` share. `dt` 0: held.
 *
 * The trail grows no quicker than the car turns - its aim held, never turned back against the turn (grown as the
 * car's turn did, setting into a turn the camera swung ~4 deg the wrong way first) - and eases off at once.
 */
export function followYaw(
  cam: number,
  rate: number,
  trail: number,
  target: number,
  turn: number,
  dt: number,
  slow: number,
  p: CameraParams,
  speed = Infinity,
): [number, number, number] {
  if (dt <= 0) return [cam, rate, trail];
  const lag = wrapAngle(target - cam);
  const fast = (lag * (1 - Math.exp(-dt / p.yawTau))) / dt;
  const want = slowTrail(turn, speed, p);
  const grows = Math.abs(want) > Math.abs(trail) || Math.sign(want) !== Math.sign(trail);
  const same = Math.sign(want) === Math.sign(trail);
  // (and, near it, easing into it: else the camera, held, set off at once at the car's turn)
  const most = Math.min(Math.abs(turn), Math.abs(same ? want - trail : want) / p.yawSettle) * dt;
  // (grown from where it was; or, the turn the other way, given up at once and grown from none)
  const growth = !grows ? 0 : THREE.MathUtils.clamp(same ? want - trail : want, -most, most);
  const next = !grows ? want : (same ? trail : 0) + growth;
  const aimTurn = turn - growth / dt; // (the aim's own turn: none while the trail grows its quickest)
  let now = fast;
  if (slow > 0) {
    const gap = wrapAngle(lag - next);
    const toward = Math.min(Math.abs(gap) / p.yawSettle, Math.sqrt(2 * p.yawAccel * Math.abs(gap))); // (eased off)
    const aim = aimTurn + Math.sign(gap) * toward;
    const step = p.yawAccel * dt;
    now = fast + (rate + THREE.MathUtils.clamp(aim - rate, -step, step) - fast) * slow;
  }
  return [wrapAngle(cam + now * dt), now, next];
}

/** Camera yaw for the look-back view: straight behind the car's nose. */
export function lookBackYaw(carYaw: number): number {
  return wrapAngle(carYaw + Math.PI);
}

/** Where the held look keys turn the view: ahead (none), back (C), or to the car's left / right (Q / E). */
export type Look = 'ahead' | 'back' | 'left' | 'right';

/** Camera yaw for a look to the side: square to the car's nose, to its left (- yaw) or right. */
export function lookSideYaw(carYaw: number, side: 'left' | 'right'): number {
  return wrapAngle(carYaw + (side === 'right' ? 1 : -1) * (Math.PI / 2));
}

/**
 * Chase camera that trails the car along its direction of travel (never
 * locked to the road / finish line). Holding the look-back key swings it to the
 * front of the car, looking straight back; the look-left / look-right keys, across it, looking out to that side.
 */
export class CameraRig {
  params = { ...DEFAULT_CAMERA };
  private camYaw = 0;
  /** How quick the camera's heading turns now (rad/s). */
  private yawRate = 0;
  /** How quick the way the car goes turns (rad/s, smoothed), and that way last frame. */
  private carTurn = 0;
  private lastTarget = 0;
  /** How far the slow camera trails the car's turn now (rad). */
  private trail = 0;
  private reversing = false;
  private readonly shakes = new ShakeManager();
  private initialized = false;
  /** The camera's shake this frame in the view's terms (m across and up, its tilt in rad): the HUD shakes with it. */
  shaken = { right: 0, up: 0, roll: 0 };

  constructor(readonly camera: THREE.PerspectiveCamera) {}

  /** Shake the camera (dropped if smaller than what is left of the shake going). */
  shake(s: Shake): void {
    this.shakes.add(s);
  }

  /** A steady shake (rough ground), set every frame; 0: none. */
  rumble(swing: number, frequency: number): void {
    this.shakes.rumble(swing, frequency);
  }

  snap(): void {
    this.initialized = false;
    // (put back - a new race, a reset - not reversing: kept, a race restarted reversing looked back off the nose
    // through its countdown)
    this.reversing = false;
    this.shakes.stop();
    this.shaken = { right: 0, up: 0, roll: 0 };
  }

  update(
    dt: number,
    carPos: THREE.Vector3,
    carYaw: number,
    vel: { x: number; z: number },
    vForward: number,
    maxSpeed: number,
    look: Look = 'ahead',
  ): void {
    const p = this.params;
    const back = reverseView(this.reversing, vForward);
    const targetYaw = cameraTargetYaw(carYaw, vel.x, vel.z, back);
    if (!this.initialized) {
      this.camYaw = targetYaw;
      this.yawRate = 0;
      this.carTurn = 0;
      this.trail = 0;
      this.initialized = true;
    } else if (dt > 0 && back === this.reversing) {
      // (not across the half turn round as the car starts back or forward again)
      const raw = wrapAngle(targetYaw - this.lastTarget) / dt;
      this.carTurn += (raw - this.carTurn) * (1 - Math.exp(-dt / TURN_SMOOTH));
    }
    this.reversing = back;
    this.lastTarget = targetYaw;
    const speed = Math.hypot(vel.x, vel.z);
    [this.camYaw, this.yawRate, this.trail] = followYaw(
      this.camYaw,
      this.yawRate,
      this.trail,
      targetYaw,
      this.carTurn,
      dt,
      slowShare(speed, p),
      p,
      speed,
    );
    // Looking back or to a side is an instant cut (like glancing in the mirror, or over a shoulder) and back again:
    // the camera across the car from where it looks, the car in the near side of the view.
    const viewYaw = look === 'back' ? lookBackYaw(carYaw) : look === 'ahead' ? this.camYaw : lookSideYaw(carYaw, look);

    const fx = Math.sin(viewYaw);
    const fz = -Math.cos(viewYaw);
    const cam = this.camera;
    cam.position.set(carPos.x - fx * p.distance, carPos.y + p.height, carPos.z - fz * p.distance);

    // The road's shake up and down, by the share of the car's top speed (it moves by `dt`: held while paused).
    this.bob(p.bob, vForward, maxSpeed);
    this.shakes.update(dt);
    const o = this.shakes.offset();
    cam.position.x += o.x;
    cam.position.y += o.y;
    cam.position.z += o.z;

    cam.lookAt(carPos.x + fx * p.lookAhead, carPos.y + 0.9, carPos.z + fz * p.lookAhead);
    const roll = this.shakes.roll();
    cam.rotateZ(roll); // the shake's tilt: a sideways move alone is hardly seen
    // The shake in the view's terms, for the HUD (across: along the view's right, (-fz, 0, fx)).
    this.shaken = { right: o.x * -fz + o.z * fx, up: o.y, roll };

    this.widen(vForward, maxSpeed);
  }

  /**
   * The hood camera: fixed on the car (`car`, drawn where it is), at `eye` in its own terms, looking ahead along it
   * (HOOD_PITCH down), turning, pitching and rolling with it; its view widening with speed as the chase camera's.
   */
  updateHood(dt: number, car: THREE.Object3D, eye: THREE.Vector3, vForward: number, maxSpeed: number): void {
    const cam = this.camera;
    car.updateMatrixWorld();
    cam.position.copy(eye).applyMatrix4(car.matrixWorld);
    cam.quaternion.copy(car.quaternion).multiply(HOOD_TILT);
    this.initialized = false; // (back to the chase camera: it starts behind the car, not swinging round)
    // The road's shake up and down here too, smaller (hoodBob; not the hits' or the grass's shakes, as before).
    this.bob(this.params.hoodBob, vForward, maxSpeed);
    this.shakes.update(dt);
    const up = this.shakes.bobNow();
    cam.position.y += up;
    this.shaken = { right: 0, up, roll: 0 };
    this.widen(vForward, maxSpeed);
  }

  /** The bob at `swing` (m) at its most, by the share of the car's top speed: none up to bobFrom, all of it at bobFull. */
  private bob(swing: number, vForward: number, maxSpeed: number): void {
    const p = this.params;
    const kmh = Math.abs(vForward) * 3.6;
    const k = THREE.MathUtils.clamp((Math.abs(vForward) / maxSpeed - p.bobFrom) / (p.bobFull - p.bobFrom), 0, 1);
    this.shakes.bob(swing * k, Math.min(p.bobHzMax, p.bobHz + kmh * p.bobHzPerKmh));
  }

  /** The view wider with speed: fovMin standing, fovMax at top speed. */
  private widen(vForward: number, maxSpeed: number): void {
    const p = this.params, cam = this.camera;
    const speed = Math.abs(vForward);
    const fov = p.fovMin + (p.fovMax - p.fovMin) * Math.min(1, speed / maxSpeed) ** 1.5;
    if (Math.abs(cam.fov - fov) > 0.01) {
      cam.fov = fov;
      cam.updateProjectionMatrix();
    }
  }
}

/** The hood camera looks this far down from the car's own level (rad). */
const HOOD_PITCH = THREE.MathUtils.degToRad(3);
const HOOD_TILT = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -HOOD_PITCH);
