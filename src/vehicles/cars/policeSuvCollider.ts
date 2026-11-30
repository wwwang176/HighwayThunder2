// police-suv's collision shape: convex pieces of points (x, y, z in body space, m: x right, y up - the ground 0.55 m
// below -, the nose toward -z). Kept by hand (the model hardly changes): change a point, then see it over the car in
// tools/models/police_suv.py's preview (collider-*.png).
export const POLICE_SUV_COLLIDER: number[][] = [
  // The body: from the underside up to the belt line, the push bar to the rear bumper (not the mirrors); its four
  // corners cut round as its bumpers' (seen from above: 2026-11-30, user's call).
  [
    -0.45, -0.317, -2.467, // left, the push bar, underside
    -0.45, 0.68, -2.467, // left, the push bar, the belt
    0.45, -0.317, -2.467, // right, the push bar, underside
    0.45, 0.68, -2.467, // right, the push bar, the belt
    -0.62, -0.317, -2.36, // left, z -2.36, underside
    -0.62, 0.68, -2.36, // left, z -2.36, the belt
    0.62, -0.317, -2.36, // right, z -2.36, underside
    0.62, 0.68, -2.36, // right, z -2.36, the belt
    -0.8, -0.317, -2.24, // left, z -2.24, underside
    -0.8, 0.68, -2.24, // left, z -2.24, the belt
    0.8, -0.317, -2.24, // right, z -2.24, underside
    0.8, 0.68, -2.24, // right, z -2.24, the belt
    -0.96, -0.317, -2.12, // left, z -2.12, underside
    -0.96, 0.68, -2.12, // left, z -2.12, the belt
    0.96, -0.317, -2.12, // right, z -2.12, underside
    0.96, 0.68, -2.12, // right, z -2.12, the belt
    -0.99, -0.317, -2.04, // left, the front corner's end, underside
    -0.99, 0.68, -2.04, // left, the front corner's end, the belt
    0.99, -0.317, -2.04, // right, the front corner's end, underside
    0.99, 0.68, -2.04, // right, the front corner's end, the belt
    -0.99, -0.317, 1.88, // left, the rear corner's start, underside
    -0.99, 0.68, 1.88, // left, the rear corner's start, the belt
    0.99, -0.317, 1.88, // right, the rear corner's start, underside
    0.99, 0.68, 1.88, // right, the rear corner's start, the belt
    -0.93, -0.317, 1.96, // left, z 1.96, underside
    -0.93, 0.68, 1.96, // left, z 1.96, the belt
    0.93, -0.317, 1.96, // right, z 1.96, underside
    0.93, 0.68, 1.96, // right, z 1.96, the belt
    -0.87, -0.317, 2.2, // left, z 2.2, underside
    -0.87, 0.68, 2.2, // left, z 2.2, the belt
    0.87, -0.317, 2.2, // right, z 2.2, underside
    0.87, 0.68, 2.2, // right, z 2.2, the belt
    -0.84, -0.317, 2.32, // left, z 2.32, underside
    -0.84, 0.68, 2.32, // left, z 2.32, the belt
    0.84, -0.317, 2.32, // right, z 2.32, underside
    0.84, 0.68, 2.32, // right, z 2.32, the belt
    -0.75, -0.317, 2.4, // left, z 2.4, underside
    -0.75, 0.68, 2.4, // left, z 2.4, the belt
    0.75, -0.317, 2.4, // right, z 2.4, underside
    0.75, 0.68, 2.4, // right, z 2.4, the belt
    -0.45, -0.317, 2.495, // left, the tail, underside
    -0.45, 0.68, 2.495, // left, the tail, the belt
    0.45, -0.317, 2.495, // right, the tail, underside
    0.45, 0.68, 2.495, // right, the tail, the belt
  ],
  // The cabin: the belt up to the roof, narrower up top; its front leaning back as the windscreen, its back
  // within the body's cut corners.
  [
    -0.95, 0.68, -0.931, // left, the windscreen's foot
    0.95, 0.68, -0.931, // right, the windscreen's foot
    -0.95, 0.68, 1.88, // left, the belt, over the rear corner's start
    0.95, 0.68, 1.88, // right, the belt, over the rear corner's start
    -0.78, 0.68, 2.3, // left, the tailgate, the belt
    0.78, 0.68, 2.3, // right, the tailgate, the belt
    -0.65, 1.14, -0.281, // left, the roof's front
    0.65, 1.14, -0.281, // right, the roof's front
    -0.65, 1.14, 2.22, // left, the roof's back
    0.65, 1.14, 2.22, // right, the roof's back
  ],
];
