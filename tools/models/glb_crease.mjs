// A car model's door handles' bumps pressed back into its doors, in its GLB as it is (no rebuild: a Blender rebuild can
// move the rest of the body's vertices - see docs/car-models.md). The JDM's generated body is coarse along its sides:
// its handles' few vertices stand 2-4 cm out of the door skin, and with none between them at that height, long thin
// triangles joined them from the front door's leading edge to the rear handle - one long ridge, the handles stuck on it.
//
//   node tools/models/glb_crease.mjs public/models/jdm.glb [--out OUT.glb] [--report]
//
// Each vertex of the `body` mesh in the band (BAND: up y from..to, along z from..to) standing further out across the
// car than the door skin (|x| over SKIN, not past OUT: the mirrors, the arches' flares) is put back on it (|x| SKIN).
// Both sides (x < 0 and x > 0). The band's vertices on the skin (|x| SKIN_NEAR of SKIN: the moved ones, the strip's
// edges) take the door skin's own normal round them - the mean of the unmoved skin's stored normals (its body's normals
// are its generator's, by no simple rule: worked out again from the triangles they left a darker band). The pockets'
// lower lips under the handles (LIP) are put out on the door round them. Every other vertex's left as it was.
import fs from 'fs';

const BAND = { y0: 0.14, y1: 0.205, z0: -0.75, z1: 1.1 };
const SKIN = 0.796;
const OUT = 0.85;
const SKIN_NEAR = 0.012;
/** Where the door skin's normal is taken from: up y from..to (the band left out), |x| within `near` of SKIN. */
const AROUND = { y0: 0.0, y1: 0.42, near: 0.03 };
/** The handle pockets' lower lips: up y from..to, along z in a handle's span; moved when under |x| `out`, onto the
 *  vertices within `near` of them further out. */
const LIP = { y0: 0.115, y1: 0.13, z: [[-0.02, 0.21], [0.83, 1.06]], out: 0.81, near: { y: 0.015, z: 0.12 } };

const args = process.argv.slice(2);
const src = args[0];
const out = args.includes('--out') ? args[args.indexOf('--out') + 1] : src;
const report = args.includes('--report');

const buf = fs.readFileSync(src);
const jlen = buf.readUInt32LE(12);
const json = JSON.parse(buf.slice(20, 20 + jlen).toString());
const binHeader = 20 + jlen;
const binStart = binHeader + 8;
const view = (accessor) => {
  const a = json.accessors[accessor], v = json.bufferViews[a.bufferView];
  return { a, start: binStart + (v.byteOffset || 0) + (a.byteOffset || 0), stride: v.byteStride || 0 };
};
const floats = (accessor) => {
  const { a, start, stride } = view(accessor);
  if (stride && stride !== 12) throw new Error('interleaved attributes: not handled');
  return { arr: new Float32Array(buf.buffer, buf.byteOffset + start, a.count * 3), count: a.count };
};
const indices = (accessor) => {
  const { a, start } = view(accessor);
  const T = a.componentType === 5125 ? Uint32Array : a.componentType === 5123 ? Uint16Array : Uint8Array;
  return new T(buf.buffer.slice(buf.byteOffset + start, buf.byteOffset + start + a.count * T.BYTES_PER_ELEMENT));
};

