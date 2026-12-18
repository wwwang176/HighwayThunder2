import { describe, it, expect } from 'vitest';
import { MOUNTAIN_SETUP, mountainAi, mountainSetup, mountainSetupOf } from '../src/vehicles/mountainSetup';
import { JDM_CAR, MUSCLE_CAR, STREET_RACER } from '../src/vehicles/cars';
import { MOUNTAIN_DRIVER } from '../src/ai/mountainDriver';

describe('mountainSetup', () => {
  for (const spec of [STREET_RACER, MUSCLE_CAR, JDM_CAR]) {
    const p = spec.params;
    const s = mountainSetupOf(spec.id);
    const m = mountainSetup(p, s);

    it(`${spec.id}: its centre of mass lower (it leans and tips less), its front anti-roll bar as built, its rear's as set`, () => {
      expect(m.comY).toBeCloseTo(p.comY - MOUNTAIN_SETUP.comDrop, 9);
      expect(m.antiRollFront).toBe(p.antiRollFront);
      expect(m.antiRollRear).toBeCloseTo(p.antiRollRear * s.arbRear, 6);
    });

    it(`${spec.id}: grips harder braking and driving (straight on), its cornering grip as built`, () => {
      expect(m.longGrip).toBeCloseTo((p.longGrip ?? 1) * MOUNTAIN_SETUP.longGrip, 9);
      expect(m.latGrip).toBe(p.latGrip);
      expect(m.rollInfluence).toBe(p.rollInfluence);
    });

    it(`${spec.id}: its diff lets the rear wheels roll round a tight bend; brakes, stability control and steering as set`, () => {
      expect(m.lsdTurnFree).toBeGreaterThanOrEqual(MOUNTAIN_SETUP.lsdTurnFree);
      expect(m.lsdTurnFree).toBeGreaterThanOrEqual(p.lsdTurnFree ?? 1);
      expect(m.brakeFrontBias).toBeCloseTo(p.brakeFrontBias + s.brakeBias, 6);
      expect(m.escGain).toBeCloseTo(p.escGain * s.esc, 6);
      expect(m.steerRise).toBeCloseTo(p.steerRise * MOUNTAIN_SETUP.steerRise, 6);
    });

    it(`${spec.id}: everything else as it was, and the car's own params untouched`, () => {
      expect(m.mass).toBe(p.mass);
      expect(m.maxSteer).toBe(p.maxSteer);
      expect(m).not.toBe(p);
    });
  }

  it('its front tyres grip harder (x frontGrip 1.25: the nose turns in), its rear a little harder (x rearGrip 1.125)', () => {
    expect(MOUNTAIN_SETUP.frontGrip).toBe(1.25);
    expect(MOUNTAIN_SETUP.rearGrip).toBe(1.125);
    for (const spec of [STREET_RACER, MUSCLE_CAR, JDM_CAR]) {
      const p = spec.params;
      const m = mountainSetup(p, mountainSetupOf(spec.id));
      expect(m.muPeak).toBeCloseTo(p.muPeak * 1.25, 9);
      expect(m.muSlide).toBeCloseTo(p.muSlide * 1.25, 9);
      expect(m.muPeak * m.rearGrip).toBeCloseTo(p.muPeak * p.rearGrip * 1.125, 9);
    }
  });

  it('its AI tables as set up, unmeasured: braking as much harder (the long grip), cornering times its own aiLat, speeding up as it was', () => {
    const s = mountainSetupOf(STREET_RACER.id);
    const { mountain: _, ...highway } = STREET_RACER.ai;
    const ai = mountainAi(highway, s);
    STREET_RACER.ai.brake.forEach(([kmh, a], i) => expect(ai.brake[i]).toEqual([kmh, a * MOUNTAIN_SETUP.longGrip]));
    STREET_RACER.ai.latAccel.forEach(([, a], i) => expect(ai.latAccel[i][1]).toBeCloseTo(a * s.aiLat, 9));
    expect(s.aiLat).toBeGreaterThan(1);
    expect(ai.accel).toEqual(STREET_RACER.ai.accel);
  });

  it('its AI tables as set up, measured so (CarSpec.ai.mountain): those, its speeding up too', () => {
    const ai = mountainAi(STREET_RACER.ai, mountainSetupOf(STREET_RACER.id));
    expect(ai.latAccel).toEqual(STREET_RACER.ai.mountain!.latAccel);
    expect(ai.brake).toEqual(STREET_RACER.ai.mountain!.brake);
    expect(ai.accel).toEqual(STREET_RACER.ai.mountain!.accel);
  });

  it('measured without its speeding up: that as it was (the highway table)', () => {
    const { accel: _, ...mountain } = STREET_RACER.ai.mountain!;
    const ai = mountainAi({ ...STREET_RACER.ai, mountain }, mountainSetupOf(STREET_RACER.id));
    expect(ai.accel).toEqual(STREET_RACER.ai.accel);
  });

  it('every car on the mountain has its speeding up measured: its gear changes where they are (every 10 km/h)', () => {
    for (const spec of [STREET_RACER, MUSCLE_CAR, JDM_CAR]) {
      const t = spec.ai.mountain!.accel!;
      t.slice(1).forEach(([kmh], i) => expect(kmh - t[i][0]).toBe(10));
    }
  });

  it('the muscle car (its tail loose already, its stability control light): its rear, brakes and stability control as built', () => {
    const s = mountainSetupOf(MUSCLE_CAR.id);
    expect(s.arbRear).toBe(1);
    expect(s.brakeBias).toBe(0);
    expect(s.esc).toBe(1);
    expect(s.comDrop).toBe(MOUNTAIN_SETUP.comDrop);
    expect(s.longGrip).toBe(MOUNTAIN_SETUP.longGrip);
    const { ai, aiPace, ...street } = mountainSetupOf(STREET_RACER.id);
    expect({ ...street, aiPace: MOUNTAIN_SETUP.aiPace }).toEqual(MOUNTAIN_SETUP);
    expect(aiPace).toBeGreaterThan(1);
    expect(ai?.gas).toBeGreaterThan(0);
    expect(mountainSetupOf('no-such-car')).toEqual(MOUNTAIN_SETUP);
  });

  it("each car's AI drift: its own throttle; the muscle car's handbrake mid-drift looked for further ahead, held longer", () => {
    const ai = (id: string) => mountainSetup(STREET_RACER.params, mountainSetupOf(id)).drift?.ai;
    for (const spec of [STREET_RACER, MUSCLE_CAR, JDM_CAR]) expect(ai(spec.id)?.gas).toBeGreaterThan(0);
    expect(ai(MUSCLE_CAR.id)?.pullLook).toBeGreaterThan(MOUNTAIN_DRIVER.drift.pullLook);
    expect(ai(MUSCLE_CAR.id)?.hbPulse).toBeGreaterThan(MOUNTAIN_DRIVER.drift.hbPulse);
    expect(ai(STREET_RACER.id)?.pullLook).toBeUndefined(); // (the driver's own)
    expect(ai(JDM_CAR.id)?.hbPulse).toBeUndefined();
    expect(ai('no-such-car')).toBeUndefined();
  });

  it("the supercar and the jdm aim their drifts at the bend's exit; the muscle car (thrown wide by it) does not", () => {
    const ai = (id: string) => mountainSetup(STREET_RACER.params, mountainSetupOf(id)).drift?.ai;
    expect(ai(STREET_RACER.id)?.aimSlide).toBeGreaterThan(0);
    expect(ai(JDM_CAR.id)?.aimSlide).toBeGreaterThan(0);
    expect(ai(MUSCLE_CAR.id)?.aimSlide ?? MOUNTAIN_DRIVER.drift.aimSlide).toBe(0);
  });

  it('traction control on every car (the drive eased to hold the rear tyres\' slip at tractionSlip: they keep their sideways grip on the throttle)', () => {
    expect(MOUNTAIN_SETUP.tractionSlip).toBeGreaterThan(0);
    for (const spec of [STREET_RACER, MUSCLE_CAR, JDM_CAR]) {
      const s = mountainSetupOf(spec.id);
      expect(mountainSetup(spec.params, s).tractionSlip).toBe(s.tractionSlip);
      expect(spec.params.tractionSlip).toBeUndefined();
    }
  });

  it('drift assist on every car (sliding, the car left to the driver); none on the highway', () => {
    for (const spec of [STREET_RACER, MUSCLE_CAR, JDM_CAR]) {
      const s = mountainSetupOf(spec.id);
      expect(mountainSetup(spec.params, s).drift).toEqual({ ...s.drift, ai: s.ai });
      expect({ ...s.drift, cost: MOUNTAIN_SETUP.drift.cost }).toEqual(MOUNTAIN_SETUP.drift); // (the push's cost each car's own)
      expect(spec.params.drift).toBeUndefined();
    }
    expect(MOUNTAIN_SETUP.drift.full).toBeGreaterThan(MOUNTAIN_SETUP.drift.from);
    expect(MOUNTAIN_SETUP.drift.escFrom).toBeGreaterThan(MOUNTAIN_SETUP.drift.full);
    expect(MOUNTAIN_SETUP.drift.fullSpeed).toBeGreaterThan(MOUNTAIN_SETUP.drift.minSpeed);
  });


  it('a car whose diff is already free (lsdTurnFree 1) stays free', () => {
    expect(mountainSetup({ ...STREET_RACER.params, lsdTurnFree: 1 }).lsdTurnFree).toBe(1);
  });
});
