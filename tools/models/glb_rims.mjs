// The player cars' rims and brake discs as they look in the game, set in a GLB as it is (its JSON only: no rebuild -
// a Blender rebuild can move the body's vertices, see docs/car-models.md). Run after a car's rebuild; again changes
// nothing.
//
//   node tools/models/glb_rims.mjs public/models/supercar.glb public/models/muscle-car.glb public/models/jdm.glb
//
// The rims as built (tools/models/rims) were dark and rough, the discs matt: by night they reflected next to nothing
// of the car's map - metal reflects in its own colour, and a dark one only darker. Here: brighter, smoother, and each
// material's `reflect` (the glTF material's extras; render/plainParts reflectShare) taking more of the map than the
// paint does. Colours linear. The lugs left as built.
import fs from 'fs';
import path from 'path';

/** A car's file name -> its materials: [colour (linear), metalness, roughness, reflect]. */
const DISC = [[0.6, 0.61, 0.64], 0.75, 0.12, 2.5];
const RIMS = {
  // thin-10: black spokes, a polished lip
  supercar: {
    wheel_lip: [[0.32, 0.32, 0.34], 0.9, 0.15, 2.5],
    wheel_spoke: [[0.014, 0.014, 0.016], 0.6, 0.2, 2.5],
    wheel_hub: [[0.014, 0.014, 0.016], 0.6, 0.2, 2.5],
    wheel_rim: [[0.004, 0.004, 0.004], 0.5, 0.35, 2.5],
    wheel_brake: DISC,
  },
  // bold-5: silver spokes, a chrome lip
  'muscle-car': {
    wheel_lip: [[0.69, 0.69, 0.75], 0.95, 0.1, 2.5],
    wheel_spoke: [[0.26, 0.26, 0.32], 0.8, 0.18, 2.5],
    wheel_hub: [[0.26, 0.26, 0.32], 0.8, 0.18, 2.5],
    wheel_rim: [[0.05, 0.05, 0.06], 0.7, 0.3, 2.5],
    wheel_brake: DISC,
  },
  // bronze-10: bronze spokes and lip
  jdm: {
    wheel_lip: [[0.45, 0.15, 0.022], 0.85, 0.15, 2.5],
    wheel_spoke: [[0.21, 0.073, 0.013], 0.8, 0.2, 2.5],
    wheel_hub: [[0.21, 0.073, 0.013], 0.8, 0.2, 2.5],
    wheel_rim: [[0.013, 0.006, 0.0024], 0.6, 0.35, 2.5],
    wheel_brake: DISC,
  },
};

for (const file of process.argv.slice(2)) {
  const car = path.basename(file, '.glb');
  const want = RIMS[car];
  if (!want) throw new Error(`${file}: no rims for "${car}" (${Object.keys(RIMS).join(', ')})`);
  const b = fs.readFileSync(file);
  if (b.readUInt32LE(0) !== 0x46546c67 || b.readUInt32LE(16) !== 0x4e4f534a) throw new Error(`${file}: not a GLB with its JSON first`);
  const jsonLen = b.readUInt32LE(12);
  const j = JSON.parse(b.subarray(20, 20 + jsonLen).toString('utf8'));
  const rest = b.subarray(20 + jsonLen);
  const set = [];
  for (const m of j.materials ?? []) {
    const w = want[m.name];
    if (!w) continue;
    const [colour, metal, rough, reflect] = w;
    m.pbrMetallicRoughness = { ...(m.pbrMetallicRoughness ?? {}), baseColorFactor: [...colour, 1], metallicFactor: metal, roughnessFactor: rough };
    m.extras = { ...(m.extras ?? {}), reflect };
    set.push(m.name);
  }
  const missing = Object.keys(want).filter((n) => !set.includes(n));
  if (missing.length) throw new Error(`${file}: no ${missing.join(', ')} material`);
  let s = Buffer.from(JSON.stringify(j), 'utf8');
  s = Buffer.concat([s, Buffer.alloc((4 - (s.length % 4)) % 4, 0x20)]); // (a chunk is padded to 4 bytes with spaces)
  const head = Buffer.alloc(20);
  head.writeUInt32LE(0x46546c67, 0);
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(20 + s.length + rest.length, 8);
  head.writeUInt32LE(s.length, 12);
  head.writeUInt32LE(0x4e4f534a, 16);
  fs.writeFileSync(file, Buffer.concat([head, s, rest]));
  console.log(`${file}: ${set.join(', ')}`);
}
