// Door handles added into a car model's body, in its GLB as it is (no Blender rebuild, which can move the rest of the
// body): short bars on its doors, both sides, in its paint - part of the `body` mesh's paint primitive itself (one draw
// with the body, its paint job's texture: the door's own colour in every livery). The JDM's generated handles were its
// body's own vertices joined into one long ridge (glb_crease.mjs pressed them back into the doors); these stand in
// their place.
//
//   node tools/models/glb_handles.mjs public/models/jdm.glb [--out OUT.glb] [--snap tools/models/jdm-snap.json]
//
// Each handle: a bar `LEN` m along, `HIGH` up, standing `OUT` m out of the door skin (|x| SKIN) and sunk `IN` into it,
// its outer face `BEVEL` m smaller all round (its edges softened), centred at HANDLES' (z along, y up) - where the
// generated handles' bumps were; flat-shaded; every vertex's UV PAINT_UV. Appended to the paint primitive's vertices
// and triangles. Run after glb_crease.mjs and before livery_even.py (which paints the colours LINE_UV and TRIM_UV
// read, and evens texels where it sees no triangle still reading them - those these read away from too).
//
// The door's strip there too (STRIP: the triangles wholly on the skin in that band - the generated handles' long thin
// ones, flattened): their UVs were 2 px wide slivers at the edges of the texture's islands, read as grey and dark
// streaks; each gets three vertices of its own (the same place and normal) reading PAINT_UV - flat paint, no texel
// some other part reads changed. A strip triangle facing into the car, wholly over outward ones, is dropped (see
// below). And the shut line between the doors, a thin strip over the skin (SHUT). What it changed is kept in `extras.handles` (run again: undone, done again).
import fs from 'fs';

const SKIN = 0.796;
/** A texel plain paint in every livery, 30 px round (worked out over the JDM's six). */
const PAINT_UV = [0.64502, 0.5415];
const STRIP = { x0: 0.785, x1: 0.81, y0: 0.13, y1: 0.215, z0: -0.75, z1: 1.1 };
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
// The doors' bottom edge, where they turn in to the sills: long thin triangles from the front door's front to the
// rear door's rear, their UVs a 3 px column - read as a lumpy dark line with a black dot under it. Each wholly in
// SILL reads TRIM_UV instead (the trim's colour: livery_even.py paints it there), on vertices of its own.
const SILL = { x0: 0.765, x1: 0.8, y0: -0.337, y1: -0.316, z0: -0.72, z1: 0.66 };
// Black too, the same way (whole, a hard edge to the paint - parts added on): the front bumper's canards, upper and
// lower, both sides, with their roots - each triangle wholly in CANARD with a vertex at their tips (|x| `tip` or
// more: the plates, and the faces slanting out from the bumper to them), but the bumper's side wall between their
// rear ends (a face wholly at the tips, running up more than `wall` with under `along` along); and the rear bumper's
// underside between and beside
// the diffuser fins - each wholly in UNDER facing down (normal's y under `down`), or wholly below `low` (the narrow
// steps there). (Their texture there: blue blurred into black, the canards half one, half the other.)
const CANARD = { x0: 0.69, x1: 0.9, tip: 0.86, y0: -0.37, y1: -0.09, z0: -1.93, z1: -1.57, wall: 0.06, along: 0.05 };
const UNDER = { x1: 0.62, y0: -0.36, y1: -0.145, z0: 1.95, down: -0.3, low: -0.1615 };
const TRIM_UV = [(216 + 0.5) / 1024, (824 + 0.5) / 1024];

const args = process.argv.slice(2);
const src = args[0];
const out = args.includes('--out') ? args[args.indexOf('--out') + 1] : src;
// (--snap FILE: glb_snap.py's triangles to snap to plain paint or the trim; not those in CANARD, decided here)
const snap = args.includes('--snap') ? JSON.parse(fs.readFileSync(args[args.indexOf('--snap') + 1], 'utf8')) : null;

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
const attrs = ['POSITION', 'NORMAL', 'TEXCOORD_0'];
for (const k of [...attrs.map((a) => prim.attributes[a]), prim.indices]) {
  if (accs.filter((a) => a.bufferView === accs[k].bufferView).length !== 1) throw new Error('a shared buffer view: not handled');
}
let pos = read(prim.attributes.POSITION), nor = read(prim.attributes.NORMAL), uv = read(prim.attributes.TEXCOORD_0), idx = read(prim.indices);
// (run again: what it did before undone first - the strip's triangles back on their own vertices, the added ones gone)
const had = prim.extras?.handles;
if (had) {
  for (const [t, a, b, c] of had.strip) { idx[t] = a; idx[t + 1] = b; idx[t + 2] = c; }
  pos = pos.slice(0, had.vertices[0] * 3); nor = nor.slice(0, had.vertices[0] * 3); uv = uv.slice(0, had.vertices[0] * 2);
  idx = idx.slice(0, had.indices[0]);
}
const base = pos.length / 3;

// The strip: each triangle wholly on the skin in STRIP, on three vertices of its own reading PAINT_UV.
const onStrip = (k) => {
  const x = Math.abs(pos[k * 3]), y = pos[k * 3 + 1], z = pos[k * 3 + 2];
  return x >= STRIP.x0 && x <= STRIP.x1 && y >= STRIP.y0 && y <= STRIP.y1 && z >= STRIP.z0 && z <= STRIP.z1;
};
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

