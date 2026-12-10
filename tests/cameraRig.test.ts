import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { wrapAngle, approachAngle, reverseView, cameraTargetYaw, lookBackYaw, lookSideYaw, CameraRig, DEFAULT_CAMERA, slowShare, followYaw } from '../src/render/cameraRig';

describe('camera helpers', () => {
  it('wrapAngle keeps angles in (-π, π]', () => {
    expect(wrapAngle(3 * Math.PI)).toBeCloseTo(Math.PI);
    expect(wrapAngle(-3 * Math.PI / 2)).toBeCloseTo(Math.PI / 2);
  });
  it('approachAngle takes the short way round', () => {
    const a = approachAngle(3.0, -3.0, 0.5); // -3.0 is just past π from 3.0
    expect(a).toBeGreaterThan(3.0);
  });
  it('approachAngle converges to the target', () => {
    let a = 0;
    for (let i = 0; i < 200; i++) a = approachAngle(a, 1, 0.1);
    expect(a).toBeCloseTo(1, 3);
  });
  it('reverse view switches with hysteresis', () => {
    expect(reverseView(false, -0.5)).toBe(false);
    expect(reverseView(false, -1.5)).toBe(true);
    expect(reverseView(true, 0.2)).toBe(true);
    expect(reverseView(true, 1.5)).toBe(false);
  });
  it('follows the direction of travel, not the nose or the road', () => {
    // Car pointing straight down the road but sliding to the right at speed.
    const yaw = cameraTargetYaw(0, 10, -20, false);
    expect(yaw).toBeCloseTo(Math.atan2(10, 20));
    // Reversing at speed: camera looks the way the car moves (backwards).
    expect(Math.abs(wrapAngle(cameraTargetYaw(0, 0, 5, true) - Math.PI))).toBeLessThan(1e-9);
  });
  it('look-back view faces straight behind the car, whatever it is doing', () => {
    expect(lookBackYaw(0)).toBeCloseTo(Math.PI);
    expect(Math.abs(wrapAngle(lookBackYaw(0.4) - (0.4 + Math.PI)))).toBeLessThan(1e-9);
  });
  it('side views face square to the car: right is + yaw (toward +x when heading -z), left -', () => {
    expect(lookSideYaw(0, 'right')).toBeCloseTo(Math.PI / 2);
    expect(lookSideYaw(0, 'left')).toBeCloseTo(-Math.PI / 2);
    expect(Math.abs(wrapAngle(lookSideYaw(3, 'right') - (3 + Math.PI / 2)))).toBeLessThan(1e-9);
  });
  it('uses the car heading when (almost) stopped', () => {
    expect(cameraTargetYaw(0.3, 0, 0, false)).toBeCloseTo(0.3);
    expect(cameraTargetYaw(0.3, 0, 0, true)).toBeCloseTo(0.3 + Math.PI);
  });
});

