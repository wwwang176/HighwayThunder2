// Door handles added into a car model's body, in its GLB as it is (no Blender rebuild, which can move the rest of the
// body): short bars on its doors, both sides, in its paint - part of the `body` mesh's paint primitive itself (one draw
// with the body, its paint job's texture: the door's own colour in every livery). The JDM's generated handles were its
// body's own vertices joined into one long ridge (glb_crease.mjs pressed them back into the doors); these stand in
// their place.
//
//   node tools/models/glb_handles.mjs public/models/jdm.glb [--out OUT.glb]
//
// Each handle: a bar `LEN` m along, `HIGH` up, standing `OUT` m out of the door skin (|x| SKIN) and sunk `IN` into it,
// its outer face `BEVEL` m smaller all round (its edges softened), centred at HANDLES' (z along, y up) - where the
// generated handles' bumps were; flat-shaded; every vertex's UV PAINT_UV. Appended to the paint primitive's vertices
// and triangles. Run after glb_crease.mjs and before livery_even.py (which paints the colour LINE_UV reads, and evens
// texels where it sees no triangle still reading them - those these read away from too).
//
// The door's strip there too (STRIP: the triangles wholly on the skin in that band - the generated handles' long thin
// ones, flattened): their UVs were 2 px wide slivers at the edges of the texture's islands, read as grey and dark
// streaks; each gets three vertices of its own (the same place and normal) reading PAINT_UV - flat paint, no texel
// some other part reads changed. A strip triangle facing into the car, wholly over outward ones, is dropped (see
// below). And the shut line between the doors, a thin strip over the skin (SHUT). The rear doors' window sills
// (SILL: the triangles wholly in it - thin faces under the glass whose UVs were slivers across the paint and the black,
// a broken line of paint along the window's foot) on vertices of their own reading TRIM_UV the same way. The rear
// flares' leading edges (FLARE: the faces stepping out of the door ahead of the rear wheels, facing forward - their UVs
// at the texture's very edge, a dark streak down the flare) read PAINT_UV the same way. And the rear door windows'
// front lower corners (PANE: a square of the window, behind the B pillar, whose texture was too streaky to be taken for
// glass - paint, grey streaks in the window) moved to the glass: in the paint made empty, in the glass on vertices of
// their own (the window's normal and UV beside them). The rear side windows' foot (FOOT: the black sill and C pillar
// base blurred into the paint, a stepped grey edge) cut along where the black ends, the black and a band of paint
// beside it each reading their square - a sharp edge in every livery. And the wheel wells' faces reaching into a wheel
// where it shows them (WELLS: in the `wheel_well` primitive, any part of a triangle outboard of the brake disc's face and
// inside the rim's barrel - the front wells' fill, big triangles from the arch's front foot over to its rear one, cut a
// chord across the top of the wheel, a black band over the disc between the spokes) made empty. What it changed is kept
// in `extras.handles` (run again: undone, done again).
import fs from 'fs';

const SKIN = 0.796;
/** A texel plain paint in every livery, 30 px round (worked out over the JDM's six). */
const PAINT_UV = [0.64502, 0.5415];
const STRIP = { x0: 0.785, x1: 0.83, y0: 0.13, y1: 0.215, z0: -0.75, z1: 1.1 };
const SILL = { x0: 0.705, x1: 0.73, y0: 0.305, y1: 0.325, z0: 0.33, z1: 0.77 };
/** The rear flares' leading edges: the triangles wholly in the box reading the texture's left edge (u under `u`), or
 *  facing ahead (their normal's z under `ahead`: the flare's slanted front face too, a dark streak in its texture). */
const FLARE = { x0: 0.74, x1: 0.92, y0: -0.4, y1: 0.1, z0: 0.5, z1: 0.9, u: 0.03, ahead: -0.4 };
/** The rear door windows' front lower corners: the triangles wholly in the box, their middles behind `zMid` (the B
 *  pillar's own rear face, just ahead, kept). */
const PANE = { x0: 0.66, x1: 0.75, y0: 0.3, y1: 0.47, z0: 0.2, z1: 0.36, zMid: 0.24 };
/** The rear side windows' foot: the texture's black sill and C pillar base blurred into the paint across 2-3 texels, a
 *  stepped grey edge (its triangles run on into the paint, no edge of theirs where the black ends). The triangles there
 *  (every vertex at |x| `x0`..`x1`) cut along boxes (z, y: z rearward, y up) on vertices of their own: the black
 *  (from the B pillar's foot to the C pillar's rear edge `pillar`, from the sill's foot `sill` up to the deck's edge
 *  `deck`) reading TRIM_UV; a band `band` wide under it (short of the rear door's shut line, `shut`) and behind the
 *  pillar reading PAINT_UV; the rest of them their own UVs, carried. */
