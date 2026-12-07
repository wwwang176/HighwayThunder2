import { describe, it, expect } from 'vitest';
import { ABS_TRACE, absSquealSlip, tyreTrace } from '../src/world/tyreTrace';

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

describe('a car\'s tyres heard braking under the ABS (absSquealSlip)', () => {
  const squeal = (slip: number) => Math.min(1, Math.max(0, (slip - 1.5) / 10)); // (sound.ts's)

  it('faint: at most ABS_TRACE.squeal of a full squeal, the faster the more, none slow', () => {
    const top = absSquealSlip([wheel({ absWorking: true, omega: at(ABS_TRACE.full + 30) })]);
    expect(squeal(top)).toBeCloseTo(ABS_TRACE.squeal);
    const mid = absSquealSlip([wheel({ absWorking: true, omega: at((ABS_TRACE.from + ABS_TRACE.full) / 2) })]);
    expect(squeal(mid)).toBeGreaterThan(0);
    expect(squeal(mid)).toBeLessThan(ABS_TRACE.squeal);
    expect(absSquealSlip([wheel({ absWorking: true, omega: at(ABS_TRACE.from - 5) })])).toBe(0);
  });

  it('none without the ABS at work, or off the ground', () => {
    expect(absSquealSlip([wheel({ omega: at(200) }), wheel({ inContact: false, absWorking: true, omega: at(200) })])).toBe(0);
  });
});
