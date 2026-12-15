// Door mirrors added into a car model's body, in its GLB as it is (no Blender rebuild, which can move the rest of the
// body): one each side on the window sill by the side window's front corner - a stalk out of the sill, a rounded
// housing in the paint (part of the `body` mesh's paint primitive: one draw with the body, its paint job's colour in
// every livery), the mirror's face in the glass primitive, set into the housing's rear.
//
//   node tools/models/glb_mirrors.mjs public/models/muscle-car.glb [--out OUT.glb]
//
// Measures in the file's space (nose toward -Z, y up, the right side; the left mirrored). What it added is kept in
// `extras.mirrors` (run again: undone, done again).
import fs from 'fs';

/** A texel plain paint in every livery, 15 px round (the muscle car's six). */
const PAINT_UV = [16.5 / 1024, 672.5 / 1024];
/**
 * The housing: a rounded rectangle across (x out, y up; `w` by `h`, corners `r`, `seg` steps each) at `centre`,
 * `deep` m along z; its front (toward the nose) domed - the outline drawn in to `dome` of its size over its front
 * `domeLen` m. Its rear face a rim `rim` wide round the mirror's face, `recess` m into the housing.
 */
const HOUSING = { centre: [0.905, 0.425, -0.43], w: 0.17, h: 0.095, r: 0.035, seg: 5, deep: 0.075, dome: 0.55, domeLen: 0.04, rim: 0.01, recess: 0.006 };
/** The stalk: a box `size` (y, z) from the sill (`from`, x y) out to the housing's inner side, under its middle. */
const STALK = { from: [0.725, 0.36], size: [0.028, 0.034] };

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
const prims = ['paint', 'glass'].map((name) => body.primitives.find((p) => json.materials[p.material].name === name));
const geo = prims.map((p) => {
  for (const k of [p.attributes.POSITION, p.attributes.NORMAL, p.attributes.TEXCOORD_0, p.indices]) {
    if (accs.filter((a) => a.bufferView === accs[k].bufferView).length !== 1) throw new Error('a shared buffer view: not handled');
  }
  let pos = read(p.attributes.POSITION), nor = read(p.attributes.NORMAL), uv = read(p.attributes.TEXCOORD_0), idx = read(p.indices);
  const had = p.extras?.mirrors; // (run again: what it added before dropped first)
  if (had) {
    pos = pos.slice(0, had.vertices * 3); nor = nor.slice(0, had.vertices * 3); uv = uv.slice(0, had.vertices * 2);
    idx = idx.slice(0, had.indices);
  }
  return { pos, nor, uv, idx, base: pos.length / 3, idxBase: idx.length };
});
const [paint, glass] = geo;

