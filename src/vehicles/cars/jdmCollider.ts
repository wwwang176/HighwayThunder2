// jdm's collision shape: convex pieces of points (x, y, z in body space, m: x right, y up -
// the ground 0.55 m below -, the nose toward -z). Kept by hand (the model hardly changes): change a point,
// then see it over the car in tools/models/jdm.py's preview (collider-*.png).
export const JDM_COLLIDER: number[][] = [
  // The body: from the underside up to the hood (and the deck), the bumper's face to the boot's (the chin lip, the
  // diffuser and the wing out past them: 2026-11-30, user's call), its nose's corners cut as its bumper's.
  [
    -0.72, -0.28, -2.015, // left, the bumper's face, underside
    -0.72, -0.04, -2.015, // left, the bumper's face, top
    0.72, -0.28, -2.015, // right, the bumper's face, underside
    0.72, -0.04, -2.015, // right, the bumper's face, top
    -0.885, -0.31, -1.96, // left, the bumper's corner, underside
    -0.885, 0.05, -1.96, // left, the bumper's corner, top
    0.885, -0.31, -1.96, // right, the bumper's corner, underside
    0.885, 0.05, -1.96, // right, the bumper's corner, top
    -0.891, -0.328, -1.929, // left, 80% of the way to the nose, underside
    -0.891, 0.128, -1.929, // left, 80% of the way to the nose, top
    0.891, -0.328, -1.929, // right, 80% of the way to the nose, underside
    0.891, 0.128, -1.929, // right, 80% of the way to the nose, top
    -0.891, -0.376, -1.659, // left, 50% of the way to the nose, underside
    -0.891, 0.176, -1.659, // left, 50% of the way to the nose, top
    0.891, -0.376, -1.659, // right, 50% of the way to the nose, underside
    0.891, 0.176, -1.659, // right, 50% of the way to the nose, top
    -0.960, -0.455, -1.210, // left, the front axle, underside
    -0.960, 0.256, -1.210, // left, the front axle, top
    0.960, -0.455, -1.210, // right, the front axle, underside
    0.960, 0.256, -1.210, // right, the front axle, top
    -0.960, -0.455, -0.757, // left, the windscreen's foot, underside
    -0.960, 0.337, -0.757, // left, the windscreen's foot, top
    0.960, -0.455, -0.757, // right, the windscreen's foot, underside
    0.960, 0.337, -0.757, // right, the windscreen's foot, top
    -0.960, -0.455, 1.210, // left, the rear axle, underside
    -0.960, 0.609, 1.210, // left, the rear axle, top
    0.960, -0.455, 1.210, // right, the rear axle, underside
    0.960, 0.609, 1.210, // right, the rear axle, top
    -0.848, -0.360, 1.750, // left, 50% of the way to the tail, underside
    -0.848, 0.684, 1.750, // left, 50% of the way to the tail, top
    0.848, -0.360, 1.750, // right, 50% of the way to the tail, underside
    0.848, 0.684, 1.750, // right, 50% of the way to the tail, top
    -0.822, -0.303, 2.074, // left, 80% of the way to the tail, underside
    -0.822, 0.729, 2.074, // left, 80% of the way to the tail, top
    0.822, -0.303, 2.074, // right, 80% of the way to the tail, underside
    0.822, 0.729, 2.074, // right, 80% of the way to the tail, top
    -0.805, -0.27, 2.14, // left, the boot's face (its tail lamps), underside
    -0.805, 0.745, 2.14, // left, the boot's face, top (the wing's)
    0.805, -0.27, 2.14, // right, the boot's face, underside
    0.805, 0.745, 2.14, // right, the boot's face, top
  ],
  // The cabin: the windscreen's foot, over the roof, down to the rear window's foot.
  [
    -0.710, 0.333, -0.757, // left, the windscreen's foot (the sill)
    -0.555, 0.741, -0.224, // left, the windscreen's top (the roof)
    -0.555, 0.741, 1.102, // left, the rear window's top (the roof)
    -0.710, 0.380, 1.627, // left, the rear window's foot (the sill)
    0.710, 0.333, -0.757, // right, the windscreen's foot (the sill)
    0.555, 0.741, -0.224, // right, the windscreen's top (the roof)
    0.555, 0.741, 1.102, // right, the rear window's top (the roof)
    0.710, 0.380, 1.627, // right, the rear window's foot (the sill)
  ],
];
