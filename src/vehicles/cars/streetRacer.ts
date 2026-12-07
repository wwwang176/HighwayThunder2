import type { CarSpec } from './types';
import { STREET_RACER_TRACKER } from './streetRacerTracker';
import { STREET_RACER_MOUNTAIN_NET } from './streetRacerMountainNet';
import { STREET_RACER_DRIFT_NET } from './streetRacerDriftNet';
import { SUPERCAR_COLLIDER } from './supercarCollider';
import { withMass } from './mass';
import { FILE_GROUND, MODEL_SCALE, scaleHull } from '../modelScale';

/** Its model drawn bigger than made (modelScale.ts): its sizes below the file's times this. */
const S = MODEL_SCALE.super;

/** The supercar as tuned, at 1300 kg (it drives at 1500: STREET_RACER). */
const SUPERCAR: CarSpec = {
  id: 'street-racer',
  color: 0xd62828,
  style: 'super',
  collider: scaleHull(SUPERCAR_COLLIDER, S, FILE_GROUND), // its model's body up to the hood (and the wing at the tail), and its cabin
  params: {
    mass: 1300,
    comY: -0.25, // centre of mass 0.3 m up: at 0.5 m it rolled over turning hard at 280 km/h
    comFwd: -0.2 * S, // mid-engined (behind the cabin): 42 % of the weight on the front tyres, 58 % on the rear (0.08 x the wheelbase)
    power: 435_000, // 1.5x (was 290 kW): a street racer, not a road car
    engineTorque: 600,
    redline: 7500,
    idleRpm: 900,
    driveEfficiency: 0.9,
    wheelRadius: 0.33 * S, // its model's tyres (made 305/25 R20)
    width: 2.0 * S, // its model's size (4.80 m: an Aventador's)
    length: 4.5 * S,
    maxSpeed: 83.3,
    reverseMax: 8,
    reverseForce: 4_000,
    brakeForceMax: 26_000,
    // Its ideal split (training: the ABS off, the most brake locking no wheel, the shortest such stop at 100 and 200
    // km/h): both axles at their grip together - low for a road car's (60-70 %): its weight 42:58 and its rear tyres'
    // grip (rearGrip). Under the ABS, hard braking and steering (cornering.train.ts brakeSteer) the tail steps out 4 /
    // 5 / 8° at 80 / 120 / 200 km/h. (0.78 without the ABS: the fronts locked, 100-0 40 m.)
    brakeFrontBias: 0.52,
    frontBrakeApart: true,
    abs: true,
    // Its grip braking (straight on) cut to the user's stopping distance: 100-0 35 m (the ABS at the tyres' whole
    // grip: 30 m; the muscle car 37, the JDM 30, the police SUV 40 - each its own). training: a bisection on it.
    brakeGrip: 0.824,
    dragK: 0.4,
    downforceK: 0.4, // the real part (presses the springs); most of the aero grip is aeroGrip
    wheelbase: 2.5 * S, // its model's
    maxSteer: 0.55,
    steerRise: 6,
    steerFall: 9,
    throttleRise: 20,
    shiftTime: 0.08, // a dual-clutch: the drive hardly drops
    suspensionRest: 0.3,
    suspensionTravel: 0.2,
    springProgressFrom: 1, // linear springs
    springProgressMult: 1,
    springK: 35_000,
    damperBump: 3_000,
    damperRebound: 4_500,
    antiRollFront: 9_000, // half of what it was (18k / 8k): the body leans 2-4 deg changing lanes, not 1-1.5
    antiRollRear: 4_000,
    wheelInertia: 1.2,
    muPeak: 1.3,
    muSlide: 0.85,
    slipAnglePeak: 0.105, // ~6 deg, performance street tyre
    rearGrip: 1.12,
    rollInfluence: 1, // real up to rollRefKmh; less past it as aero adds grip (rollInfluenceAt)
    aeroGrip: 0.78, // S-curve 50 -> 220 km/h: grip at 100 / 200 km/h as before (with half the real downforce), 280 km/h 15 % less
    aeroGripFrom: 50,
    aeroGripTo: 220,
    rollRefKmh: 150,
    slipFalloff: 18,
    lsd: 150,
    lsdMax: 1500,
    // Its diff lets a tenth of the rear wheels' rolling round a bend be (lsdTurnFree): its steering within 1 % of the
    // diff locking it all (all of it, steady steering 60-200 km/h up to 8.9 % quicker; half, 4.3 %).
    lsdTurnFree: 0.1,
    counterSteer: 0.8,
    escGain: 9000,
    escMaxTorque: 12000,
  },
  ai: {
    // training/measureCar.train.ts (the 0 km/h point is the 50 one: from standstill it measures the throttle ramp).
    // Measured 2026-11-03 on its model's size, its weight 42:58 (the launch quicker: the rear tyres carry more).
    accel: [
      [0, 7.8],
      [50, 7.8],
      [100, 7.6],
      [150, 5.4],
      [200, 3.8],
      [250, 2.6],
      [300, 1.3],
    ],
    // Measured 2026-12-07 under the ABS, its ideal split (before, 78 %, the fronts locked: 9.8 / 9.8 / 10.4 / 12.4 /
    // 14.2 / 15.2 / 16.4).
    brake: [
      [0, 10.7],
      [50, 10.7],
      [100, 12.8],
      [150, 16.6],
      [200, 19.4],
      [250, 20.6],
      [300, 21.5],
    ],
    // Steady full-lock cornering (open ground).
    latAccel: [
      [0, 10.8],
      [50, 10.8],
      [100, 13.3],
      [150, 17.3],
      [200, 19.8],
      [250, 21.8],
      [300, 23.6],
    ],
    // Measured 2026-11-18 as set up for the mountain road (training/mountainGrip.train.ts).
    mountain: {
      latAccel: [[0, 14.5], [50, 14.5], [75, 16.8], [100, 19.5], [125, 22.5], [150, 25.8], [175, 29.2], [200, 32], [250, 33.7]],
      brake: [[0, 16.2], [50, 16.2], [75, 17], [100, 18.3], [125, 19.3], [150, 20], [175, 20.2], [200, 20.4], [250, 21]], // (2026-12-07, the ABS)
      accel: [[0, 6.9], [10, 14.5], [20, 12.8], [30, 11.9], [40, 11.9], [50, 11.5], [60, 11.9], [70, 11.5], [80, 11.5], [90, 6.9], [100, 7.6], [110, 7.8], [120, 7.6], [130, 5.3], [140, 5.6], [150, 5.5], [160, 5.4], [170, 4.2], [180, 4], [190, 4], [200, 3.8], [210, 3.2], [220, 2.9], [230, 2.8], [240, 2.7], [250, 2.1], [260, 1.9], [270, 1.8], [280, 1.7], [290, 1.5]],
    },
    tracker: STREET_RACER_TRACKER,
    mountainTracker: STREET_RACER_MOUNTAIN_NET,
    mountainDrift: STREET_RACER_DRIFT_NET,
  },
};

/** Its handling as tuned, at 1300 kg: where the other cars' start from (muscleCar.ts, jdm.ts). */
export const SUPERCAR_TUNE = SUPERCAR.params;

/**
 * The supercar (id `street-racer`: the player's car since the start; engine 1.5x, see git log). Quick, the
 * highest top speed. 1500 kg, a real mid-engined car's weight: as tuned at 1300, every force as much heavier
 * (withMass), so it drives the same.
 */
export const STREET_RACER: CarSpec = { ...SUPERCAR, params: withMass(SUPERCAR_TUNE, 1500) };
