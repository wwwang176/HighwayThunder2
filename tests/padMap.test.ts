import { describe, it, expect } from 'vitest';
import {
  pedal, steerOf, padDrive, mergeDrive, Calibrator, loadControls, saveControls, wheelGain, STANDARD_MAP, PEDAL_DEAD,
  type PadState, type PadMap,
} from '../src/input/padMap';

const pad = (axes: number[], buttons: number[] = []): PadState => ({ axes, buttons });
const memory = (init: Record<string, string> = {}) => {
  const m = new Map(Object.entries(init));
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
};

describe('a pedal read off the pad', () => {
  it('0 at rest, 1 pressed fully, whichever way round the axis runs', () => {
    const down = { axis: 1, rest: 1, full: -1 }; // (rests at +1, pressed to -1)
    expect(pedal(pad([0, 1]), down)).toBe(0);
    expect(pedal(pad([0, -1]), down)).toBe(1);
    expect(pedal(pad([0, 0]), down)).toBeCloseTo(0.5 / (1 - PEDAL_DEAD) - PEDAL_DEAD / (1 - PEDAL_DEAD), 6);
  });

  it('a touch on it (its noise) is exactly 0 - on the grid any throttle is a burnout', () => {
    expect(pedal(pad([-0.95]), { axis: 0, rest: -1, full: 1 })).toBe(0); // 2.5 % in
  });

  it('never past 0..1, the far side of a shared axis 0', () => {
    expect(pedal(pad([-0.5]), { axis: 0, rest: 0, full: 1 })).toBe(0);
    expect(pedal(pad([1.2]), { axis: 0, rest: 0, full: 1 })).toBe(1);
  });

  it('a trigger (a button with a value) as a pedal', () => {
    expect(pedal(pad([], [0, 0, 0.6]), { button: 2 })).toBeCloseTo((0.6 - PEDAL_DEAD) / (1 - PEDAL_DEAD), 6);
  });
});

describe('the steering read off the pad', () => {
  const m = { axis: 0, rest: 0.1, full: 0.9 }; // (centred at 0.1, full right at 0.9)
  it('-1 full left .. 1 full right about its centre', () => {
    expect(steerOf(pad([0.1]), m, 1, 0)).toBe(0);
    expect(steerOf(pad([0.9]), m, 1, 0)).toBeCloseTo(1);
    expect(steerOf(pad([-0.7]), m, 1, 0)).toBeCloseTo(-1);
    expect(steerOf(pad([0.5]), m, 1, 0)).toBeCloseTo(0.5);
  });

  it('times the gain (a wheel turned less than its whole way for full lock), never past ±1', () => {
    expect(steerOf(pad([0.3]), m, 2, 0)).toBeCloseTo(0.5);
    expect(steerOf(pad([0.9]), m, 2, 0)).toBe(1);
  });

  it('nothing inside the dead zone, rising from its edge', () => {
    expect(steerOf(pad([0.15]), m, 1, 0.1)).toBe(0);
    expect(steerOf(pad([0.9]), m, 1, 0.1)).toBeCloseTo(1);
    expect(steerOf(pad([0.5]), m, 1, 0.1)).toBeCloseTo((0.5 - 0.1) / 0.9);
  });

  it('how much of a wheel full lock takes: half its turn each way over the lock (none below 1)', () => {
    expect(wheelGain(900, 180)).toBeCloseTo(2.5);
    expect(wheelGain(270, 540)).toBe(1);
  });
});

describe('the pad driving', () => {
  const map: PadMap = { steer: { axis: 0, rest: 0, full: 1 }, throttle: { axis: 1, rest: -1, full: 1 }, brake: { axis: 2, rest: -1, full: 1 }, buttons: {} };

  it('its pedals and wheel', () => {
    const d = padDrive(pad([0.5, 1, -1]), map, { gain: 1, dead: 0, moved: () => true });
    expect(d).toEqual({ throttle: 1, brake: 0, steer: 0.5 });
  });

  it('a pedal not yet seen to move is 0 (an axis reads 0 till first moved: a pedal resting at -1 looks half down)', () => {
    const d = padDrive(pad([0, 0, 0]), map, { gain: 1, dead: 0, moved: (a) => a === 0 });
    expect(d.throttle).toBe(0);
    expect(d.brake).toBe(0);
  });

  it('a standard pad: the left stick, the right trigger the throttle, the left the brake', () => {
    const d = padDrive(pad([-1, 0, 0, 0], [0, 0, 0, 0, 0, 0, 0.5, 1]), STANDARD_MAP, { gain: 1, dead: 0, moved: () => true });
    expect(d.steer).toBe(-1);
    expect(d.throttle).toBe(1);
    expect(d.brake).toBeGreaterThan(0.4);
  });
});

describe('the keyboard and the pad together', () => {
  const kb = { throttle: 0, brake: 0, steer: 0, handbrake: true, nitro: false };
  it('the more of each pedal; the pad steering when the keys are off (analog: not smoothed again)', () => {
    const m = mergeDrive(kb, { throttle: 0.4, brake: 0.2, steer: 0.3 });
    expect(m).toEqual({ ...kb, throttle: 0.4, brake: 0.2, steer: 0.3, analogSteer: true });
  });

  it('a steering key held: the key (its smoothing as before)', () => {
    const m = mergeDrive({ ...kb, steer: -1 }, { throttle: 0, brake: 0, steer: 0.3 });
    expect(m.steer).toBe(-1);
    expect(m.analogSteer).toBeUndefined();
  });

  it('a wheel in direct mode: its steering marked direct (the front wheels straight off it)', () => {
    const m = mergeDrive(kb, { throttle: 0, brake: 0, steer: 0.3, direct: true });
    expect(m.analogSteer).toBe(true);
    expect(m.directSteer).toBe(true);
    expect(mergeDrive({ ...kb, steer: 1 }, { throttle: 0, brake: 0, steer: 0.3, direct: true }).directSteer).toBeUndefined();
    expect(mergeDrive(kb, { throttle: 0, brake: 0, steer: 0.3 }).directSteer).toBeUndefined();
  });

  it('no pad: the keys as they were', () => {
    expect(mergeDrive(kb, null)).toBe(kb);
  });
});