const FOOT = { x0: 0.6, x1: 0.82, front: 0.84, pillar: 1.146, sill: 0.294, deck: 0.3456, band: 0.012, shut: 1.115 };
/** A texel the window mouldings' black (25, 25, 27) in every livery, 30 px round. */
const TRIM_UV = [(540 + 0.5) / 1024, (334 + 0.5) / 1024];
const HANDLES = [
  { z: 0.095, y: 0.172 }, // front door (by its rear edge)
  { z: 0.945, y: 0.172 }, // rear door
];
const LEN = 0.17, HIGH = 0.035, OUT = 0.014, IN = 0.004, BEVEL = 0.006;
// The shut line between the doors, laid over the door (livery_even.py made the texture's broken one plain paint): a
// strip `wide` across, `lift` out of the skin, following it, along these (y, z) points (the generated line's middle,
// measured; both sides), reading LINE_UV - one even colour in each livery (livery_even.py paints it there).
const SHUT = {
  path: [[0.245, 0.242], [0.2, 0.238], [0.14, 0.229], [0.06, 0.226], [-0.03, 0.223], [-0.12, 0.222], [-0.21, 0.226], [-0.305, 0.232]],
  step: 0.01, wide: 0.006, lift: 0.0008, skin: [0.74, 0.87],
};
const LINE_UV = [(184 + 0.5) / 1024, (824 + 0.5) / 1024];
/** The doors' side, one arc bowed out (the user's call: a door's side round outward, not as the file had it - its
 *  handle pockets' lips standing 2 cm out (glb_crease.mjs put them out on the door round them), the band at the
 *  handles pressed flat (|x| SKIN, glb_crease.mjs: a strip standing straight up between a door leaning in under and
 *  over it), a groove and creases slanting from the front handle in the paint's reflection): the vertices there put on
 *  DOOR's arc. Only those the file has (none between the door's foot and the lips: that part stays a flat face). */
const LIPS = { y0: 0.105, y1: 0.135, z0: -0.02, z1: 0.21, x0: 0.815, x1: 0.83 };
const BAND = { y0: 0.14, y1: 0.25, z0: -0.7, z1: 1.1, x0: 0.775, x1: 0.8 };
/** The arc: widest (`widest`: [y, |x|], the door's at its foot), bending in to the shoulder (`to`) - a parabola,
 *  `bend` of the way out from the straight line between them (1: the whole parabola; the user's pick: half - the
 *  faces between the few vertices, flat, sag the less inside it the less it bends). */
const DOOR = { widest: [0.03, 0.827], to: [0.242, 0.78], bend: 0.5 };
/** The door's |x| at height y (DOOR). The handles stand on it too. */
const doorX = (y) => {
  const [y0, x0] = DOOR.widest, [y1, x1] = DOOR.to;
  const d = Math.max(0, Math.min(y, y1) - y0), h = y1 - y0;
  const line = x0 + ((x1 - x0) * d) / h, arc = x0 - ((x0 - x1) / (h * h)) * d * d;
  return line + DOOR.bend * (arc - line) + (y > y1 ? (y - y1) * ((x1 - x0) / h) : 0);
};
/**
 * The moved vertices fitted (least squares, each side) so the door's faces lie on the arc, not only its vertices: the
 * door's surface sampled every `step` m over z and y (`z`, `y`: from..to), each sample on the outermost face there
 * (its corners |x| within `x`), a straight blend of its corners' |x| - the moved ones' unknown. Its faces long and
 * flat between few vertices (none in the door's middle), with every vertex on the arc a face sagged inside it, the
 * door ahead of the front handle 3-5 mm under the handle's (a bump round the handle); fitted, the door's ends stand
 * out a little, its middle on the arc, no part of it standing proud of the rest. Each vertex held to the arc by
 * `hold` (one the samples don't reach stays on it). Not under the handles' bars (HANDLES, a margin `clear`).
 */
const FIT = { z: [-0.62, 0.78], y: [0.05, 0.23], step: 0.01, x: [0.74, 0.87], hold: 0.02, clear: 0.01 };
const lipX = doorX;
/** The wheels' ground (the file's: its origin 0.55 m up) and how finely each well triangle is sampled (per edge). */
const WELLS = { ground: -0.55, samples: 12 };

const args = process.argv.slice(2);
const src = args[0];
const out = args.includes('--out') ? args[args.indexOf('--out') + 1] : src;

const buf = fs.readFileSync(src);
const jlen = buf.readUInt32LE(12);
const json = JSON.parse(buf.slice(20, 20 + jlen).toString());
const binLen = buf.readUInt32LE(20 + jlen);
const bin = buf.slice(28 + jlen, 28 + jlen + binLen);
const { accessors: accs, bufferViews: views } = json;

const read = (i) => {
  const a = accs[i], v = views[a.bufferView];
  const n = { SCALAR: 1, VEC2: 2, VEC3: 3 }[a.type];
  const T = { 5126: Float32Array, 5125: Uint32Array, 5123: Uint16Array, 5121: Uint8Array }[a.componentType];
  if (v.byteStride && v.byteStride !== n * T.BYTES_PER_ELEMENT) throw new Error('interleaved attributes: not handled');
  const off = (v.byteOffset || 0) + (a.byteOffset || 0);
  return Array.from(new T(bin.buffer.slice(bin.byteOffset + off, bin.byteOffset + off + a.count * n * T.BYTES_PER_ELEMENT)));
};

