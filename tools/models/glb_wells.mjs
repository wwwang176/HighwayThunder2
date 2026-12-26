// The supercar's front wheel wells opened round its wheels, in its GLB as it is (no rebuild: a Blender rebuild can
// move the rest of the body's vertices - see docs/car-models.md). The faces closing the holes the generated tyres left
// ran across the wheels themselves, inside the tyre and outside the brake disc: seen through the spokes they cut the
// disc's top off, and turned, the arch's lip cut the tyre's.
//
//   node tools/models/glb_wells.mjs public/models/supercar.glb [--out OUT.glb] [--report]
//
// Each vertex of the `body` mesh inside a front tyre's round (RADIUS about MIDDLE, above it, across
// the car between the well's inner wall and the arch's lip) is put in on that wall (|x| WALL), its height and
// place along kept: the well's top then runs from the arch's edge up over the tyre in to the wall, behind the disc at
// any steering. The moved triangles' vertices get their normals from the triangles again. Run again, it moves nothing.
import fs from 'fs';

/** The round the vertices to move lie in: the tyre's radius about a middle 3 cm over the axle (standing on its springs:
 *  y -0.209) - about the axle itself, the lip's top (y 0.127) falls just outside it (up y, along z: m, the file's). */
const MIDDLE = { y: -0.175, z: -1.25 };
const RADIUS = 0.33;
/** The well's inner wall, and across the car from where to where a vertex is moved in onto it (|x|, m): the arch's lip
 *  (0.912), not the fender's own edge just outside it (0.921: moved, it pulled the painted fender in with it). */
const WALL = 0.63;
const FROM = 0.64;
const TO = 0.916;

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
  if (v.byteStride) throw new Error('interleaved attributes: not handled');
  return { a, start: binStart + (v.byteOffset || 0) + (a.byteOffset || 0) };
};
/** Reads and writes in place (the file's floats need not lie on 4 bytes in the buffer). */
const floats = (accessor) => {
  const { a, start } = view(accessor);
  return { count: a.count, get: (i, k) => buf.readFloatLE(start + (i * 3 + k) * 4), set: (i, k, v) => buf.writeFloatLE(v, start + (i * 3 + k) * 4) };
};
const indices = (accessor) => {
  const { a, start } = view(accessor);
  const T = a.componentType === 5125 ? Uint32Array : a.componentType === 5123 ? Uint16Array : Uint8Array;
  return new T(buf.buffer.slice(buf.byteOffset + start, buf.byteOffset + start + a.count * T.BYTES_PER_ELEMENT));
};

const body = json.nodes.find((n) => n.name === 'body');
let moved = 0;
for (const prim of json.meshes[body.mesh].primitives) {
  const pos = floats(prim.attributes.POSITION);
  const nor = floats(prim.attributes.NORMAL);
  const idx = indices(prim.indices);
  const name = json.materials[prim.material].name;
  const touched = new Set();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.get(i, 0), y = pos.get(i, 1), z = pos.get(i, 2);
    if (Math.abs(x) < FROM || Math.abs(x) > TO || y < MIDDLE.y || Math.hypot(y - MIDDLE.y, z - MIDDLE.z) >= RADIUS) continue;
    if (report) console.log(`${name}: ${x.toFixed(3)} ${y.toFixed(3)} ${z.toFixed(3)} -> |x| ${WALL}`);
    pos.set(i, 0, Math.sign(x) * WALL);
    touched.add(i);
    moved++;
  }
  if (!touched.size) continue;
  const sum = new Map([...touched].map((i) => [i, [0, 0, 0]]));
  for (let t = 0; t < idx.length; t += 3) {
    const v = [idx[t], idx[t + 1], idx[t + 2]];
    if (!v.some((i) => touched.has(i))) continue;
    const p = v.map((i) => [pos.get(i, 0), pos.get(i, 1), pos.get(i, 2)]);
    const a = p[1].map((c, k) => c - p[0][k]), b = p[2].map((c, k) => c - p[0][k]);
    const n = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    for (const i of v) sum.get(i)?.forEach((c, k, s) => { s[k] = c + n[k]; });
  }
  for (const [i, n] of sum) {
    const l = Math.hypot(...n);
    if (l > 1e-12) n.forEach((c, k) => nor.set(i, k, c / l));
  }
  // the accessor's bounds kept true
  const a = json.accessors[prim.attributes.POSITION];
  for (let k = 0; k < 3; k++) {
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < pos.count; i++) { lo = Math.min(lo, pos.get(i, k)); hi = Math.max(hi, pos.get(i, k)); }
    a.min[k] = lo; a.max[k] = hi;
  }
}

// the JSON chunk again (its bounds), padded to 4 with spaces; the binary chunk as it is (edited in place)
let text = JSON.stringify(json);
while (Buffer.byteLength(text) % 4) text += ' ';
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
