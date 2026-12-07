import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { airTime, lineClear, jumpTimeScale, jumpRecoverScale, jumpEngineVolume, JUMP_SHOW, JumpShow, flight } from '../src/game/jumpShow';

const flat = () => 0;

describe('how long the car stays up (airTime)', () => {
  it('thrown up off flat ground: down again after 2·vy/g (its rest height kept)', () => {
    const t = airTime({ x: 0, y: 0.5, z: 0 }, { x: 30, y: 5, z: 0 }, flat, 0.5);
    expect(t).toBeCloseTo((2 * 5) / 9.81, 1);
  });

  it('off a crest onto a road falling away: longer than on the flat', () => {
    const down = (x: number) => -0.3 * Math.max(0, x);
    expect(airTime({ x: 0, y: 0.5, z: 0 }, { x: 30, y: 1, z: 0 }, down, 0.5)).toBeGreaterThan(airTime({ x: 0, y: 0.5, z: 0 }, { x: 30, y: 1, z: 0 }, flat, 0.5));
  });

  it('already down (resting on its roof: no lower to fall): none', () => {
    expect(airTime({ x: 0, y: 0.5, z: 0 }, { x: 10, y: 0, z: 0 }, flat, 0.5)).toBeLessThan(0.05);
  });

  it('never more than it looks ahead', () => {
    expect(airTime({ x: 0, y: 500, z: 0 }, { x: 0, y: 0, z: 0 }, flat, 0.5, 3)).toBe(3);
  });

  it('where it is t s on (thrown, falling)', () => {
    const p = flight({ x: 1, y: 2, z: 3 }, { x: 10, y: 4, z: -2 }, 0.5);
    expect(p.x).toBeCloseTo(6);
    expect(p.y).toBeCloseTo(2 + 2 - 0.5 * 9.81 * 0.25);
    expect(p.z).toBeCloseTo(2);
  });
});

describe('a shot seeing the car past the ground (lineClear)', () => {
  it('over flat ground: clear', () => {
    expect(lineClear({ x: 0, y: 0.6, z: 0 }, { x: 10, y: 1.5, z: 0 }, flat)).toBe(true);
  });

  it('a hill between: blocked', () => {
    const hill = (x: number) => (x > 4 && x < 6 ? 3 : 0);
    expect(lineClear({ x: 0, y: 0.6, z: 0 }, { x: 10, y: 1.5, z: 0 }, hill)).toBe(false);
  });

  it('the ground at either end (the camera on it, the car landing) not counted', () => {
    const rim = (x: number) => (x < 0.2 || x > 9.8 ? 5 : 0);
    expect(lineClear({ x: 0, y: 0.6, z: 0 }, { x: 10, y: 1.5, z: 0 }, rim)).toBe(true);
  });
});

describe('the jump\'s show, once on', () => {
  const show = (car: { position: THREE.Vector3; airborne: boolean }) =>
    JumpShow.plan(new THREE.PerspectiveCamera(), car, { x: 0, y: 0.5, z: 0 }, { x: 0, y: 6, z: -30 }, 1.2, flat, [], () => 0)!;

  it('down again at once (a bounce off a wall): still on for its least, not cut in and out', () => {
    const car = { position: new THREE.Vector3(0, 0.5, 0), airborne: true };
    const s = show(car);
    s.step(0.1);
    car.airborne = false;
    s.step(JUMP_SHOW.landed + 0.05);
    expect(s.done).toBe(false);
    s.step(JUMP_SHOW.minShow);
    expect(s.done).toBe(true);
    expect(s.landed).toBe(true);
  });

  it('never past its time, up or down', () => {
    const s = show({ position: new THREE.Vector3(0, 3, 0), airborne: true });
    s.step(JUMP_SHOW.seconds - 0.01);
    expect(s.done).toBe(false);
    s.step(0.02);
    expect(s.done).toBe(true);
  });
});

describe('the jump\'s slow motion', () => {
  it('eased down from full speed to its slowest, held', () => {
    expect(jumpTimeScale(0)).toBe(1);
    expect(jumpTimeScale(JUMP_SHOW.ease)).toBeCloseTo(JUMP_SHOW.scale);
    expect(jumpTimeScale(JUMP_SHOW.seconds)).toBeCloseTo(JUMP_SHOW.scale);
  });

  it('and back up to full speed after it', () => {
    expect(jumpRecoverScale(0, JUMP_SHOW.scale)).toBeCloseTo(JUMP_SHOW.scale);
    expect(jumpRecoverScale(JUMP_SHOW.back, JUMP_SHOW.scale)).toBe(1);
    expect(jumpRecoverScale(JUMP_SHOW.back / 2, 0.8)).toBeGreaterThan(0.8);
  });

  it('the player\'s engine down to JUMP_SHOW.engine (half) as slowed, by how far slowed', () => {
    expect(JUMP_SHOW.engine).toBe(0.5);
    expect(jumpEngineVolume(1)).toBe(1);
    expect(jumpEngineVolume(JUMP_SHOW.scale)).toBeCloseTo(JUMP_SHOW.engine);
    expect(jumpEngineVolume((1 + JUMP_SHOW.scale) / 2)).toBeCloseTo((1 + JUMP_SHOW.engine) / 2);
    expect(jumpEngineVolume(0.1)).toBeCloseTo(JUMP_SHOW.engine);
  });
});
