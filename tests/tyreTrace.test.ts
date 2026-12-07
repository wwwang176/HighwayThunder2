import { describe, it, expect } from 'vitest';
import { ABS_TRACE, absSqueal, GRIP_SQUEAL, gripSqueal, SQUEAL, squealOf, tyreTrace } from '../src/world/tyreTrace';

const r = 0.33;
const wheel = (o: Partial<Parameters<typeof tyreTrace>[0]>) => ({ inContact: true, sliding: false, slip: 0, absWorking: false, omega: 0, r, ...o });
const at = (kmh: number) => kmh / 3.6 / r;

describe('a tyre\'s marks and smoke (tyreTrace)', () => {
  it('sliding: marked and smoking by its slip, as ever', () => {
    const t = tyreTrace(wheel({ sliding: true, slip: 9.5 }), false);
    expect(t.mark).toBeCloseTo(1);
    expect(t.smoke).toBe(9.5);
    expect(tyreTrace(wheel({ sliding: true, slip: 1 }), false).mark).toBe(0);
  });

  it('gripping: none', () => {
    expect(tyreTrace(wheel({ omega: at(150) }), false)).toEqual({ mark: 0, smoke: 0 });
  });

  it('braked under the ABS: faint, the faster the more - none slow, at most ABS_TRACE\'s', () => {
    expect(tyreTrace(wheel({ absWorking: true, omega: at(ABS_TRACE.from - 5) }), false)).toEqual({ mark: 0, smoke: 0 });
    const mid = tyreTrace(wheel({ absWorking: true, omega: at((ABS_TRACE.from + ABS_TRACE.full) / 2) }), false);
    const top = tyreTrace(wheel({ absWorking: true, omega: at(ABS_TRACE.full + 50) }), false);
    expect(mid.mark).toBeGreaterThan(0);
    expect(mid.mark).toBeLessThan(top.mark);
    expect(top.mark).toBeCloseTo(ABS_TRACE.mark);
    expect(top.smoke).toBeCloseTo(ABS_TRACE.smoke);
  });

  it('off the ground: none, ABS or not', () => {
    expect(tyreTrace(wheel({ inContact: false, absWorking: true, sliding: true, slip: 9, omega: at(200) }), true)).toEqual({ mark: 0, smoke: 0 });
  });

  it('an arcade drift (sideways): marked as sliding', () => {
    expect(tyreTrace(wheel({ slip: 9.5 }), true).mark).toBeCloseTo(1);
  });
});

describe('a tyre\'s squeal by its slip (squealOf)', () => {
  it('as before from SQUEAL.start: full at SQUEAL.full, rising straight there', () => {
    expect(squealOf(SQUEAL.full)).toBe(1);
    expect(squealOf(SQUEAL.full + 5)).toBe(1);
    expect(squealOf(SQUEAL.start + (SQUEAL.full - SQUEAL.start) * 0.6)).toBeCloseTo(0.6);
  });

  it('a little slip heard too, quietly: none under SQUEAL.from, SQUEAL.low by SQUEAL.lowAt and on to SQUEAL.start (traction control\'s ~1 m/s off the line)', () => {
    expect(squealOf(SQUEAL.from - 0.05)).toBe(0);
    expect(squealOf((SQUEAL.from + SQUEAL.lowAt) / 2)).toBeCloseTo(SQUEAL.low / 2);
    expect(squealOf(1)).toBeCloseTo(SQUEAL.low);
    expect(squealOf(SQUEAL.start)).toBeCloseTo(SQUEAL.low);
  });

  it('never quieter for more slip', () => {
    let was = 0;
    for (let s = 0; s <= 14; s += 0.05) {
      expect(squealOf(s)).toBeGreaterThanOrEqual(was - 1e-12);
      was = squealOf(s);
    }
  });
});

describe('a car\'s tyres heard nearing their limit, not sliding (gripSqueal)', () => {
  const g = (grip: number, o: Partial<Parameters<typeof gripSqueal>[0][number]> = {}) => ({ inContact: true, sliding: false, grip, omega: at(100), r, ...o });

  it('none under GRIP_SQUEAL.from of the grip, rising to GRIP_SQUEAL.top (half a full squeal) at all of it', () => {
    expect(GRIP_SQUEAL.top).toBe(0.5);
    expect(gripSqueal([g(GRIP_SQUEAL.from - 0.01)])).toBe(0);
    expect(gripSqueal([g((GRIP_SQUEAL.from + 1) / 2)])).toBeCloseTo(GRIP_SQUEAL.top / 2);
    expect(gripSqueal([g(1)])).toBeCloseTo(GRIP_SQUEAL.top);
    expect(gripSqueal([g(0.2), g(1)])).toBeCloseTo(GRIP_SQUEAL.top); // (its hardest-worked tyre's)
  });

  it('none sliding (heard by its slip), off the ground, or barely rolling', () => {
    expect(gripSqueal([g(1, { sliding: true }), g(1, { inContact: false }), g(1, { omega: at(GRIP_SQUEAL.fromKmh - 1) })])).toBe(0);
  });
});

describe('a car\'s tyres heard braking under the ABS (absSqueal)', () => {
  it('at most ABS_TRACE.squeal of a full squeal, the faster the more, none slow', () => {
    expect(absSqueal([wheel({ absWorking: true, omega: at(ABS_TRACE.squealFull + 30) })])).toBeCloseTo(ABS_TRACE.squeal);
    const mid = absSqueal([wheel({ absWorking: true, omega: at((ABS_TRACE.squealFrom + ABS_TRACE.squealFull) / 2) })]);
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(ABS_TRACE.squeal);
    expect(absSqueal([wheel({ absWorking: true, omega: at(ABS_TRACE.squealFrom - 5) })])).toBe(0);
  });

  it('as loud as a full slide at its loudest; heard well below the marks (from 100 km/h over half of it)', () => {
    expect(ABS_TRACE.squeal).toBe(1);
    expect(absSqueal([wheel({ absWorking: true, omega: at(100) })])).toBeGreaterThan(0.5);
  });

  it('none without the ABS at work, or off the ground', () => {
    expect(absSqueal([wheel({ omega: at(200) }), wheel({ inContact: false, absWorking: true, omega: at(200) })])).toBe(0);
  });
});