const sub = (a, b) => a.map((v, i) => v - b[i]);
const crossOf = (a, b, c) => {
  const u = sub(b, a), v = sub(c, a);
  return [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
};
const unit = (n) => { const l = Math.hypot(...n) || 1; return n.map((v) => v / l); };
/** A vertex (its place, normal, UV) into `g`: its index. */
const vert = (g, p, n, t) => {
  g.pos.push(...p); g.nor.push(...unit(n)); g.uv.push(...t);
  return g.pos.length / 3 - 1;
};
/** A triangle, wound to face along its vertices' normals. */
const tri = (g, a, b, c) => {
  const P = (i) => g.pos.slice(i * 3, i * 3 + 3), N = (i) => g.nor.slice(i * 3, i * 3 + 3);
  const f = crossOf(P(a), P(b), P(c)), n = [0, 1, 2].map((k) => N(a)[k] + N(b)[k] + N(c)[k]);
  if (f[0] * n[0] + f[1] * n[1] + f[2] * n[2] < 0) g.idx.push(a, c, b);
  else g.idx.push(a, b, c);
};

/** The housing's outline (x, y round its middle; counter-clockwise), `k` its size, with each point's outward normal. */
const outline = (k) => {
  const { w, h, r, seg } = HOUSING, rr = r * k, hw = (w * k) / 2 - rr, hh = (h * k) / 2 - rr, pts = [];
  for (const [cx, cy, a0] of [[hw, hh, 0], [-hw, hh, 90], [-hw, -hh, 180], [hw, -hh, 270]]) {
    for (let s = 0; s <= seg; s++) {
      const a = ((a0 + (90 * s) / seg) * Math.PI) / 180;
      pts.push({ p: [cx + rr * Math.cos(a), cy + rr * Math.sin(a)], n: [Math.cos(a), Math.sin(a)] });
    }
  }
  return pts;
};

let added = 0;
for (const side of [1, -1]) {
  const [cx, cy, cz] = HOUSING.centre;
  const X = (x) => x * side;
  const at = (q, z) => [X(cx + q.p[0]), cy + q.p[1], z];
  const t = PAINT_UV;
  const zRear = cz + HOUSING.deep / 2, zFront = cz - HOUSING.deep / 2;
  // The housing's sides: rings from the rear (full) to where the dome starts, then drawn in to the front.
  const rings = [
    { z: zRear, k: 1 },
    { z: zFront + HOUSING.domeLen, k: 1 },
    ...[0.35, 0.65, 0.88, 1].map((f) => ({ z: zFront + HOUSING.domeLen * (1 - f), k: 1 - (1 - HOUSING.dome) * Math.sin((f * Math.PI) / 2) })),
  ];
  const ids = rings.map(({ z, k }, ri) => {
    const slope = ri < 2 ? 0 : ((rings[ri - 1].k - k) * HOUSING.w) / 2 / (rings[ri - 1].z - z || 1);
    return outline(k).map((q) => vert(paint, at(q, z), [X(q.n[0]), q.n[1], ri < 2 ? 0 : -slope], t));
  });
  for (let ri = 0; ri + 1 < ids.length; ri++) {
    const a = ids[ri], b = ids[ri + 1];
    for (let i = 0; i < a.length; i++) {
      const j = (i + 1) % a.length;
      tri(paint, a[i], a[j], b[j]);
      tri(paint, a[i], b[j], b[i]);
    }
  }
  // The dome's tip: a fan to its middle.
  const last = rings[rings.length - 1];
  const tip = vert(paint, [X(cx), cy, last.z - 0.004], [0, 0, -1], t);
  const lastIds = outline(last.k).map((q) => vert(paint, at(q, last.z), [X(q.n[0]) * 0.5, q.n[1] * 0.5, -1], t));
  for (let i = 0; i < lastIds.length; i++) tri(paint, tip, lastIds[(i + 1) % lastIds.length], lastIds[i]);
  // The rear face: a rim (paint) round the mirror's face, a short wall into the recess, the face (glass).
  const inner = 1 - (2 * HOUSING.rim) / HOUSING.h;
  const rimOut = outline(1).map((q) => vert(paint, at(q, zRear), [0, 0, 1], t));
  const rimIn = outline(inner).map((q) => vert(paint, at(q, zRear), [0, 0, 1], t));
  const wallTop = outline(inner).map((q) => vert(paint, at(q, zRear), [-X(q.n[0]), -q.n[1], 0], t));
  const wallFoot = outline(inner).map((q) => vert(paint, at(q, zRear - HOUSING.recess), [-X(q.n[0]), -q.n[1], 0], t));
  for (let i = 0; i < rimOut.length; i++) {
    const j = (i + 1) % rimOut.length;
    tri(paint, rimOut[i], rimOut[j], rimIn[j]);
    tri(paint, rimOut[i], rimIn[j], rimIn[i]);
    tri(paint, wallTop[i], wallTop[j], wallFoot[j]);
    tri(paint, wallTop[i], wallFoot[j], wallFoot[i]);
  }
  const g0 = [0, 0];
  const face = outline(inner).map((q) => vert(glass, at(q, zRear - HOUSING.recess), [0, 0, 1], g0));
  const mid = vert(glass, [X(cx), cy, zRear - HOUSING.recess], [0, 0, 1], g0);
  for (let i = 0; i < face.length; i++) tri(glass, mid, face[i], face[(i + 1) % face.length]);
  // The stalk: a box from the sill out under the housing's inner side.
  const [sx, sy] = STALK.from, [hy, hz] = STALK.size.map((v) => v / 2);
  const ex = cx - HOUSING.w / 2 + 0.02, ey = cy - HOUSING.h / 4;
  const ends = [[sx, sy], [ex, ey]];
  const corners = [[-hy, -hz], [hy, -hz], [hy, hz], [-hy, hz]];
  const along = unit([ex - sx, ey - sy]), up = [-along[1], along[0]];
  for (let c = 0; c < 4; c++) {
    const d = (c + 1) % 4;
    const [y0, z0] = corners[c], [y1, z1] = corners[d];
    const n = [up[0] * (y0 + y1), up[1] * (y0 + y1), z0 + z1].map((v) => v);
    const nn = [X(n[0]), n[1], n[2]];
    const p = (e, y, z) => [X(ends[e][0] + up[0] * y), ends[e][1] + up[1] * y, cz + z];
    const a = vert(paint, p(0, y0, z0), nn, t), b = vert(paint, p(0, y1, z1), nn, t);
    const c2 = vert(paint, p(1, y1, z1), nn, t), d2 = vert(paint, p(1, y0, z0), nn, t);
    tri(paint, a, b, c2);
    tri(paint, a, c2, d2);
  }
  added++;
}

for (const [p, g] of prims.map((p, i) => [p, geo[i]])) {
  p.extras = { ...(p.extras || {}), mirrors: { vertices: g.base, indices: g.idxBase } };
}

// The binary chunk again, view by view: the two primitives' with their new contents, the rest as they were.
const fresh = new Map();
const put = (accessor, data) => {
  const a = accs[accessor];
  a.count = data.length / ({ SCALAR: 1, VEC2: 2, VEC3: 3 }[a.type]);
  fresh.set(a.bufferView, data);
};
for (const [p, g] of prims.map((p, i) => [p, geo[i]])) {
  put(p.attributes.POSITION, new Float32Array(g.pos));
  put(p.attributes.NORMAL, new Float32Array(g.nor));
  put(p.attributes.TEXCOORD_0, new Float32Array(g.uv));
  const ia = accs[p.indices];
  if (ia.componentType === 5121 || (ia.componentType === 5123 && g.pos.length / 3 > 65535)) ia.componentType = 5125;
  put(p.indices, ia.componentType === 5125 ? new Uint32Array(g.idx) : new Uint16Array(g.idx));
  const pa = accs[p.attributes.POSITION];
  pa.min = [0, 1, 2].map((k) => Math.min(...g.pos.filter((_, i) => i % 3 === k)));
  pa.max = [0, 1, 2].map((k) => Math.max(...g.pos.filter((_, i) => i % 3 === k)));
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
console.log(`${added} mirrors: ${(paint.idx.length - paint.idxBase) / 3} paint and ${(glass.idx.length - glass.idxBase) / 3} glass triangles, ${paint.pos.length / 3 - paint.base + glass.pos.length / 3 - glass.base} vertices added -> ${out}`);
