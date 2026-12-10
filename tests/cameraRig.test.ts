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
  /** How far (rad) the camera trails a car going round at `w` rad/s at `kmh`, once settled (60 fps, 6 s). */
  const trail = (kmh: number, w: number): number => {
    const p = DEFAULT_CAMERA;
    const slow = slowShare(kmh / 3.6, p);
    let car = 0, cam = 0, rate = 0;
    for (let i = 0; i < 360; i++) {
      car = wrapAngle(car + w / 60);
      [cam, rate] = followYaw(cam, rate, car, 1 / 60, slow, p);
    }
    return wrapAngle(car - cam);
  };

  it('as ever at speed', () => {
    const p = DEFAULT_CAMERA;
    expect(slowShare(80 / 3.6, p)).toBe(0);
    expect(slowShare(0, p)).toBe(1);
    expect(followYaw(0, 0, 0.3, 1 / 60, 0, p)[0]).toBeCloseTo(approachAngle(0, 0.3, 1 - Math.exp(-1 / 60 / p.yawTau)));
  });

  it('starting back, one way of turning: round to look back in ~0.8 s, setting off and stopping eased', () => {
    const p = DEFAULT_CAMERA;
    const target = Math.PI - 0.01;
    let cam = 0, rate = 0;
    const gaps: number[] = [], rates: number[] = [];
    for (let i = 0; i < 90; i++) {
      [cam, rate] = followYaw(cam, rate, target, 1 / 60, 1, p);
      gaps.push(Math.abs(wrapAngle(target - cam)));
      rates.push(rate);
    }
    expect(Math.abs(rates[5])).toBeLessThan(2.5); // setting off: ~115 deg/s at 0.1 s (was ~440 at once)
    for (let i = 1; i < 90; i++) {
      expect(Math.abs(rates[i] - rates[i - 1])).toBeLessThanOrEqual(p.yawAccel / 60 + 1e-9); // no jolt
      expect(gaps[i]).toBeLessThan(gaps[i - 1]); // never back
    }
    expect(gaps[41]).toBeLessThan(0.7); // ~0.7 s: within ~40 deg
  });

  it('crawling, trailed as far as a quicker turn (by the way gone, not the time)', () => {
    const p = DEFAULT_CAMERA;
    const trailAt = (kmh: number, radius: number) => {
      const v = kmh / 3.6, w = v / radius;
      let car = 0, cam = 0, rate = 0;
      for (let i = 0; i < 900; i++) {
        car = wrapAngle(car + w / 60);
        [cam, rate] = followYaw(cam, rate, car, 1 / 60, 1, p, v);
      }
      return wrapAngle(car - cam);
    };
    expect(trailAt(5, 4.2)).toBeGreaterThan(0.3); // full lock: ~21 deg (by the time alone ~10)
    expect(trailAt(10, 10)).toBeGreaterThan(0.3); // a 10 m turn: ~20 deg (~11)
  });

  it('slow, trails a tight turn far enough to see the car\'s side, never far round it', () => {
    expect(trail(20, 0.56)).toBeGreaterThan(0.3); // a 10 m turn at 20 km/h: ~20 deg (was ~6)
    expect(trail(20, 1.5)).toBeLessThan(0.9); // turning on the spot nearly: within ~50 deg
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
