// Door handles added to a car model's GLB as it is (no Blender rebuild, which can move the rest of the body): short
// dark bars on its doors, both sides, as the police SUV's - the JDM's generated ones were its body's own vertices
// joined into one long ridge (glb_crease.mjs pressed them back into the doors; these stand in their place).
//
//   node tools/models/glb_handles.mjs public/models/jdm.glb [--out OUT.glb]
//
// Each handle: a bar `LEN` m along, `HIGH` up, standing `OUT` m out of the door skin (|x| SKIN) and sunk `IN` into it,
// its outer face `BEVEL` m smaller all round (its edges softened), centred at HANDLES' (z along, y up) - where the
// generated handles' bumps were. A primitive of its own on the `body` mesh, material `handle` (near black, a little
// gloss); one already there is replaced (run again: the same file).
import fs from 'fs';

const SKIN = 0.796;
const HANDLES = [
  { z: 0.095, y: 0.172 }, // front door (its rear edge's end)
  { z: 0.945, y: 0.172 }, // rear door
];
const LEN = 0.17, HIGH = 0.035, OUT = 0.014, IN = 0.004, BEVEL = 0.006;
const COLOR = [0.03, 0.03, 0.032, 1];

const args = process.argv.slice(2);
const src = args[0];
const out = args.includes('--out') ? args[args.indexOf('--out') + 1] : src;

const buf = fs.readFileSync(src);
const jlen = buf.readUInt32LE(12);
const json = JSON.parse(buf.slice(20, 20 + jlen).toString());
const binLen = buf.readUInt32LE(20 + jlen);
let bin = buf.slice(28 + jlen, 28 + jlen + binLen);

// The bars' faces (flat shaded: four vertices a face), both sides.
const P = [], N = [], I = [];
const quad = (a, b, c, d, n) => {
  const k = P.length / 3;
  for (const v of [a, b, c, d]) P.push(...v);
  for (let i = 0; i < 4; i++) N.push(...n);
  I.push(k, k + 1, k + 2, k, k + 2, k + 3);
};
for (const side of [-1, 1]) {
  for (const h of HANDLES) {
    const xi = (SKIN - IN) * side, xo = (SKIN + OUT) * side;
    const z0 = h.z - LEN / 2, z1 = h.z + LEN / 2, y0 = h.y - HIGH / 2, y1 = h.y + HIGH / 2;
    const b = BEVEL;
    // inner (on the skin) and outer (smaller) rectangles: [z, y] corners
    const inner = [[z0, y0], [z1, y0], [z1, y1], [z0, y1]].map(([z, y]) => [xi, y, z]);
    const outer = [[z0 + b, y0 + b], [z1 - b, y0 + b], [z1 - b, y1 - b], [z0 + b, y1 - b]].map(([z, y]) => [xo, y, z]);
    // its outer face, facing out: wound counter-clockwise seen from outside (by its own normal, as the sides below)
    {
      const [a, b2, c] = outer;
      const e = [b2[0] - a[0], b2[1] - a[1], b2[2] - a[2]], f = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
      const nx = e[1] * f[2] - e[2] * f[1];
      quad(...(nx * side > 0 ? outer : [outer[0], outer[3], outer[2], outer[1]]), [side, 0, 0]);
    }
    // its four slanted sides
    const sides = [[0, 1], [1, 2], [2, 3], [3, 0]];
    for (const [p, q] of sides) {
      const a = inner[p], bq = inner[q], c = outer[q], d = outer[p];
      // the normal: across the edge, out of the bar
      const e = [bq[0] - a[0], bq[1] - a[1], bq[2] - a[2]], f = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
      let n = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]];
      const mid = [(a[0] + c[0]) / 2 - xi, (a[1] + c[1]) / 2 - h.y, (a[2] + c[2]) / 2 - h.z];
      const flip = n[0] * mid[0] + n[1] * mid[1] + n[2] * mid[2] < 0;
      const l = Math.hypot(...n);
      n = n.map((v) => (flip ? -v : v) / l);
      quad(...(flip ? [a, d, c, bq] : [a, bq, c, d]), n);
    }
  }
}

// Append them: positions, normals, indices (each 4-aligned) to the binary chunk.
const pad4 = (b) => (b.length % 4 ? Buffer.concat([b, Buffer.alloc(4 - (b.length % 4))]) : b);
bin = pad4(bin);
const views = json.bufferViews, accs = json.accessors;
const add = (data, target, type, componentType, extra = {}) => {
  const bytes = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  views.push({ buffer: 0, byteOffset: bin.length, byteLength: bytes.length, target });
  bin = pad4(Buffer.concat([bin, bytes]));
  accs.push({ bufferView: views.length - 1, componentType, count: data.length / (type === 'VEC3' ? 3 : 1), type, ...extra });
  return accs.length - 1;
};
const pos = new Float32Array(P), nor = new Float32Array(N), idx = new Uint16Array(I);
const min = [0, 1, 2].map((k) => Math.min(...P.filter((_, i) => i % 3 === k)));
const max = [0, 1, 2].map((k) => Math.max(...P.filter((_, i) => i % 3 === k)));
const aPos = add(pos, 34962, 'VEC3', 5126, { min, max });
const aNor = add(nor, 34962, 'VEC3', 5126);
const aIdx = add(idx, 34963, 'SCALAR', 5123);
let mat = json.materials.findIndex((m) => m.name === 'handle');
if (mat < 0) {
  json.materials.push({ name: 'handle', doubleSided: true, pbrMetallicRoughness: { baseColorFactor: COLOR, metallicFactor: 0.3, roughnessFactor: 0.45 } });
  mat = json.materials.length - 1;
}
const body = json.meshes[json.nodes.find((n) => n.name === 'body').mesh];
body.primitives = body.primitives.filter((p) => p.material !== mat); // (run again: replaced, not doubled)
body.primitives.push({ attributes: { POSITION: aPos, NORMAL: aNor }, indices: aIdx, material: mat });
json.buffers[0].byteLength = bin.length;

let text = JSON.stringify(json);
while (text.length % 4) text += ' ';
const jsonChunk = Buffer.from(text);
const head = Buffer.alloc(12), jh = Buffer.alloc(8), bh = Buffer.alloc(8);
head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(12 + 8 + jsonChunk.length + 8 + bin.length, 8);
jh.writeUInt32LE(jsonChunk.length, 0); jh.writeUInt32LE(0x4e4f534a, 4);
bh.writeUInt32LE(bin.length, 0); bh.writeUInt32LE(0x004e4942, 4);
fs.writeFileSync(out, Buffer.concat([head, jh, jsonChunk, bh, bin]));
console.log(`${HANDLES.length * 2} handles, ${pos.length / 3} vertices -> ${out}`);