const body = json.meshes[json.nodes.find((n) => n.name === 'body').mesh];
const prim = body.primitives.find((p) => json.materials[p.material].name === 'paint');
const glassPrim = body.primitives.find((p) => json.materials[p.material].name === 'glass');
const attrs = ['POSITION', 'NORMAL', 'TEXCOORD_0'];
for (const p of [prim, glassPrim]) {
  for (const k of [...attrs.map((a) => p.attributes[a]), p.indices]) {
    if (accs.filter((a) => a.bufferView === accs[k].bufferView).length !== 1) throw new Error('a shared buffer view: not handled');
  }
}
let pos = read(prim.attributes.POSITION), nor = read(prim.attributes.NORMAL), uv = read(prim.attributes.TEXCOORD_0), idx = read(prim.indices);
// (run again: what it did before undone first - the strip's triangles back on their own vertices, the added ones gone)
const had = prim.extras?.handles;
if (had) {
  for (const [t, a, b, c] of had.strip) { idx[t] = a; idx[t + 1] = b; idx[t + 2] = c; }
  pos = pos.slice(0, had.vertices[0] * 3); nor = nor.slice(0, had.vertices[0] * 3); uv = uv.slice(0, had.vertices[0] * 2);
  idx = idx.slice(0, had.indices[0]);
  for (const [k, x, y, z] of had.moved ?? []) { pos[k * 3] = x; pos[k * 3 + 1] = y; pos[k * 3 + 2] = z; }
}
const base = pos.length / 3;
// The doors' lips (LIPS) and band (BAND) on the arc (DOOR), both sides (before anything copies their places).
const moved = [];
for (let k = 0; k < base; k++) {
  const x = pos[k * 3], y = pos[k * 3 + 1], z = pos[k * 3 + 2], ax = Math.abs(x);
  if (y < LIPS.y0 || y > LIPS.y1 || z < LIPS.z0 || z > LIPS.z1 || ax < LIPS.x0 || ax > LIPS.x1) continue;
  moved.push([k, x, y, z]);
  pos[k * 3] = Math.sign(x) * lipX(y);
}

let banded = 0;
for (let k = 0; k < base; k++) {
  const x = pos[k * 3], y = pos[k * 3 + 1], z = pos[k * 3 + 2], ax = Math.abs(x);
  if (y < BAND.y0 || y > BAND.y1 || z < BAND.z0 || z > BAND.z1 || ax < BAND.x0 || ax > BAND.x1) continue;
  moved.push([k, x, y, z]);
  pos[k * 3] = Math.sign(x) * doorX(y);
  banded++;
}
let fitRms = [0, 0];
for (const side of [-1, 1]) {
  const at = (k) => [0, 1, 2].map((c) => Math.round(pos[k * 3 + c] * 1e5)).join();
  const groups = new Map();
  for (const [k] of moved) if (Math.sign(pos[k * 3]) === side) {
    const g = groups.get(at(k)) ?? groups.set(at(k), { ids: [], y: pos[k * 3 + 1], n: groups.size }).get(at(k));
    g.ids.push(k);
  }
  const unknownOf = new Map();
  for (const g of groups.values()) for (const k of g.ids) unknownOf.set(k, g.n);
  const n = groups.size;
  const tris = [];
  for (let t = 0; t < idx.length; t += 3) {
    const v = [idx[t], idx[t + 1], idx[t + 2]];
    if (v.some((k) => Math.sign(pos[k * 3]) !== side || Math.abs(pos[k * 3]) < FIT.x[0] || Math.abs(pos[k * 3]) > FIT.x[1])) continue;
    tris.push(v);
  }
  const AtA = Array.from({ length: n }, () => new Float64Array(n)), Atb = new Float64Array(n);
  let rows = 0;
  const sample = (y, z) => {
    let best = null;
    for (const v of tris) {
      const p = v.map((k) => [Math.abs(pos[k * 3]), pos[k * 3 + 1], pos[k * 3 + 2]]);
      const d = (p[1][2] - p[0][2]) * (p[2][1] - p[0][1]) - (p[2][2] - p[0][2]) * (p[1][1] - p[0][1]);
      if (Math.abs(d) < 1e-12) continue;
      const b1 = ((z - p[0][2]) * (p[2][1] - p[0][1]) - (p[2][2] - p[0][2]) * (y - p[0][1])) / d;
      const b2 = ((p[1][2] - p[0][2]) * (y - p[0][1]) - (z - p[0][2]) * (p[1][1] - p[0][1])) / d;
      const w = [1 - b1 - b2, b1, b2];
      if (w.some((c) => c < -1e-9)) continue;
      const x = w.reduce((s, c, i) => s + c * p[i][0], 0);
      if (!best || x > best.x) best = { x, w, v };
    }
    return best;
  };
  const under = (y, z) => HANDLES.some((h) => Math.abs(z - h.z) < LEN / 2 + FIT.clear && Math.abs(y - h.y) < HIGH / 2 + FIT.clear);
  const samples = [];
  for (let z = FIT.z[0]; z <= FIT.z[1] + 1e-9; z += FIT.step) for (let y = FIT.y[0]; y <= FIT.y[1] + 1e-9; y += FIT.step) {
    if (under(y, z)) continue;
    const s = sample(y, z);
    if (!s) continue;
    // a row: sum over corners of w * |x| = doorX(y)
    const coef = new Map();
    let rhs = doorX(y);
    s.v.forEach((k, i) => {
      const u = unknownOf.get(k);
      if (u === undefined) rhs -= s.w[i] * Math.abs(pos[k * 3]);
      else coef.set(u, (coef.get(u) ?? 0) + s.w[i]);
    });
    samples.push({ y, z });
    for (const [i, a] of coef) { Atb[i] += a * rhs; for (const [j, c] of coef) AtA[i][j] += a * c; }
    rows++;
  }
  for (const g of groups.values()) { AtA[g.n][g.n] += FIT.hold; Atb[g.n] += FIT.hold * doorX(g.y); }
  // Gaussian elimination (symmetric positive definite)
  const M = AtA.map((row, i) => [...row, Atb[i]]);
  for (let c = 0; c < n; c++) {
    let piv = c;
    for (let r2 = c + 1; r2 < n; r2++) if (Math.abs(M[r2][c]) > Math.abs(M[piv][c])) piv = r2;
    [M[c], M[piv]] = [M[piv], M[c]];
    for (let r2 = 0; r2 < n; r2++) if (r2 !== c) { const f = M[r2][c] / M[c][c]; for (let k2 = c; k2 <= n; k2++) M[r2][k2] -= f * M[c][k2]; }
  }
  for (const g of groups.values()) { const x = M[g.n][n] / M[g.n][g.n]; for (const k of g.ids) pos[k * 3] = side * x; }
  let ss = 0;
  for (const { y, z } of samples) { const s = sample(y, z); ss += (s.x - doorX(y)) ** 2; }
  fitRms[side > 0 ? 1 : 0] = Math.sqrt(ss / samples.length);
}
let gPos = read(glassPrim.attributes.POSITION), gNor = read(glassPrim.attributes.NORMAL), gUv = read(glassPrim.attributes.TEXCOORD_0);
let gIdx = read(glassPrim.indices);
const gHad = glassPrim.extras?.handles;
if (gHad) {
  gPos = gPos.slice(0, gHad.vertices[0] * 3); gNor = gNor.slice(0, gHad.vertices[0] * 3); gUv = gUv.slice(0, gHad.vertices[0] * 2);
  gIdx = gIdx.slice(0, gHad.indices[0]);
}
const gBase = gPos.length / 3, gIdxBase = gIdx.length;

