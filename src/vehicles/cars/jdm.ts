import type { CarSpec } from './types';
import { SUPERCAR_TUNE } from './streetRacer';
import { withMass } from './mass';
import { JDM_TRACKER } from './jdmTracker';
import { JDM_MOUNTAIN_NET } from './jdmMountainNet';
import { JDM_DRIFT_NET } from './jdmDriftNet';
import { JDM_COLLIDER } from './jdmCollider';
import { FILE_GROUND, MODEL_SCALE, scaleHull } from '../modelScale';

/** Its model drawn bigger than made (modelScale.ts): its sizes below the file's times this. */
const S = MODEL_SCALE.jdm;

/**
 * The tuned JDM car: the best in a corner - the most grip, the quickest and
 * most exact answer to the wheel, a stiff low body that hardly leans and a
 * tail that stays put. Its price is the straight: the lowest top speed.
 * A four-door sedan, a little smaller than the other two (its model's size).
 */
export const JDM_CAR: CarSpec = {
  id: 'jdm',
  color: 0x3a8dde,
  style: 'jdm',
  collider: scaleHull(JDM_COLLIDER, S, FILE_GROUND), // its model's body up to the hood (sloping down to the nose; the wing at the tail), and its cabin
  // Tuned at 1200 kg; it drives at 1400, a real tuned sedan's weight, every force as much heavier (withMass): the same.
  params: withMass({
    ...SUPERCAR_TUNE,
    shiftTime: 0.2, // a quick manual box: a short drop in drive each gear
    // training/cornering.train.ts against the supercar (muscle car): 0-100 4.04 s (4.20 / 4.01), 0-200 10.9 s
    // (9.4 / 8.5), top 245 km/h (300 / 259), full-lock grip 1.55 / 2.38 g at 100 / 200 km/h (1.37 / 2.09),
    // a lane in 0.67 s (0.71), lean 1.9-2.3 deg (3.1-3.7), power on in a turn 2 deg (3). No rollover, also
    // with +25 % grip. 0-100 hardly answers to the engine (the launch); 0-200 does.
    mass: 1200,
    comY: -0.3,
    comFwd: 0, // half the weight on each axle
    power: 340_000,
    engineTorque: 450,
    maxSpeed: 68, // ~245 km/h
    nitroBurn: 1.5, // a bigger tank than the others': 6 s of nitro (NITRO.burn's 4)
    brakeFrontBias: 0.59, // its ideal split (streetRacer.ts); under the ABS, braking and steering hard the tail barely moves (2-5°): the most precise of the three
    brakeGrip: 0.853, // (100-0 30 m, the user's: streetRacer.ts)
    dragK: 0.45,
    steerRise: 8,
    springK: 45_000,
    damperBump: 3_600,
    damperRebound: 5_200,
    antiRollFront: 14_000,
    antiRollRear: 7_000,
    rollRefKmh: 120,
    muPeak: 1.45,
    slipAnglePeak: 0.09,
    lsd: 200,
    // Its diff lets 8 % of the rear wheels' rolling round a bend be (lsdTurnFree): its steering within 1 % of the diff
    // locking it all (all of it, steady steering 60-200 km/h up to 12.8 % quicker; 40 %, 4.7 %).
    lsdTurnFree: 0.08,
    escGain: 12_000,
    wheelRadius: 0.302 * S, // its model's tyres (made 245/30 R18)
    wheelbase: 2.42 * S, // its model's
    width: 1.92 * S, // its model's size (4.50 m: an Evo X's)
    length: 4.4 * S,
  }, 1400),
  // training/measureCar.train.ts (the 0 km/h point is the 50 one: from standstill it measures the throttle ramp).
  // Measured 2026-11-03 on its model's size.
  ai: {
    accel: [
      [0, 7.1],
      [50, 7.1],
      [100, 6.1],
      [150, 4.2],
      [200, 2.7],
    ],
    // Measured 2026-12-07 under the ABS, its ideal split (before, 88 %, the fronts locked: 9 / 9 / 9.5 / 11.5 / 13.6
    // / 15 / 17).
    brake: [
      [0, 12.2],
      [50, 12.2],
      [100, 14.5],
      [150, 19.1],
      [200, 21.9],
      [250, 22.5],
      [300, 23.3],
    ],
    latAccel: [
      [0, 12.3],
      [50, 12.3],
      [100, 15],
      [150, 19.7],
      [200, 23.1],
      [250, 25.3],
      [300, 27.1],
    ],
    // Measured 2026-11-18 as set up for the mountain road (training/mountainGrip.train.ts).
    mountain: {
      latAccel: [[0, 15.4], [50, 15.4], [75, 18.1], [100, 21], [125, 24.5], [150, 28.3], [175, 32.1], [200, 35.3]],
      brake: [[0, 17.8], [50, 17.8], [75, 18.1], [100, 18.8], [125, 19], [150, 19.1], [175, 19.4], [200, 19.6]], // (2026-12-07, the ABS)
      accel: [[0, 5.6], [10, 12.3], [20, 10.8], [30, 10.4], [40, 9.3], [50, 8.5], [60, 8.8], [70, 8.5], [80, 8.5], [90, 4.2], [100, 5.6], [110, 5.6], [120, 5.5], [130, 3.3], [140, 3.9], [150, 3.8], [160, 3.7], [170, 2.5], [180, 2.6], [190, 2.5], [200, 2.4], [210, 1.7], [220, 1.6], [230, 1.5]],
    },
    tracker: JDM_TRACKER,
    mountainTracker: JDM_MOUNTAIN_NET,
    mountainDrift: JDM_DRIFT_NET,
  },
};
