/**
 * Model files drawn bigger than they were made (2026-11-30: the cars a real car's size - the supercar an Aventador's
 * 4.80 m, the muscle car 4.85, the JDM an Evo X's 4.50, the traffic's sedan 4.40), grown evenly about their ground
 * (FILE_GROUND under their origin: on the road where they were). Their cars' sizes are the files' times this - their
 * params' width, length, wheelbase, wheelRadius and comFwd, their colliders (scaleHull) -, what they drive with
 * (grip, gears - each gear's top speed: bigger tyres turn slower, the pull at each speed the same -, power, brakes,
 * weight) as it was.
 */
export const MODEL_SCALE = {
  super: 4.8 / 4.5,
  muscle: 4.85 / 4.52,
  jdm: 4.5 / 4.4,
  sedan: 4.4 / 4.11,
} as const;

/** A model file's scale (MODEL_SCALE; one not listed: as made). */
export const modelScale = (name: string): number => (MODEL_SCALE as Record<string, number>)[name] ?? 1;

/** A model file's ground, below its origin (m; a car's body space the same: its origin rides this high). */
export const FILE_GROUND = -0.55;

/**
 * A collision shape (convex pieces of points x, y, z) grown `s` times about the height `groundY` (its ground; the
 * traffic's, its box's middle - their bodies' origin there, the box grown with them).
 */
export function scaleHull(hull: number[][], s: number, groundY: number): number[][] {
  return hull.map((piece) => piece.map((v, i) => (i % 3 === 1 ? groundY + (v - groundY) * s : v * s)));
}

/**
 * How much a car's tyres grew (m: its wheelRadius, as drawn, less the file's): its suspension's hard points as much
 * higher, its body as high off the road as before (PlayerCar).
 */
export const tyreGrowth = (style: string, wheelRadius: number): number => wheelRadius * (1 - 1 / modelScale(style));