// The wheel wells (WELLS): the wheel's own parts give where they show - outboard of the disc's face (its brake part's
// outer x), out to the tyre's, inside the rim's barrel (its rim part's radius); the wheels at the wheel's extras.
const wellPrim = body.primitives.find((p) => json.materials[p.material].name === 'wheel_well');
const wIdx = read(wellPrim.indices);
for (const [t, a, b, c] of wellPrim.extras?.handles?.dropped ?? []) { wIdx[t] = a; wIdx[t + 1] = b; wIdx[t + 2] = c; }
const wheelNode = json.nodes.find((n) => n.name === 'wheel');
const partBox = (m) => accs[json.meshes[wheelNode.mesh].primitives.find((p) => json.materials[p.material].name === m).attributes.POSITION];
const wh = wheelNode.extras;
const shows = { x0: wh.x + partBox('wheel_brake').max[0], x1: wh.x + partBox('tyre').max[0], r: partBox('wheel_rim').max[1] };
const axles = [wh.front, wh.rear].map((along) => [WELLS.ground + wh.r, -along]); // (y, z: the nose is -z)
const wPos = read(wellPrim.attributes.POSITION);
const dropped = [];
for (let t = 0; t < wIdx.length; t += 3) {
  const v = [0, 1, 2].map((c) => [0, 1, 2].map((k) => wPos[wIdx[t + c] * 3 + k]));
  const N = WELLS.samples;
  let into = false;
  for (let i = 0; i <= N && !into; i++) {
    for (let j = 0; j <= N - i && !into; j++) {
      const q = [0, 1, 2].map((k) => v[0][k] * (1 - (i + j) / N) + v[1][k] * (i / N) + v[2][k] * (j / N));
      const x = Math.abs(q[0]);
      if (x < shows.x0 || x > shows.x1) continue;
      into = axles.some(([y, z]) => Math.hypot(q[1] - y, q[2] - z) < shows.r);
    }
  }
  if (!into) continue;
  dropped.push([t, wIdx[t], wIdx[t + 1], wIdx[t + 2]]);
  wIdx[t + 1] = wIdx[t + 2] = wIdx[t];
}