describe('calibrating a wheel', () => {
  // A wheel on axis 0 (centre 0), the throttle on axis 1 and the brake on axis 2 (each resting at -1 - but read 0
  // till first moved), buttons 0-9.
  const run = (c: Calibrator, axes: number[], buttons: number[] = []) => c.feed(pad(axes, buttons.length ? buttons : Array(10).fill(0)));
  const btn = (i: number) => Array.from({ length: 10 }, (_, k) => (k === i ? 1 : 0));

  it('walks centre, wheel, throttle, brake, then the buttons, into a map', () => {
    const c = new Calibrator();
    expect(c.step).toBe('center');
    run(c, [0, 0, 0]);
    expect(c.next()).toBe(true);
    expect(c.step).toBe('steer');
    run(c, [0.6, 0, 0]);
    run(c, [1, 0, 0]);
    run(c, [0.02, 0, 0]);
    expect(c.next()).toBe(true);
    expect(c.step).toBe('throttle');
    run(c, [0, 1, 0]);
    run(c, [0, -1, 0]); // (let go: its real rest)
    expect(c.next()).toBe(true);
    run(c, [0, -1, 0.5]);
    run(c, [0, -1, 1]);
    run(c, [0, -1, -1]);
    expect(c.next()).toBe(true);
    expect(c.step).toBe('handbrake');
    run(c, [0, -1, -1], btn(4));
    expect(c.step).toBe('nitro');
    run(c, [0, -1, -1]); // (let go)
    run(c, [0, -1, -1], btn(5));
    expect(c.step).toBe('pause');
    c.next(); // (skipped)
    expect(c.step).toBe('reset');
    run(c, [0, -1, -1]);
    run(c, [0, -1, -1], btn(7));
    expect(c.step).toBe('done');
    expect(c.map).toEqual({
      steer: { axis: 0, rest: 0, full: 1 },
      throttle: { axis: 1, rest: -1, full: 1 },
      brake: { axis: 2, rest: -1, full: 1 },
      buttons: { handbrake: 4, nitro: 5, reset: 7 },
    });
  });

  it('nothing moved enough: the step stays, and says so', () => {
    const c = new Calibrator();
    run(c, [0, 0, 0]);
    c.next();
    run(c, [0.1, 0.05, 0]);
    expect(c.next()).toBe(false);
    expect(c.step).toBe('steer');
  });

  it('a button pressed in a wheel or pedal step takes the step (hands on the wheel, Enter out of reach)', () => {
    const c = new Calibrator();
    run(c, [0, 0, 0]);
    c.next();
    run(c, [1, 0, 0]);
    run(c, [0, 0, 0]);
    run(c, [0, 0, 0], btn(3));
    expect(c.step).toBe('throttle');
  });

  it('a button already down as calibrating begins is no press till let go and pressed again', () => {
    const c = new Calibrator();
    run(c, [0, 0, 0], btn(2));
    expect(c.step).toBe('center');
    run(c, [0, 0, 0]);
    run(c, [0, 0, 0], btn(2));
    expect(c.step).toBe('steer'); // (the centring taken by the press)
  });

  it('the pedals on one axis (throttle one way, brake the other)', () => {
    const c = new Calibrator();
    run(c, [0, 0]);
    c.next();
    run(c, [1, 0]);
    run(c, [0, 0]);
    c.next();
    run(c, [0, -1]);
    run(c, [0, 0]);
    c.next();
    run(c, [0, 1]);
    run(c, [0, 0]);
    c.next();
    expect(c.map.throttle).toEqual({ axis: 1, rest: 0, full: -1 });
    expect(c.map.brake).toEqual({ axis: 1, rest: 0, full: 1 });
  });

  it('a trigger (a button with a value) found as a pedal', () => {
    const c = new Calibrator();
    const b = (v: number) => [0, 0, 0, 0, 0, 0, 0, v, 0, 0];
    run(c, [0, 0], b(0));
    c.next();
    run(c, [1, 0], b(0));
    run(c, [0, 0], b(0));
    c.next();
    run(c, [0, 0], b(0.7));
    run(c, [0, 0], b(1));
    run(c, [0, 0], b(0));
    c.next();
    expect(c.map.throttle).toEqual({ button: 7 });
  });
});

describe('the controls kept', () => {
  it('kept between visits; anything broken is the default (the keyboard)', () => {
    const s = memory();
    expect(loadControls(s).device).toBe('keyboard');
    const map: PadMap = { steer: { axis: 0, rest: 0, full: 1 }, throttle: { button: 7 }, brake: { button: 6 }, buttons: { pause: 9 } };
    expect(loadControls(s).steerMode).toBe('assist');
    saveControls(s, { device: 'pad', rotation: 540, lock: 270, steerMode: 'direct', maps: { 'My Wheel': map } });
    expect(loadControls(s)).toEqual({ device: 'pad', rotation: 540, lock: 270, steerMode: 'direct', maps: { 'My Wheel': map } });
    expect(loadControls(memory({ 'ht2.controls': '{oops' })).device).toBe('keyboard');
    expect(loadControls(memory({ 'ht2.controls': '{"device":"joystick","rotation":-5,"steerMode":"psychic"}' }))).toEqual(loadControls(memory()));
  });
});