describe('the slow camera', () => {
  const p = DEFAULT_CAMERA;
  /**
   * A car going round at `w(t)` rad/s at `kmh` (60 fps, `secs` s), the camera after it: how far behind (rad)
   * each frame, its turn (rad/s) each frame.
   */
  const drive = (kmh: number, w: (t: number) => number, secs: number, car0 = 0) => {
    const v = kmh / 3.6;
    let car = car0, cam = 0, rate = 0, trail = 0;
    const behind: number[] = [], rates: number[] = [];
    for (let i = 0; i < secs * 60; i++) {
      const turn = w(i / 60);
      car = wrapAngle(car + turn / 60);
      [cam, rate, trail] = followYaw(cam, rate, trail, car, turn, 1 / 60, slowShare(v, p), p, v);
      behind.push(wrapAngle(car - cam));
      rates.push(rate);
    }
    return { behind, rates };
  };
  const settled = (kmh: number, radius: number) => drive(kmh, () => kmh / 3.6 / radius, 15).behind.at(-1)!;

  it('as ever at speed', () => {
    expect(slowShare(80 / 3.6, p)).toBe(0);
    expect(slowShare(0, p)).toBe(1);
    const k = 1 - Math.exp(-1 / 60 / p.yawTau);
    expect(followYaw(0, 0, 0, 0.3, 0, 1 / 60, 0, p)[0]).toBeCloseTo(approachAngle(0, 0.3, k));
  });

  it('starting back: round in ~0.8 s, setting off and stopping eased, in line behind in ~1.4 s (was ~4)', () => {
    const { behind, rates } = drive(5, () => 0, 2, Math.PI - 0.01);
    expect(Math.abs(rates[5])).toBeLessThan(2.5); // setting off: ~115 deg/s at 0.1 s (was ~440 at once)
    for (let i = 1; i < behind.length; i++) {
      expect(Math.abs(rates[i] - rates[i - 1])).toBeLessThanOrEqual(p.yawAccel / 60 + 1e-9); // no jolt
      expect(Math.abs(behind[i])).toBeLessThanOrEqual(Math.abs(behind[i - 1]) + 1e-12); // never back
    }
    expect(Math.abs(behind[47])).toBeLessThan(0.7); // ~0.8 s: within ~40 deg
    expect(Math.abs(behind[89])).toBeLessThan(0.06); // ~1.5 s: within ~3 deg
  });

  it('trails a turn far enough to see the car\'s side, crawling as far (by the way gone), never far round', () => {
    expect(settled(20, 10)).toBeGreaterThan(0.3); // a 10 m turn at 20 km/h: ~20 deg (was ~6)
    expect(settled(10, 10)).toBeGreaterThan(0.3); // at 10 km/h as far (by the time alone ~11)
    expect(settled(5, 4.2)).toBeGreaterThan(0.3); // full lock at 5 km/h (~10)
    expect(settled(20, 4.2)).toBeLessThanOrEqual(p.yawLagMost); // full lock at 20 km/h: within 35 deg
  });

  it('setting into a turn, never swings the wrong way first (it did ~4 deg)', () => {
    const rig = new CameraRig(new THREE.PerspectiveCamera());
    const v = 15 / 3.6;
    let yaw = 0, least = 0;
    for (let i = 0; i < 150; i++) {
      yaw += ((v / 10) * Math.min(1, Math.max(0, (i / 60 - 0.5) / 0.3))) / 60; // steered into a 10 m turn over 0.3 s
      rig.update(1 / 60, new THREE.Vector3(), yaw, { x: Math.sin(yaw) * v, z: -Math.cos(yaw) * v }, v, 80);
      const f = rig.camera.getWorldDirection(new THREE.Vector3());
      least = Math.min(least, Math.atan2(f.x, -f.z));
    }
    expect(least).toBeGreaterThan(-1e-3);
  });

  it('straightening out, in line behind in ~1.5 s', () => {
    const { behind } = drive(15, (t) => (t < 4 ? 15 / 3.6 / 10 : 0), 5.5);
    expect(behind[239]).toBeGreaterThan(0.3);
    expect(Math.abs(behind.at(-1)!)).toBeLessThan(0.06);
  });
});

describe('the hood camera\'s bob', () => {
  /** The hood camera's height over its eye's each frame (60 fps, 2 s) at `kmh` of a 300 km/h car. */
  const heights = (kmh: number): number[] => {
    const rig = new CameraRig(new THREE.PerspectiveCamera());
    const car = new THREE.Object3D();
    car.position.set(0, 10, 0);
    const eye = new THREE.Vector3(0, 1, 0);
    const out: number[] = [];
    for (let i = 0; i < 120; i++) {
      rig.updateHood(1 / 60, car, eye, kmh / 3.6, 300 / 3.6);
      out.push(rig.camera.position.y - 11);
    }
    return out;
  };

  it('up and down at speed, within hoodBob (0.25 cm, the user\'s call)', () => {
    expect(DEFAULT_CAMERA.hoodBob).toBe(0.0025);
    const h = heights(250);
    expect(Math.max(...h.map(Math.abs))).toBeLessThanOrEqual(DEFAULT_CAMERA.hoodBob + 1e-9);
    expect(Math.max(...h) - Math.min(...h)).toBeGreaterThan(DEFAULT_CAMERA.hoodBob / 2);
  });

  it('none slow (from the chase camera\'s bobFrom of its top speed on)', () => {
    expect(Math.max(...heights(40).map(Math.abs))).toBe(0);
  });
});