// The strip: each triangle wholly on the skin in STRIP, on three vertices of its own reading PAINT_UV.
const inBox = (k, b) => {
  const x = Math.abs(pos[k * 3]), y = pos[k * 3 + 1], z = pos[k * 3 + 2];
  return x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1 && z >= b.z0 && z <= b.z1;
};
const onStrip = (k) => inBox(k, STRIP);
// (a strip triangle facing into the car: a fold of the generated handles' pockets, lying flat on the door now over the
// outward skin there - the paint's two-sided, so drawn dark with its normal turned in, fighting the door for depth: a
// dark slant above the rear handle. Dropped (made empty) where outward strip triangles cover it all.)
const P = (k) => [pos[k * 3], pos[k * 3 + 1], pos[k * 3 + 2]];
const faceX = (t) => {
  const [a, b, c] = [0, 1, 2].map((i) => P(idx[t + i]));
  return (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]);
};
const stripTris = [];
for (let t = 0; t < idx.length; t += 3) if ([0, 1, 2].every((c) => onStrip(idx[t + c]))) stripTris.push(t);
const inTri = (p, t) => {
  const [a, b, c] = [0, 1, 2].map((i) => P(idx[t + i]));
  const s = (u, w) => (w[2] - u[2]) * (p[1] - u[1]) - (w[1] - u[1]) * (p[2] - u[2]);
  const d = [s(a, b), s(b, c), s(c, a)];
  return d.every((x) => x >= -1e-9) || d.every((x) => x <= 1e-9);
};
const inward = new Set();
for (const t of stripTris) {
  const side = Math.sign(pos[idx[t] * 3]);
  if (faceX(t) * side >= 0) continue;
  const [a, b, c] = [0, 1, 2].map((i) => P(idx[t + i]));
  const m = [0, 1, 2].map((k) => (a[k] + b[k] + c[k]) / 3);
  const samples = [m, ...[a, b, c].map((v) => v.map((x, k) => x + (m[k] - x) * 0.1))];
  const outward = stripTris.filter((o) => o !== t && Math.sign(pos[idx[o] * 3]) === side && faceX(o) * side > 0);
  if (samples.every((p) => outward.some((o) => inTri(p, o)))) inward.add(t);
  else console.warn(`a strip triangle facing in at z ${m[2].toFixed(3)} y ${m[1].toFixed(3)} not covered: kept`);
}
const strip = [];
// A triangle of the moved (lips, band) wound into the car - the old pocket's folds: on the arc now, no other face over
// it, the paint drawn by its front faces only showed the shell's dark inside there (a black notch by the front handle) -
// turned to face out.
const movedSet = new Set(moved.map(([k]) => k));
const onStripT = new Set(stripTris); // (the strip's own, those facing in dropped: left to it)
let flipped = 0;
for (let t = 0; t < idx.length; t += 3) {
  if (onStripT.has(t) || ![0, 1, 2].every((c) => movedSet.has(idx[t + c]))) continue;
  const fx = faceX(t);
  if (Math.abs(fx) < 1e-9 || fx * Math.sign(pos[idx[t] * 3]) > 0) continue;
  strip.push([t, idx[t], idx[t + 1], idx[t + 2]]);
  [idx[t + 1], idx[t + 2]] = [idx[t + 2], idx[t + 1]];
  flipped++;
}
for (const t of stripTris) {
  strip.push([t, idx[t], idx[t + 1], idx[t + 2]]);
  if (inward.has(t)) { idx[t + 1] = idx[t + 2] = idx[t]; continue; }
  for (let c = 0; c < 3; c++) {
    const k = idx[t + c];
    pos.push(pos[k * 3], pos[k * 3 + 1], pos[k * 3 + 2]);
    nor.push(nor[k * 3], nor[k * 3 + 1], nor[k * 3 + 2]);
    uv.push(...PAINT_UV);
    idx[t + c] = pos.length / 3 - 1;
  }
}
// The rear windows' sills, the same way, reading TRIM_UV.
let sills = 0;
for (let t = 0; t < idx.length; t += 3) {
  if (![0, 1, 2].every((c) => inBox(idx[t + c], SILL))) continue;
  strip.push([t, idx[t], idx[t + 1], idx[t + 2]]);
  for (let c = 0; c < 3; c++) {
    const k = idx[t + c];
    pos.push(pos[k * 3], pos[k * 3 + 1], pos[k * 3 + 2]);
    nor.push(nor[k * 3], nor[k * 3 + 1], nor[k * 3 + 2]);
    uv.push(...TRIM_UV);
    idx[t + c] = pos.length / 3 - 1;
  }
  sills++;
}
const done = new Set(strip.map(([t]) => t));
const normalOf = (t) => {
  const [a, b, c] = [0, 1, 2].map((i) => P(idx[t + i]));
  const e = [0, 1, 2].map((k) => b[k] - a[k]), f = [0, 1, 2].map((k) => c[k] - a[k]);
  const n = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]], l = Math.hypot(...n) || 1;
  return n.map((v) => v / l);
};
// The rear flares' leading edges, the same way, reading PAINT_UV.
let flares = 0;
for (let t = 0; t < idx.length; t += 3) {
  if (done.has(t) || ![0, 1, 2].every((c) => inBox(idx[t + c], FLARE))) continue;
  if (![0, 1, 2].every((c) => uv[idx[t + c] * 2] < FLARE.u) && normalOf(t)[2] >= FLARE.ahead) continue;
  strip.push([t, idx[t], idx[t + 1], idx[t + 2]]);
  for (let c = 0; c < 3; c++) {
    const k = idx[t + c];
    pos.push(pos[k * 3], pos[k * 3 + 1], pos[k * 3 + 2]);
    nor.push(nor[k * 3], nor[k * 3 + 1], nor[k * 3 + 2]);
    uv.push(...PAINT_UV);
    idx[t + c] = pos.length / 3 - 1;
  }
  done.add(t);
  flares++;
}
// The rear door windows' front lower corners into the glass: each vertex the normal and UV of the glass's nearest on
// its side (the window beside it).
const nearestGlass = (p) => {
  let best = -1, d = Infinity;
  for (let k = 0; k < gBase; k++) {
    if (Math.sign(gPos[k * 3]) !== Math.sign(p[0])) continue;
    const e = Math.hypot(gPos[k * 3] - p[0], gPos[k * 3 + 1] - p[1], gPos[k * 3 + 2] - p[2]);
    if (e < d) { d = e; best = k; }
  }
  return best;
};
let panes = 0;
for (let t = 0; t < idx.length; t += 3) {
  if (done.has(t) || ![0, 1, 2].every((c) => inBox(idx[t + c], PANE))) continue;
  const v = [0, 1, 2].map((i) => P(idx[t + i]));
  if ((v[0][2] + v[1][2] + v[2][2]) / 3 < PANE.zMid) continue;
  strip.push([t, idx[t], idx[t + 1], idx[t + 2]]);
  for (const p of v) {
    const g = nearestGlass(p);
    gPos.push(...p);
    gNor.push(gNor[g * 3], gNor[g * 3 + 1], gNor[g * 3 + 2]);
    gUv.push(gUv[g * 2], gUv[g * 2 + 1]);
  }
  const k = gPos.length / 3 - 3;
  gIdx.push(k, k + 1, k + 2);
  idx[t + 1] = idx[t + 2] = idx[t];
  done.add(t);
  panes++;
}
// The rear side windows' foot cut along FOOT's boxes: each triangle reaching into one made empty, its pieces (each
// box's part, and what's outside them all) triangles of their own - added after the rest (`cut`, below).
const f32 = Math.fround;
const footBoxes = [
  { z: [f32(FOOT.front), f32(FOOT.pillar)], y: [f32(FOOT.sill), f32(FOOT.deck)], uv: TRIM_UV },
  { z: [f32(FOOT.front), f32(FOOT.shut)], y: [f32(FOOT.sill - FOOT.band), f32(FOOT.sill)], uv: PAINT_UV },
  { z: [f32(FOOT.pillar), f32(FOOT.pillar + FOOT.band)], y: [f32(FOOT.sill - FOOT.band), f32(FOOT.deck)], uv: PAINT_UV },
];
const vert = (k) => ({ p: P(k), n: [nor[k * 3], nor[k * 3 + 1], nor[k * 3 + 2]], uv: [uv[k * 2], uv[k * 2 + 1]] });
const lerpV = (a, b, s) => ({ p: a.p.map((v, i) => v + (b.p[i] - v) * s), n: a.n.map((v, i) => v + (b.n[i] - v) * s), uv: a.uv.map((v, i) => v + (b.uv[i] - v) * s) });
/** The part of a convex polygon on one side of a plane across axis k (1: y, 2: z) at `at`: `above` p[k] >= at, else <=. */
const half = (poly, k, at, above) => {
  const keep = (v) => (above ? v.p[k] >= at : v.p[k] <= at);
  const out = [];
  poly.forEach((v, i) => {
    const q = poly[(i + poly.length - 1) % poly.length];
    if (keep(v) !== keep(q)) out.push(lerpV(q, v, (at - q.p[k]) / (v.p[k] - q.p[k])));
    if (keep(v)) out.push(v);
  });
  return out;
};
const polyArea = (poly) => {
  let s = [0, 0, 0];
  for (let i = 1; i + 1 < poly.length; i++) {
    const a = poly[0].p, b = poly[i].p, c = poly[i + 1].p;
    const e = [0, 1, 2].map((k) => b[k] - a[k]), f = [0, 1, 2].map((k) => c[k] - a[k]);
    s = [s[0] + e[1] * f[2] - e[2] * f[1], s[1] + e[2] * f[0] - e[0] * f[2], s[2] + e[0] * f[1] - e[1] * f[0]];
  }
  return Math.hypot(...s) / 2;
};
const cut = [];
let footCut = 0;
for (let t = 0; t < idx.length; t += 3) {
  if (done.has(t) || (idx[t + 1] === idx[t] && idx[t + 2] === idx[t])) continue;
  const v = [0, 1, 2].map((i) => vert(idx[t + i]));
  if (!v.every((q) => Math.abs(q.p[0]) >= FOOT.x0 && Math.abs(q.p[0]) <= FOOT.x1)) continue;
  let rest = [v];
  const pieces = [];
  for (const b of footBoxes) {
    const next = [];
    for (const r of rest) {
      const zIn = half(half(r, 2, b.z[0], true), 2, b.z[1], false);
      const inside = half(half(zIn, 1, b.y[0], true), 1, b.y[1], false);
      if (inside.length < 3 || polyArea(inside) < 1e-10) { next.push(r); continue; }
      pieces.push({ poly: inside, uv: b.uv });
      next.push(half(r, 2, b.z[0], false), half(r, 2, b.z[1], true), half(zIn, 1, b.y[0], false), half(zIn, 1, b.y[1], true));
    }
    rest = next.filter((r) => r.length >= 3 && polyArea(r) >= 1e-10);
  }
  if (!pieces.length) continue;
  for (const r of rest) pieces.push({ poly: r, uv: null });
  strip.push([t, idx[t], idx[t + 1], idx[t + 2]]);
  idx[t + 1] = idx[t + 2] = idx[t];
  done.add(t);
  cut.push(...pieces);
  footCut++;
}

