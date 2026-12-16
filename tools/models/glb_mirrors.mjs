// Door mirrors added into a car model's body, in its GLB as it is (no Blender rebuild, which can move the rest of the
// body): one each side ahead of the side window - a housing (a bullet, flat at the rear, its nose rounded and drawn
// toward the outer side, its top flat and its bottom tucked in) on a stalk from the door's shoulder. Housing and stalk
// in the `body` mesh's paint primitive (one draw with the body), every vertex reading BLACK_UV: black in every livery;
// the mirror's face in the glass primitive, set into the housing's rear.
//
//   node tools/models/glb_mirrors.mjs public/models/muscle-car.glb [--out OUT.glb]
//
// Measures in the file's space (nose toward -Z, y up, the right side; the left mirrored). What it added is kept in
// `extras.mirrors` (run again: undone, done again).
import fs from 'fs';

/** A texel black (at most 23 of 255) in every livery of the muscle car's six, 12 px round. */
const BLACK_UV = [76.5 / 1024, 224.5 / 1024];
/**
 * The housing: its rear face (x out, y up) a rounded trapezoid `w` wide at the top, `bottom` of that at the foot,
 * `h` high, its corners as round as `round` (a superellipse's power); its middle at `centre` (z: the rear face), `deep`
 * m long toward the nose. Toward the nose it narrows as a bullet, its middle moving out by `outward` and up by
 * `upward` of what it loses (the inner side and the bottom fall away first). A rim `rim` m wide round the mirror's
 * face, `recess` m in. `around` points round, `along` rings long.
 */
