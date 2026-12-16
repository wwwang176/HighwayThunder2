// A rear number plate added into a car model's body, in its GLB as it is (no Blender rebuild, which can move the rest
// of the body): a plain upright rectangle across the middle of its tail, its country's size - part of the `body` mesh's paint primitive
// (one draw with the body), its corners reading the corners of the car's PLATES `uv`: the plate's picture in every livery.
//
//   node tools/models/glb_plate.mjs public/models/muscle-car.glb [--out OUT.glb]
//
// Measures in the file's space (nose toward -Z, y up). What it added is kept in `extras.plate` (run again: undone,
// done again). Run after glb_mirrors.mjs (whose rerun drops what was added after it).
import fs from 'fs';
import path from 'path';

/** Plates' sizes in the game (m): an American one's and a Japanese one's (their widths, lower than their 15.2 and 16.5 cm). */
const US = [0.305, 0.12], JP = [0.33, 0.125];
/** How far out past the body behind it a plate stands (m). */
const OFF = 0.004;
/**
 * Each car's plate (by its file's name): its size in the game (`size`, over `scale`: the file's size times the
 * game's MODEL_SCALE), its top edge at `top` (y), its face at `z` - or, without it, OFF out past the body's rearmost
 * vertex behind it -, its picture's rectangle `uv` in the liveries (left, top, right, bottom: livery_plate.py painted it
 * where no triangle read).
 */
const PLATES = {
  // under the rear bumper, its top edge against the panel there (which slopes away toward the ground)
  'muscle-car': { size: US, scale: 4.85 / 4.52, top: -0.05, uv: [3 / 1024, 3 / 1024, 163 / 1024, 66 / 1024] },
  // centred on the dark recess between the diffuser's grilles (y -0.055..0.035, lower than the plate)
  supercar: { size: US, scale: 4.8 / 4.5, top: 0.047, uv: [24 / 1024, 98 / 1024, 152 / 1024, 148 / 1024] },
  // on the black garnish between the lamps (y 0.0625..0.1875), above the bumper
  jdm: { size: JP, scale: 4.5 / 4.4, top: 0.186, uv: [517 / 1024, 304 / 1024, 677 / 1024, 365 / 1024] },
  // in the middle of the rear bumper's lower band (y -0.18..0.03: under the crease, over where it curves under)
  'police-suv': { size: US, scale: 1, top: -0.02, uv: [1297 / 2048, 151 / 2048, 1489 / 2048, 227 / 2048] },
  // on the panel between the lamps
  sedan: { size: US, scale: 4.4 / 4.11, top: 0.225, uv: [3 / 1024, 3 / 1024, 163 / 1024, 66 / 1024] },
};

const args = process.argv.slice(2);
const src = args[0];
const PLATE = PLATES[path.basename(src, '.glb')];
if (!PLATE) throw new Error(`no plate for ${src}`);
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
for (const k of [prim.attributes.POSITION, prim.attributes.NORMAL, prim.attributes.TEXCOORD_0, prim.indices]) {
  if (accs.filter((a) => a.bufferView === accs[k].bufferView).length !== 1) throw new Error('a shared buffer view: not handled');
}
let pos = read(prim.attributes.POSITION), nor = read(prim.attributes.NORMAL), uv = read(prim.attributes.TEXCOORD_0), idx = read(prim.indices);
const had = prim.extras?.plate; // (run again: what it added before dropped first)
if (had) {
  pos = pos.slice(0, had.vertices * 3); nor = nor.slice(0, had.vertices * 3); uv = uv.slice(0, had.vertices * 2);
  idx = idx.slice(0, had.indices);
}
const base = pos.length / 3, idxBase = idx.length;

// The plate's corners, facing the back.
const hw = PLATE.size[0] / PLATE.scale / 2, ty = PLATE.top, by = ty - PLATE.size[1] / PLATE.scale;
/** The body's paint at (x, y) seen from behind: its rearmost z there (-Infinity: none). */
const rearmost = (x, y) => {
  let best = -Infinity;
  for (let t = 0; t < idxBase; t += 3) {
    const [a, b, c] = [idx[t], idx[t + 1], idx[t + 2]].map((v) => pos.slice(v * 3, v * 3 + 3));
    const d = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1]);
    if (Math.abs(d) < 1e-12) continue;
    const u = ((b[1] - c[1]) * (x - c[0]) + (c[0] - b[0]) * (y - c[1])) / d;
    const v = ((c[1] - a[1]) * (x - c[0]) + (a[0] - c[0]) * (y - c[1])) / d;
    if (u < 0 || v < 0 || u + v > 1) continue;
    best = Math.max(best, u * a[2] + v * b[2] + (1 - u - v) * c[2]);
  }
  return best;
};
// Its face: PLATE.z, or the body's rearmost behind it (seen at points over the whole plate).
let z = PLATE.z;
if (z === undefined) {
  z = -Infinity;
  for (let i = 0; i <= 8; i++) for (let j = 0; j <= 4; j++) z = Math.max(z, rearmost(-hw + (2 * hw * i) / 8, by + ((ty - by) * j) / 4));
}
z += OFF;
// Seen from behind (looking toward -Z) +x is on the right: the picture's left edge at -hw.
const [ul, ut, ur, ub] = PLATE.uv;
for (const [p, t] of [[[-hw, ty, z], [ul, ut]], [[hw, ty, z], [ur, ut]], [[hw, by, z], [ur, ub]], [[-hw, by, z], [ul, ub]]]) {
  pos.push(...p); nor.push(0, 0, 1); uv.push(...t);
}
idx.push(base, base + 2, base + 1, base, base + 3, base + 2);
prim.extras = { ...(prim.extras || {}), plate: { vertices: base, indices: idxBase } };

// The binary chunk again, view by view: the paint primitive's with their new contents, the rest as they were.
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
console.log(`the plate: ${(2 * hw).toFixed(3)} x ${(ty - by).toFixed(3)} m, y ${by.toFixed(3)}..${ty}, z ${z.toFixed(3)} -> ${out}`);