// The bars' faces (flat shaded: four vertices a face), both sides.
const quad = (a, b, c, d, n, t) => {
  const k = pos.length / 3;
  for (const v of [a, b, c, d]) { pos.push(...v); nor.push(...n); uv.push(...t); }
  idx.push(k, k + 1, k + 2, k, k + 2, k + 3);
};
const cross = (a, b, c) => {
  const e = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], f = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  return [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]];
};
const idxBase = idx.length;
let cutTris = 0;
for (const { poly, uv: at } of cut) {
  const k = pos.length / 3;
  for (const q of poly) {
    const l = Math.hypot(...q.n) || 1;
    pos.push(...q.p);
    nor.push(...q.n.map((c) => c / l));
    uv.push(...(at || q.uv));
  }
  for (let i = 1; i + 1 < poly.length; i++) { idx.push(k, k + i, k + i + 1); cutTris++; }
}

// The shut line: the door skin under each point (the outermost triangle facing out there, seen from the side), its
// place and normal there.
const skinAt = (side, y, z) => {
  let best = null;
  for (let t = 0; t < idxBase; t += 3) {
    const k = [idx[t], idx[t + 1], idx[t + 2]];
    if (k[1] === k[0] && k[2] === k[0]) continue;
    const p = k.map(P);
    if (p.some((v) => Math.sign(v[0]) !== side || Math.abs(v[0]) < SHUT.skin[0] || Math.abs(v[0]) > SHUT.skin[1])) continue;
    if (faceX(t) * side <= 0) continue;
    const d = (p[1][2] - p[0][2]) * (p[2][1] - p[0][1]) - (p[2][2] - p[0][2]) * (p[1][1] - p[0][1]);
    if (!d) continue;
    const b1 = ((z - p[0][2]) * (p[2][1] - p[0][1]) - (p[2][2] - p[0][2]) * (y - p[0][1])) / d;
    const b2 = ((p[1][2] - p[0][2]) * (y - p[0][1]) - (z - p[0][2]) * (p[1][1] - p[0][1])) / d;
    const b0 = 1 - b1 - b2;
    if (b0 < -1e-6 || b1 < -1e-6 || b2 < -1e-6) continue;
    const w = [b0, b1, b2];
    const x = w.reduce((s, c, i) => s + c * p[i][0], 0);
    if (best && Math.abs(x) <= Math.abs(best.x)) continue;
    const n = [0, 1, 2].map((c) => w.reduce((s, wi, i) => s + wi * nor[k[i] * 3 + c], 0));
    const l = Math.hypot(...n);
    best = { x, n: n.map((c) => c / l) };
  }
  return best;
};
const zAt = (y) => {
  const p = SHUT.path;
  for (let i = 1; i < p.length; i++) if (y >= p[i][0] - 1e-9) return p[i][1] + ((y - p[i][0]) / (p[i - 1][0] - p[i][0])) * (p[i - 1][1] - p[i][1]);
  return p[p.length - 1][1];
};
let shutQuads = 0;
for (const side of [-1, 1]) {
  const rows = [];
  for (let y = SHUT.path[0][0]; y >= SHUT.path[SHUT.path.length - 1][0] - 1e-9; y -= SHUT.step) {
    const z = zAt(y);
    const row = [z - SHUT.wide / 2, z + SHUT.wide / 2].map((zz) => {
      const s = skinAt(side, y, zz);
      if (!s) throw new Error(`no door skin under the shut line at side ${side} y ${y.toFixed(3)} z ${zz.toFixed(3)}`);
      return { p: [s.x + s.n[0] * SHUT.lift, y + s.n[1] * SHUT.lift, zz + s.n[2] * SHUT.lift], n: s.n };
    });
    rows.push(row);
  }
  for (let i = 1; i < rows.length; i++) {
    const [a, b] = rows[i - 1], [c, d] = rows[i];
    const k = pos.length / 3;
    for (const v of [a, b, d, c]) { pos.push(...v.p); nor.push(...v.n); uv.push(...LINE_UV); }
    // wound to face out of the car
    const fx = (q, r, s) => (r.p[1] - q.p[1]) * (s.p[2] - q.p[2]) - (r.p[2] - q.p[2]) * (s.p[1] - q.p[1]);
    idx.push(...(fx(a, b, d) * side > 0 ? [k, k + 1, k + 2, k, k + 2, k + 3] : [k, k + 2, k + 1, k, k + 3, k + 2]));
    shutQuads++;
  }
}

