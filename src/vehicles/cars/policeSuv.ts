import type { CarSpec } from './types';
import { MUSCLE_CAR } from './muscleCar';
import { withMass } from './mass';
import { POLICE_SUV_COLLIDER } from './policeSuvCollider';
import { POLICE_SUV_TRACKER } from './policeSuvTracker';

/**
 * The police SUV (src/game/police.ts): very heavy, sure-footed, and slower than every sports car - away and flat out
 * (it gets them by being in their way, not by running them down) - it shoves a car out of its way. Not a car to pick
 * (not in CARS: the garage, the tuning, the benches' "every car"); specById finds it. Built on the muscle car's
 * chassis (launch control, automatic), every force scaled to its weight, then a smaller engine, more grip and a body
 * an SUV's size.
 */
export const POLICE_SUV: CarSpec = {
  id: 'police-suv',
  color: 0x1b1f2a, // dark navy, white doors and the light bar (public/models/police-suv.glb; models.ts 'suv' before it loads)
  style: 'suv',
  collider: POLICE_SUV_COLLIDER, // its model's body to the belt line, push bar to tail, and its cabin
  params: withMass({
    ...MUSCLE_CAR.params,
    // Slower than the slowest sports car (the JDM: 0-100 4.28 s, 0-200 11.72 s, top 245 km/h): away it is grip-bound,
    // only less torque slows it there.
    power: MUSCLE_CAR.params.power * 0.72,
    engineTorque: MUSCLE_CAR.params.engineTorque * 0.38,
    maxSpeed: 65, // ~235 km/h
    gearTops: [90, 140, 190, 250],
    muPeak: 1.3,
    // Four-wheel drive, as the real police SUVs (the user's call): half the drive to the front axle - so its rear tyres
    // need far less grip of their own (rear drive, 1.9: 1.75 slid 16 deg on power at 100 km/h). Less than 1.3 its tail
    // stepped out cornering steadily (1.0: 7-11 deg, on power at 60 km/h it spun), as fast away either way.
    frontDrive: 0.5,
    rearGrip: 1.3,
    rearLongGrip: 1,
    // Braking: its rear tyres' grip cut to a heavy front-engined car's, so its ideal split (streetRacer.ts) is one
    // (0.65 front; at their whole grip 0.54); its 100-0 40 m (the user's) by brakeGrip.
    brakeFrontBias: 0.65,
    rearBrakeGrip: 0.62,
    brakeGrip: 0.813,
    escGain: MUSCLE_CAR.params.escGain * 3,
    comFwd: 0.127, // (the muscle car's as it was made: that one's grew with its body - modelScale.ts -, not this one)
    comY: -0.4, // low: on its model's size and big wheels it rolled over at full lock at 200 km/h (the muscle car's -0.1); -0.3 leant 5 deg
    // Its model's (tools/models/police_suv.py): its body (not the mirrors), its axles, its 285/45 R22 tyres.
    width: 1.98,
    length: 4.96,
    wheelbase: 2.868, // (its front wheels in the middle of their arches: the generated ones sat back)
    wheelRadius: 0.408,
    // Its body down onto its wheels: its model has the wheels' centres 0.142 under its origin; on the muscle car's 0.42
    // the springs held them 0.21-0.23 under (its tyres bigger), the body 8 cm up off them, gaps over the tyres.
    suspensionRest: 0.34,
  }, 2800),
  // training/measureCar.train.ts (CAR=police-suv; the 0 km/h point is the 50 one: from standstill it measures the
  // throttle ramp; no 250 or 300: past its top speed), 2026-11-25.
  // training/cornering.train.ts: 0-100 4.48 s, 0-200 16.43 s, top 234 km/h; power on in a turn 1 / 1 / 2 deg at
  // 60 / 100 / 150 km/h; full lock at 200 km/h 1.76 g, tilting 4 deg, a lane change's most 3.9 deg (comY -0.1, the
  // muscle car's: it rolled over there on the model's big wheels and short wheelbase).
  ai: {
    accel: [
      [0, 6.9],
      [50, 6.9],
      [100, 4.2],
      [150, 2.7],
      [200, 1.4],
    ],
    // Measured 2026-12-07 under the ABS, 65 % front, its rears braking at rearBrakeGrip (before, 88 %, the fronts
    // locked: 8.4 / 8.4 / 8.5 / 9.5 / 10.8 / 11.7 / 12.8).
    brake: [
      [0, 9.2],
      [50, 9.2],
      [100, 10.3],
      [150, 12.5],
      [200, 14.8],
      [250, 16.3],
      [300, 17.7],
    ],
    // (2026-12-07, four-wheel drive, rearGrip 1.3; its acceleration and braking tables measured as they were)
    latAccel: [
      [0, 11.7],
      [50, 11.7],
      [100, 13.1],
      [150, 15.4],
      [200, 17.4],
      [250, 18.5],
      [300, 19.2],
    ],
    // Its own steering network (from the muscle car's, police-r1 g24): on 40 scenarios + 12 races new to it, lag behind
    // its plans p50 0.124 m (the muscle car's 0.195, none 0.352), 0 resets.
    tracker: POLICE_SUV_TRACKER,
  },
};