const HOUSING = { centre: [0.905, 0.39, -0.41], w: 0.18, bottom: 0.8, h: 0.105, round: 3.2, deep: 0.13, outward: 0.45, upward: 0.35, rim: 0.008, recess: 0.006, around: 32, along: 10 };
/** The stalk: from the door's shoulder (`foot`, x y z) up and out into the housing's inner lower part, `thick` m round, `sides` faces. */
const STALK = { foot: [0.79, 0.305, -0.47], thick: 0.028, sides: 6 };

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
const add = (a, b) => a.map((v, i) => v + b[i]);
const scale = (a, k) => a.map((v) => v * k);
const cross = (u, v) => [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
const dot = (u, v) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
const unit = (n) => { const l = Math.hypot(...n) || 1; return n.map((v) => v / l); };

/**
 * A smoothly shaded part into `g`: its points, and quads/triangles of their indices, each facing away from the
 * point `inside` (toward it when `inward`); a point's normal its faces' summed (area-weighted).
 */
const smooth = (g, uv, pts, faces, inside, inward = false) => {
  const nor = pts.map(() => [0, 0, 0]);
  const tris = [];
  for (const f of faces) {
    for (let [a, b, c] of f.length === 4 ? [[f[0], f[1], f[2]], [f[0], f[2], f[3]]] : [f]) {
      let n = cross(sub(pts[b], pts[a]), sub(pts[c], pts[a]));
      const mid = scale(add(add(pts[a], pts[b]), pts[c]), 1 / 3);
      if ((dot(n, sub(mid, inside)) < 0) !== inward) { [b, c] = [c, b]; n = scale(n, -1); }
      tris.push([a, b, c]);
      for (const v of [a, b, c]) nor[v] = add(nor[v], n);
    }
  }
  const base = g.pos.length / 3;
  pts.forEach((p, i) => { g.pos.push(...p); g.nor.push(...unit(nor[i])); g.uv.push(...uv); });
  for (const t of tris) g.idx.push(...t.map((v) => v + base));
};
/** A flat part into `g`: quads/triangles of `pts`, all facing `n`. */
const flat = (g, uv, pts, faces, n) => {
  const base = g.pos.length / 3;
  for (const p of pts) { g.pos.push(...p); g.nor.push(...n); g.uv.push(...uv); }
  for (const f of faces) {
    for (const [a, b, c] of f.length === 4 ? [[f[0], f[1], f[2]], [f[0], f[2], f[3]]] : [f]) {
      const fn = cross(sub(pts[b], pts[a]), sub(pts[c], pts[a]));
      g.idx.push(...(dot(fn, n) < 0 ? [a, c, b] : [a, b, c]).map((v) => v + base));
    }
  }
};
/** Quads joining two closed outlines of `m` points each, the first at 0 and the second at `m`. */
const band = (m, at = 0) => Array.from({ length: m }, (_, i) => [at + i, at + ((i + 1) % m), at + m + ((i + 1) % m), at + m + i]);

/** The rear face's outline at size `k` (x, y round the middle). */
const outline = (k) => {
  const { w, bottom, h, round, around } = HOUSING, pts = [];
  for (let i = 0; i < around; i++) {
    const a = (2 * Math.PI * i) / around, c = Math.cos(a), s = Math.sin(a);
    const y = Math.sign(s) * Math.abs(s) ** (2 / round) * (h / 2);
    const across = 1 - (1 - bottom) * (0.5 - y / h); // the trapezoid: full at the top, `bottom` at the foot
    pts.push([Math.sign(c) * Math.abs(c) ** (2 / round) * (w / 2) * across * k, y * k]);
  }
  return pts;
};

for (const side of [1, -1]) {
  const [cx, cy, cz] = HOUSING.centre;
  const n = HOUSING.around;
  const P = (x, y, z) => [x * side, y, z];

  // The shell: rings from the rear face toward the nose, each smaller (a bullet's profile), its middle moved out and up.
  const rings = [];
  for (let r = 0; r <= HOUSING.along; r++) {
    const f = r / HOUSING.along;
    const k = Math.sqrt(Math.max(0, 1 - f ** 2.4));
    const ox = (1 - k) * (HOUSING.w / 2) * HOUSING.outward, oy = (1 - k) * (HOUSING.h / 2) * HOUSING.upward;
    rings.push(outline(k).map(([x, y]) => P(cx + ox + x, cy + oy + y, cz - f * HOUSING.deep)));
  }
  const shell = [...rings.slice(0, -1).flat(), rings[rings.length - 1][0]];
  const tip = shell.length - 1, last = (rings.length - 2) * n;
  const shellFaces = [];
  for (let r = 0; r + 2 < rings.length; r++) shellFaces.push(...band(n, r * n));
  for (let i = 0; i < n; i++) shellFaces.push([last + i, last + ((i + 1) % n), tip]);
  smooth(paint, BLACK_UV, shell, shellFaces, P(cx + 0.01, cy + 0.005, cz - HOUSING.deep * 0.4));

  // The rear: a rim round the mirror's face, a short wall into the recess, the face (glass).
  const inner = 1 - (2 * HOUSING.rim) / HOUSING.h;
  const rear = (k, z) => outline(k).map(([x, y]) => P(cx + x, cy + y, z));
  flat(paint, BLACK_UV, [...rear(1, cz), ...rear(inner, cz)], band(n), [0, 0, 1]);
  smooth(paint, BLACK_UV, [...rear(inner, cz), ...rear(inner, cz - HOUSING.recess)], band(n), P(cx, cy, cz), true);
  const face = rear(inner, cz - HOUSING.recess);
  flat(glass, [0, 0], [...face, P(cx, cy, cz - HOUSING.recess)], Array.from({ length: n }, (_, i) => [i, (i + 1) % n, n]), [0, 0, 1]);

  // The stalk: a tube from the door's shoulder into the housing's inner lower part, thinner toward the housing.
  const foot = P(...STALK.foot);
  const top = P(cx - HOUSING.w * 0.22, cy - HOUSING.h * 0.12, cz - HOUSING.deep * 0.35);
  const ax = unit(sub(top, foot));
  const u = unit(cross(ax, [0, 0, 1])), v = cross(ax, u);
  const stalk = [];
  for (const [end, k] of [[sub(foot, scale(ax, 0.01)), 1.15], [top, 0.85]]) {
    for (let i = 0; i < STALK.sides; i++) {
      const a = (2 * Math.PI * i) / STALK.sides, r = (STALK.thick / 2) * k;
      stalk.push(add(end, add(scale(u, Math.cos(a) * r), scale(v, Math.sin(a) * r))));
    }
  }
  smooth(paint, BLACK_UV, stalk, band(STALK.sides), scale(add(foot, top), 0.5));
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
console.log(`the mirrors: ${(paint.idx.length - paint.idxBase) / 3} paint and ${(glass.idx.length - glass.idxBase) / 3} glass triangles -> ${out}`);