// The trim's parts: each triangle of the sills' edge, the canards, the rear underside on three vertices of its own
// reading TRIM_UV.
const inBox = (k, b) => {
  const x = Math.abs(pos[k * 3]), y = pos[k * 3 + 1], z = pos[k * 3 + 2];
  return x >= (b.x0 ?? 0) && x <= b.x1 && y >= b.y0 && y <= b.y1 && z >= b.z0 && z <= (b.z1 ?? Infinity);
};
const isTrim = (t) => {
  const k = [idx[t], idx[t + 1], idx[t + 2]];
  if (k.every((v) => inBox(v, SILL))) return true;
  const [a, b, c] = k.map(P);
  const e = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], f = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const n = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]];
  const l = Math.hypot(...n);
  if (!l) return false;
  const tips = k.filter((v) => Math.abs(pos[v * 3]) >= CANARD.tip).length;
  if (k.every((v) => inBox(v, CANARD)) && tips) {
    // (a face wholly at the tips running up more than `wall` with hardly any length along: the bumper's side wall
    // between the canards' rear ends, not a plate's edge - left the paint)
    const span = (c) => Math.max(a[c], b[c], c === 1 ? pos[k[2] * 3 + 1] : pos[k[2] * 3 + 2]) - Math.min(a[c], b[c], c === 1 ? pos[k[2] * 3 + 1] : pos[k[2] * 3 + 2]);
    const wall = tips === 3 && span(2) < CANARD.along && span(1) > CANARD.wall;
    return !wall;
  }
  if (k.every((v) => inBox(v, UNDER))) return n[1] / l < UNDER.down || k.every((v) => pos[v * 3 + 1] <= UNDER.low);
  return false;
};
let sill = 0;
const stripped = new Set(strip.map(([t]) => t));
for (let t = 0; t < idx.length; t += 3) {
  if (stripped.has(t) || !isTrim(t)) continue;
  strip.push([t, idx[t], idx[t + 1], idx[t + 2]]);
  for (let c = 0; c < 3; c++) {
    const k = idx[t + c];
    pos.push(pos[k * 3], pos[k * 3 + 1], pos[k * 3 + 2]);
    nor.push(nor[k * 3], nor[k * 3 + 1], nor[k * 3 + 2]);
    uv.push(...TRIM_UV);
    idx[t + c] = pos.length / 3 - 1;
  }
  sill++;
}

// The snapped: each listed triangle (not one done above, nor wholly in CANARD) on vertices of its own reading plain
// paint or the trim.
let snapped = 0;
if (snap) {
  // (its list is of the model's triangles before this script added any - as here, what it added undone)
  if (snap.triangles * 3 !== idx.length) throw new Error(`the snap list is for ${snap.triangles} triangles, the model has ${idx.length / 3}`);
  const done = new Set(strip.map(([t]) => t));
  for (const [kind, list] of [['paint', snap.paint], ['trim', snap.trim]]) {
    for (const i of list) {
      const t = i * 3;
      if (done.has(t) || [0, 1, 2].every((c) => inBox(idx[t + c], CANARD))) continue;
      strip.push([t, idx[t], idx[t + 1], idx[t + 2]]);
      done.add(t);
      for (let c = 0; c < 3; c++) {
        const k = idx[t + c];
        pos.push(pos[k * 3], pos[k * 3 + 1], pos[k * 3 + 2]);
        nor.push(nor[k * 3], nor[k * 3 + 1], nor[k * 3 + 2]);
        uv.push(...(kind === 'paint' ? PAINT_UV : TRIM_UV));
        idx[t + c] = pos.length / 3 - 1;
      }
      snapped++;
    }
  }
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
    const xi = (SKIN - IN) * side, xo = (SKIN + OUT) * side;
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
prim.extras = { ...(prim.extras || {}), handles: { vertices: [base, pos.length / 3 - base], indices: [idxBase, idx.length - idxBase], strip } };

// The binary chunk again, view by view: the paint primitive's four with their new contents, the rest as they were.
const fresh = new Map();
const put = (accessor, data) => {
  const a = accs[accessor];
  a.count = data.length / ({ SCALAR: 1, VEC2: 2, VEC3: 3 }[a.type]);
  fresh.set(a.bufferView, data);
};
put(prim.attributes.POSITION, new Float32Array(pos));
put(prim.attributes.NORMAL, new Float32Array(nor));
put(prim.attributes.TEXCOORD_0, new Float32Array(uv));
const ia = accs[prim.indices];
if (ia.componentType === 5121 || (ia.componentType === 5123 && pos.length / 3 > 65535)) ia.componentType = 5125;
put(prim.indices, ia.componentType === 5125 ? new Uint32Array(idx) : new Uint16Array(idx));
const pa = accs[prim.attributes.POSITION];
pa.min = [0, 1, 2].map((k) => Math.min(...pos.filter((_, i) => i % 3 === k)));
pa.max = [0, 1, 2].map((k) => Math.max(...pos.filter((_, i) => i % 3 === k)));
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
console.log(`${strip.length - inward.size - sill - snapped} strip triangles on plain paint, ${inward.size} facing in dropped, ${sill} on the trim (sills' edge, canards, rear underside), ${snapped} snapped; ${HANDLES.length * 2} handles and the shut lines (${shutQuads} quads) in the paint: ${(idx.length - idxBase) / 3} triangles; ${pos.length / 3 - base} vertices added -> ${out}`);
