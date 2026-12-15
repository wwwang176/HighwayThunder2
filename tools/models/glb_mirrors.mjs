// Door mirrors added into a car model's body, in its GLB as it is (no Blender rebuild, which can move the rest of the
// body): the JDM's own (its body's paint triangles in FROM, each side), moved and scaled onto this car's window sills
// (TO) - part of the `body` mesh's paint primitive (one draw with the body), every vertex reading BLACK_UV: the
// mirrors black in every livery.
//
//   node tools/models/glb_mirrors.mjs public/models/muscle-car.glb [--from public/models/jdm.glb] [--out OUT.glb]
//
// Measures in the files' space (nose toward -Z, y up, the right side; the left mirrored). What it added is kept in
// `extras.mirrors` (run again: undone, done again).
import fs from 'fs';

/** A texel black (at most 23 of 255) in every livery of the muscle car's six, 12 px round. */
const BLACK_UV = [76.5 / 1024, 224.5 / 1024];
/** The JDM's mirrors: its paint triangles wholly in this box (|x| over `x`), and the point they're placed by. */
const FROM = { x: 0.735, y: [0.25, 0.42], z: [-0.53, -0.34], at: [0.762, 0.285, -0.43] };
/** Where that point goes on this car (|x|, y, z: the mirror ahead of the side window, its foot on the door's shoulder) and the mirrors' size here. */
const TO = { at: [0.8, 0.3, -0.49], scale: 1.25 };

const args = process.argv.slice(2);
const target = args[0];
const opt = (k, d) => (args.includes(k) ? args[args.indexOf(k) + 1] : d);
const from = opt('--from', 'public/models/jdm.glb');
const out = opt('--out', target);

const load = (file) => {
  const buf = fs.readFileSync(file);
  const jlen = buf.readUInt32LE(12);
  const json = JSON.parse(buf.slice(20, 20 + jlen).toString());
  const binLen = buf.readUInt32LE(20 + jlen);
  const bin = buf.slice(28 + jlen, 28 + jlen + binLen);
  const read = (i) => {
    const a = json.accessors[i], v = json.bufferViews[a.bufferView];
    const n = { SCALAR: 1, VEC2: 2, VEC3: 3 }[a.type];
    const T = { 5126: Float32Array, 5125: Uint32Array, 5123: Uint16Array, 5121: Uint8Array }[a.componentType];
    if (v.byteStride && v.byteStride !== n * T.BYTES_PER_ELEMENT) throw new Error('interleaved attributes: not handled');
    const off = (v.byteOffset || 0) + (a.byteOffset || 0);
    return Array.from(new T(bin.buffer.slice(bin.byteOffset + off, bin.byteOffset + off + a.count * n * T.BYTES_PER_ELEMENT)));
  };
  const body = json.meshes[json.nodes.find((n) => n.name === 'body').mesh];
  const paint = body.primitives.find((p) => json.materials[p.material].name === 'paint');
  return { json, bin, read, paint };
};

// The JDM's mirror triangles.
const src = load(from);
const sp = src.read(src.paint.attributes.POSITION), sn = src.read(src.paint.attributes.NORMAL), si = src.read(src.paint.indices);
const inBox = (v) => {
  const x = Math.abs(sp[v * 3]), y = sp[v * 3 + 1], z = sp[v * 3 + 2];
  return x > FROM.x && y >= FROM.y[0] && y <= FROM.y[1] && z >= FROM.z[0] && z <= FROM.z[1];
};
const picked = [];
for (let t = 0; t < si.length; t += 3) if (inBox(si[t]) && inBox(si[t + 1]) && inBox(si[t + 2])) picked.push(si[t], si[t + 1], si[t + 2]);

// Onto this car.
const dst = load(target);
const { json, bin } = dst;
const accs = json.accessors, views = json.bufferViews, prim = dst.paint;
for (const k of [prim.attributes.POSITION, prim.attributes.NORMAL, prim.attributes.TEXCOORD_0, prim.indices]) {
  if (accs.filter((a) => a.bufferView === accs[k].bufferView).length !== 1) throw new Error('a shared buffer view: not handled');
}
let pos = dst.read(prim.attributes.POSITION), nor = dst.read(prim.attributes.NORMAL), uv = dst.read(prim.attributes.TEXCOORD_0), idx = dst.read(prim.indices);
const had = prim.extras?.mirrors; // (run again: what it added before dropped first)
if (had) {
  pos = pos.slice(0, had.vertices * 3); nor = nor.slice(0, had.vertices * 3); uv = uv.slice(0, had.vertices * 2);
  idx = idx.slice(0, had.indices);
}
const base = pos.length / 3, idxBase = idx.length;
const map = new Map();
for (const v of picked) {
  if (!map.has(v)) {
    const side = Math.sign(sp[v * 3]);
    const local = [Math.abs(sp[v * 3]) - FROM.at[0], sp[v * 3 + 1] - FROM.at[1], sp[v * 3 + 2] - FROM.at[2]];
    pos.push(side * (TO.at[0] + local[0] * TO.scale), TO.at[1] + local[1] * TO.scale, TO.at[2] + local[2] * TO.scale);
    nor.push(sn[v * 3], sn[v * 3 + 1], sn[v * 3 + 2]);
    uv.push(...BLACK_UV);
    map.set(v, pos.length / 3 - 1);
  }
  idx.push(map.get(v));
}
prim.extras = { ...(prim.extras || {}), mirrors: { vertices: base, indices: idxBase } };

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
console.log(`the mirrors: ${picked.length / 3} triangles, ${map.size} vertices from ${from} -> ${out}`);