for (const side of [-1, 1]) {
  for (const h of HANDLES) {
    const t = PAINT_UV;
    // (sunk IN under the door at its top, where the door has leant in furthest; OUT out of it at its middle)
    const xi = (doorX(h.y + HIGH / 2) - IN) * side, xo = (doorX(h.y) + OUT) * side;
    const z0 = h.z - LEN / 2, z1 = h.z + LEN / 2, y0 = h.y - HIGH / 2, y1 = h.y + HIGH / 2, b = BEVEL;
    const inner = [[z0, y0], [z1, y0], [z1, y1], [z0, y1]].map(([z, y]) => [xi, y, z]);
    const outer = [[z0 + b, y0 + b], [z1 - b, y0 + b], [z1 - b, y1 - b], [z0 + b, y1 - b]].map(([z, y]) => [xo, y, z]);
    // its outer face, counter-clockwise seen from outside
    quad(...(cross(...outer.slice(0, 3))[0] * side > 0 ? outer : [outer[0], outer[3], outer[2], outer[1]]), [side, 0, 0], t);
    // its four slanted sides, each wound to face out of the bar
    for (const [p, q] of [[0, 1], [1, 2], [2, 3], [3, 0]]) {
      const a = inner[p], bq = inner[q], c = outer[q], d = outer[p];
      let n = cross(a, bq, d);
      const mid = [(a[0] + c[0]) / 2 - xi, (a[1] + c[1]) / 2 - h.y, (a[2] + c[2]) / 2 - h.z];
      const flip = n[0] * mid[0] + n[1] * mid[1] + n[2] * mid[2] < 0;
      const l = Math.hypot(...n);
      n = n.map((v) => (flip ? -v : v) / l);
      quad(...(flip ? [a, d, c, bq] : [a, bq, c, d]), n, t);
    }
  }
}
prim.extras = { ...(prim.extras || {}), handles: { vertices: [base, pos.length / 3 - base], indices: [idxBase, idx.length - idxBase], strip, moved } };
glassPrim.extras = { ...(glassPrim.extras || {}), handles: { vertices: [gBase, gPos.length / 3 - gBase], indices: [gIdxBase, gIdx.length - gIdxBase] } };
wellPrim.extras = { ...(wellPrim.extras || {}), handles: { dropped } };