const body = json.nodes.find((n) => n.name === 'body');
let moved = 0;
for (const prim of json.meshes[body.mesh].primitives) {
  const { arr: pos, count } = floats(prim.attributes.POSITION);
  const { arr: nor } = floats(prim.attributes.NORMAL);
  const idx = indices(prim.indices);
  const was = pos.slice();
  const touched = new Set();
  const lipped = new Set();
  for (let i = 0; i < count; i++) {
    const side = Math.sign(was[i * 3]);
    const x = Math.abs(was[i * 3]), y = was[i * 3 + 1], z = was[i * 3 + 2];
    if (y < BAND.y0 || y > BAND.y1 || z < BAND.z0 || z > BAND.z1 || x <= SKIN || x > OUT) continue;
    if (report) console.log(`side ${side} z ${z.toFixed(3)} y ${y.toFixed(3)}: |x| ${x.toFixed(3)} -> ${SKIN}`);
    pos[i * 3] = SKIN * side;
    touched.add(i);
    moved++;
  }
  // The pockets' lower lips, under the handles: left on the skin's band line (|x| SKIN) while the door bulges out
  // below it (|x| ~0.82) - a dent, lit lighter. Each lip vertex (LIP: up y from..to, along z in a handle's span, |x|
  // under LIP.out) is put on the door round it: the mean |x| and normal of the vertices near it (LIP.near) further out.
  for (let i = 0; i < count; i++) {
    const side = Math.sign(was[i * 3]);
    const x = Math.abs(was[i * 3]), y = was[i * 3 + 1], z = was[i * 3 + 2];
    if (y < LIP.y0 || y > LIP.y1 || x >= LIP.out || x < SKIN - SKIN_NEAR || !LIP.z.some(([a, b]) => z >= a && z <= b)) continue;
    let k = 0, sx = 0;
    const n = [0, 0, 0];
    for (let j = 0; j < count; j++) {
      if (Math.sign(was[j * 3]) !== side || Math.abs(was[j * 3]) < LIP.out || Math.abs(was[j * 3]) > OUT) continue;
      if (Math.abs(was[j * 3 + 1] - y) > LIP.near.y || Math.abs(was[j * 3 + 2] - z) > LIP.near.z) continue;
      sx += Math.abs(was[j * 3]); n[0] += nor[j * 3]; n[1] += nor[j * 3 + 1]; n[2] += nor[j * 3 + 2];
      k++;
    }
    if (!k) { console.warn(`a lip vertex at z ${z.toFixed(3)} y ${y.toFixed(3)}: no door round it - kept`); continue; }
    const l = Math.hypot(...n);
    pos[i * 3] = (sx / k) * side;
    nor[i * 3] = n[0] / l; nor[i * 3 + 1] = n[1] / l; nor[i * 3 + 2] = n[2] / l;
    lipped.add(i);
    if (report) console.log(`lip side ${side} z ${z.toFixed(3)} y ${y.toFixed(3)}: |x| ${x.toFixed(3)} -> ${(sx / k).toFixed(3)} (${k} round it)`);
  }
  for (const i of lipped) touched.add(i);
  if (!touched.size) continue;
  // The band's skin vertices: the door skin's normal round each (the unmoved skin's stored normals, its own side,
  // within AROUND.along along, outside the band).
  const was_n = nor.slice();
  const inBand = (i) => { const y = was[i * 3 + 1], z = was[i * 3 + 2]; return y >= BAND.y0 - 0.02 && y <= BAND.y1 + 0.02 && z >= BAND.z0 && z <= BAND.z1; };
  const onSkin = (i) => Math.abs(Math.abs(pos[i * 3]) - SKIN) <= SKIN_NEAR;
  // the door skin's normal, each side: its unmoved vertices' stored normals, the side's doors over (facing out)
  const skinNormal = new Map();
  for (const side of [-1, 1]) {
    const n = [0, 0, 0];
    let k = 0;
    for (let i = 0; i < count; i++) {
      const x = was[i * 3], y = was[i * 3 + 1], z = was[i * 3 + 2];
      if (Math.sign(x) !== side || touched.has(i) || inBand(i) || y < AROUND.y0 || y > AROUND.y1 || z < BAND.z0 || z > BAND.z1) continue;
      if (Math.abs(Math.abs(x) - SKIN) > AROUND.near || was_n[i * 3] * side < 0.9) continue;
      n[0] += was_n[i * 3]; n[1] += was_n[i * 3 + 1]; n[2] += was_n[i * 3 + 2];
      k++;
    }
    const l = Math.hypot(...n);
    if (l) skinNormal.set(side, n.map((c) => c / l));
    if (report) console.log(`side ${side}: skin normal from ${k} vertices: ${n.map((c) => (c / (l || 1)).toFixed(3)).join(', ')}`);
  }
  let renormed = 0;
  for (let i = 0; i < count; i++) {
    if (!inBand(i) || !onSkin(i)) continue;
    const n = skinNormal.get(Math.sign(pos[i * 3]));
    if (!n) continue;
    nor[i * 3] = n[0]; nor[i * 3 + 1] = n[1]; nor[i * 3 + 2] = n[2];
    renormed++;
  }
  if (report) console.log(`${renormed} normals set to the skin's`);
  // the accessor's bounds kept true
  const a = json.accessors[prim.attributes.POSITION];
  if (a.min && a.max) for (let k = 0; k < 3; k++) {
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < count; i++) { lo = Math.min(lo, pos[i * 3 + k]); hi = Math.max(hi, pos[i * 3 + k]); }
    a.min[k] = lo; a.max[k] = hi;
  }
}

// the JSON chunk again (its bounds), padded to 4 with spaces; the binary chunk as it is (edited in place)
let text = JSON.stringify(json);
while (text.length % 4) text += ' ';
const jsonChunk = Buffer.from(text);
const bin = buf.slice(binHeader);
const head = Buffer.alloc(20);
head.writeUInt32LE(0x46546c67, 0);
head.writeUInt32LE(2, 4);
head.writeUInt32LE(20 + jsonChunk.length + bin.length, 8);
head.writeUInt32LE(jsonChunk.length, 12);
head.writeUInt32LE(0x4e4f534a, 16);
fs.writeFileSync(out, Buffer.concat([head, jsonChunk, bin]));
console.log(`${moved} vertices moved -> ${out}`);