// The binary chunk again, view by view: the paint primitive's four with their new contents, the rest as they were.
const fresh = new Map();
const put = (accessor, data) => {
  const a = accs[accessor];
  a.count = data.length / ({ SCALAR: 1, VEC2: 2, VEC3: 3 }[a.type]);
  fresh.set(a.bufferView, data);
};
for (const [p, ps, ns, us, is] of [[prim, pos, nor, uv, idx], [glassPrim, gPos, gNor, gUv, gIdx]]) {
  put(p.attributes.POSITION, new Float32Array(ps));
  put(p.attributes.NORMAL, new Float32Array(ns));
  put(p.attributes.TEXCOORD_0, new Float32Array(us));
  const ia = accs[p.indices];
  if (ia.componentType === 5121 || (ia.componentType === 5123 && ps.length / 3 > 65535)) ia.componentType = 5125;
  put(p.indices, ia.componentType === 5125 ? new Uint32Array(is) : new Uint16Array(is));
  const pa = accs[p.attributes.POSITION];
  pa.min = [0, 1, 2].map((k) => Math.min(...ps.filter((_, i) => i % 3 === k)));
  pa.max = [0, 1, 2].map((k) => Math.max(...ps.filter((_, i) => i % 3 === k)));
}
{
  const ia = accs[wellPrim.indices];
  if (accs.filter((a) => a.bufferView === ia.bufferView).length !== 1) throw new Error('a shared buffer view: not handled');
  put(wellPrim.indices, ia.componentType === 5125 ? new Uint32Array(wIdx) : ia.componentType === 5123 ? new Uint16Array(wIdx) : new Uint8Array(wIdx));
}
const parts = [];
let at = 0;
views.forEach((v, i) => {
  const data = fresh.has(i) ? Buffer.from(fresh.get(i).buffer) : bin.slice(v.byteOffset || 0, (v.byteOffset || 0) + v.byteLength);
  v.byteOffset = at;
  v.byteLength = data.length;
  parts.push(data);
  at += data.length;
  const pad = (4 - (at % 4)) % 4;
  if (pad) { parts.push(Buffer.alloc(pad)); at += pad; }
});
const newBin = Buffer.concat(parts);
json.buffers[0].byteLength = newBin.length;

let text = JSON.stringify(json);
while (text.length % 4) text += ' ';
const jsonChunk = Buffer.from(text);
const head = Buffer.alloc(12), jh = Buffer.alloc(8), bh = Buffer.alloc(8);
head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(12 + 8 + jsonChunk.length + 8 + newBin.length, 8);
jh.writeUInt32LE(jsonChunk.length, 0); jh.writeUInt32LE(0x4e4f534a, 4);
bh.writeUInt32LE(newBin.length, 0); bh.writeUInt32LE(0x004e4942, 4);
fs.writeFileSync(out, Buffer.concat([head, jh, jsonChunk, bh, newBin]));
console.log(`${moved.length - banded} lip and ${banded} band vertices on the doors' arc (fitted: faces off it by ${fitRms.map((v) => (v * 1000).toFixed(2)).join(' / ')} mm rms), ${flipped} of their triangles turned to face out; ${strip.length - flipped - sills - flares - panes - footCut - inward.size} strip triangles on plain paint, ${inward.size} facing in dropped; ${sills} window sill triangles on the trim's black; ${flares} flare edge triangles on plain paint; ${panes} window corner triangles into the glass; ${footCut} triangles at the rear side windows' foot cut into ${cutTris}; ${HANDLES.length * 2} handles and the shut lines (${shutQuads} quads) in the paint: ${(idx.length - idxBase) / 3} triangles; ${pos.length / 3 - base} vertices added; ${dropped.length} wheel well triangles inside the wheels dropped -> ${out}`);
