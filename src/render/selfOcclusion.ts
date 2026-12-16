import * as THREE from 'three';
import { HIGH_BEAM_DECAY } from '../vehicles/headlight';

/**
 * A car's body blocking its own reflections. The cars' reflections (carReflections) are maps drawn from the car's
 * middle with the car itself hidden, so a part looks through its own body into the map: the rear deck, the wing and the
 * bumper reflecting what is ahead of the nose (a wall the headlights light up) as if the cabin were not there.
 *
 * Each vertex of a model's body has its view of the sphere: from it, the directions its own body is in the way of
 * (rays cast against the body's triangles, BAKE.rays of them), kept as 9 spherical-harmonic numbers of how blocked
 * each direction is (0 open, 1 blocked: a geometry without them reads 0s, nothing blocked), in the mesh's own frame.
 * A part's reflection read from the map along a direction is dimmed by how blocked that direction is from it - the
 * direction the map is read in (after the stretch), not the mirror's.
 *
 * Worked out once per model, ahead of time (lab/occlusion-bake.html), into `<model>.occ.bin` beside its file; loaded
 * with the model (carModels). A file made for other vertices than the model's now (the model remade: the hash of
 * its vertices differs) is not used - the model's reflections as without it, and a warning.
 */
export const BAKE = {
  /** Rays from each vertex, spread evenly over the sphere. */
  rays: 1024,
  /** How far a ray looks for the body (m; longer than any model). */
  reach: 20,
  /** A ray's start off the surface along its normal (m): not hitting its own triangle. */
  lift: 0.012,
};

/**
 * How blocked a direction reads (the numbers smooth: a few tenths blocked where it is all open or all blocked) eased
 * into dimming: from `from` blocked none, to `to` blocked all.
 */
export const SELF_OCCLUSION = {
  from: 0.35,
  to: 0.85,
};
const EDGES: THREE.IUniform<THREE.Vector2> = { value: new THREE.Vector2(SELF_OCCLUSION.from, SELF_OCCLUSION.to) };

/** SELF_OCCLUSION changed (the tuning panel). */
export function retuneSelfOcclusion(): void {
  EDGES.value.set(SELF_OCCLUSION.from, Math.max(SELF_OCCLUSION.from + 0.01, SELF_OCCLUSION.to));
}

/** A model's meshes in the order their numbers are kept: its parts' (body, cabin) meshes, each tree in turn. */
export function bakedMeshes(parts: (THREE.Object3D | null)[]): THREE.Mesh[] {
  const out: THREE.Mesh[] = [];
  for (const p of parts) {
    p?.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh && m.geometry.getAttribute('position')) out.push(m);
    });
  }
  return out;
}

/** The meshes' vertices' hash: what a file's numbers were made for. */
export function vertexHash(meshes: THREE.Mesh[]): number {
  let h = 0x811c9dc5;
  const mix = (v: number) => {
    h ^= v & 0xffff;
    h = Math.imul(h, 0x01000193);
    h ^= v >>> 16;
    h = Math.imul(h, 0x01000193);
  };
  for (const m of meshes) {
    const pos = m.geometry.getAttribute('position');
    mix(pos.count);
    for (let i = 0; i < pos.count; i++) for (let k = 0; k < 3; k++) mix(Math.round(pos.getComponent(i, k) * 1e4) | 0);
  }
  return h >>> 0;
}

// ---- Rays against the body: a bounding-volume tree of its triangles. ----

interface Node {
  lo: Float32Array;
  hi: Float32Array;
  a: Node | null;
  b: Node | null;
  start: number;
  count: number;
}

class Triangles {
  readonly order: Uint32Array;
  readonly root: Node;
  private readonly stack: Node[] = [];

  constructor(readonly v: Float32Array) {
    const n = v.length / 9;
    this.order = new Uint32Array(n).map((_, i) => i);
    const mid = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) mid[i * 3 + k] = (v[i * 9 + k] + v[i * 9 + 3 + k] + v[i * 9 + 6 + k]) / 3;
    this.root = this.build(0, n, mid);
  }

  private build(start: number, count: number, mid: Float32Array): Node {
    const lo = new Float32Array([Infinity, Infinity, Infinity]);
    const hi = new Float32Array([-Infinity, -Infinity, -Infinity]);
    for (let i = start; i < start + count; i++) {
      const t = this.order[i] * 9;
      for (let c = 0; c < 9; c++) {
        lo[c % 3] = Math.min(lo[c % 3], this.v[t + c]);
        hi[c % 3] = Math.max(hi[c % 3], this.v[t + c]);
      }
    }
    const node: Node = { lo, hi, a: null, b: null, start, count };
    if (count <= 4) return node;
    const ext = [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]];
    const axis = ext[0] > ext[1] ? (ext[0] > ext[2] ? 0 : 2) : ext[1] > ext[2] ? 1 : 2;
    const part = Array.from(this.order.subarray(start, start + count)).sort((p, q) => mid[p * 3 + axis] - mid[q * 3 + axis]);
    this.order.set(part, start);
    const half = count >> 1;
    node.a = this.build(start, half, mid);
    node.b = this.build(start + half, count - half, mid);
    return node;
  }

  /** Whether a ray from `o` along `d` (unit) meets a triangle within `reach`. */
  blocked(o: ArrayLike<number>, d: ArrayLike<number>, reach: number): boolean {
    const ix = 1 / d[0], iy = 1 / d[1], iz = 1 / d[2];
    const stack = this.stack;
    stack.length = 0;
    stack.push(this.root);
    while (stack.length) {
      const n = stack.pop()!;
      let t0 = 0, t1 = reach;
      let a = (n.lo[0] - o[0]) * ix, b = (n.hi[0] - o[0]) * ix;
      t0 = Math.max(t0, Math.min(a, b)); t1 = Math.min(t1, Math.max(a, b));
      a = (n.lo[1] - o[1]) * iy; b = (n.hi[1] - o[1]) * iy;
      t0 = Math.max(t0, Math.min(a, b)); t1 = Math.min(t1, Math.max(a, b));
      a = (n.lo[2] - o[2]) * iz; b = (n.hi[2] - o[2]) * iz;
      t0 = Math.max(t0, Math.min(a, b)); t1 = Math.min(t1, Math.max(a, b));
      if (t1 < t0) continue;
      if (n.a) {
        stack.push(n.a, n.b!);
        continue;
      }
      for (let i = n.start; i < n.start + n.count; i++) if (this.hits(this.order[i] * 9, o, d, reach)) return true;
    }
    return false;
  }

  private hits(t: number, o: ArrayLike<number>, d: ArrayLike<number>, reach: number): boolean {
    const v = this.v;
    const ax = v[t], ay = v[t + 1], az = v[t + 2];
    const e1x = v[t + 3] - ax, e1y = v[t + 4] - ay, e1z = v[t + 5] - az;
    const e2x = v[t + 6] - ax, e2y = v[t + 7] - ay, e2z = v[t + 8] - az;
    const px = d[1] * e2z - d[2] * e2y, py = d[2] * e2x - d[0] * e2z, pz = d[0] * e2y - d[1] * e2x;
    const det = e1x * px + e1y * py + e1z * pz;
    if (Math.abs(det) < 1e-12) return false;
    const f = 1 / det;
    const sx = o[0] - ax, sy = o[1] - ay, sz = o[2] - az;
    const u = f * (sx * px + sy * py + sz * pz);
    if (u < 0 || u > 1) return false;
    const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x;
    const w = f * (d[0] * qx + d[1] * qy + d[2] * qz);
    if (w < 0 || u + w > 1) return false;
    const s = f * (e2x * qx + e2y * qy + e2z * qz);
    return s > 1e-5 && s < reach;
  }
}

/** The 9 real spherical harmonics (bands 0-2) of unit direction (x, y, z), into `out`. */
function harmonics(x: number, y: number, z: number, out: Float64Array): void {
  out[0] = 0.282095;
  out[1] = 0.488603 * y;
  out[2] = 0.488603 * z;
  out[3] = 0.488603 * x;
  out[4] = 1.092548 * x * y;
  out[5] = 1.092548 * y * z;
  out[6] = 0.315392 * (3 * z * z - 1);
  out[7] = 1.092548 * x * z;
  out[8] = 0.546274 * (x * x - y * y);
}

/**
 * Each of `meshes`' vertices' view of the sphere (BAKE): 9 numbers a vertex, in its mesh's frame, the body all of
 * them (in `root`'s frame). `progress`: a share done, now and then (awaited: a page drawing it).
 */
export async function bakeSelfOcclusion(root: THREE.Object3D, meshes: THREE.Mesh[], progress?: (done: number) => Promise<void>): Promise<Float32Array[]> {
  root.updateMatrixWorld(true);
  const toRoot = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const frames = meshes.map((m) => new THREE.Matrix4().multiplyMatrices(toRoot, m.matrixWorld));
  const corners: number[] = [];
  const p = new THREE.Vector3();
  meshes.forEach((m, j) => {
    const pos = m.geometry.getAttribute('position');
    const idx = m.geometry.getIndex();
    const n = idx ? idx.count : pos.count;
    for (let i = 0; i < n; i++) {
      p.fromBufferAttribute(pos, idx ? idx.getX(i) : i).applyMatrix4(frames[j]);
      corners.push(p.x, p.y, p.z);
    }
  });
  const body = new Triangles(new Float32Array(corners));
  const dirs: THREE.Vector3[] = [];
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < BAKE.rays; i++) {
    const y = 1 - (2 * (i + 0.5)) / BAKE.rays;
    const r = Math.sqrt(1 - y * y);
    dirs.push(new THREE.Vector3(Math.cos(golden * i) * r, y, Math.sin(golden * i) * r));
  }
  const weight = (4 * Math.PI) / BAKE.rays;
  const total = meshes.reduce((s, m) => s + m.geometry.getAttribute('position').count, 0);
  let done = 0;
  const n = new THREE.Vector3();
  const local = new THREE.Vector3();
  const back = new THREE.Matrix4();
  const y = new Float64Array(9);
  const o = new Float64Array(3);
  const d = new Float64Array(3);
  const out: Float32Array[] = [];
  for (let j = 0; j < meshes.length; j++) {
    const g = meshes[j].geometry;
    const pos = g.getAttribute('position');
    const nor = g.getAttribute('normal');
    const normals = new THREE.Matrix3().getNormalMatrix(frames[j]);
    back.copy(frames[j]).invert();
    const sh = new Float32Array(pos.count * 9);
    for (let v = 0; v < pos.count; v++) {
      p.fromBufferAttribute(pos, v).applyMatrix4(frames[j]);
      if (nor) n.fromBufferAttribute(nor, v).applyMatrix3(normals).normalize();
      else n.set(0, 0, 0);
      for (const dir of dirs) {
        // (into the surface: blocked)
        const facing = dir.dot(n);
        let blocked = facing < -0.05;
        if (!blocked) {
          o[0] = p.x + n.x * BAKE.lift; o[1] = p.y + n.y * BAKE.lift; o[2] = p.z + n.z * BAKE.lift;
          d[0] = dir.x; d[1] = dir.y; d[2] = dir.z;
          blocked = body.blocked(o, d, BAKE.reach);
        }
        if (!blocked) continue;
        local.copy(dir).transformDirection(back);
        harmonics(local.x, local.y, local.z, y);
        for (let k = 0; k < 9; k++) sh[v * 9 + k] += y[k] * weight;
      }
      if (++done % 200 === 0) await progress?.(done / total);
    }
    out.push(sh);
  }
  return out;
}

// ---- The file: 'OCC1', the vertices' hash, the meshes' count, 9 scales, then per mesh its vertices' count and 9 bytes each. ----

const MAGIC = 0x3143434f; // 'OCC1'

export function encodeSelfOcclusion(hash: number, perMesh: Float32Array[]): ArrayBuffer {
  const scale = new Float32Array(9);
  for (const sh of perMesh) for (let i = 0; i < sh.length; i++) scale[i % 9] = Math.max(scale[i % 9], Math.abs(sh[i]));
  const bytes = perMesh.reduce((s, sh) => s + 4 + sh.length, 12 + 36);
  const buf = new ArrayBuffer(bytes);
  const dv = new DataView(buf);
  dv.setUint32(0, MAGIC, true);
  dv.setUint32(4, hash, true);
  dv.setUint32(8, perMesh.length, true);
  for (let k = 0; k < 9; k++) dv.setFloat32(12 + k * 4, scale[k], true);
  let at = 48;
  for (const sh of perMesh) {
    dv.setUint32(at, sh.length / 9, true);
    at += 4;
    for (let i = 0; i < sh.length; i++) dv.setInt8(at++, scale[i % 9] > 0 ? Math.round((sh[i] / scale[i % 9]) * 127) : 0);
  }
  return buf;
}

/** A file's numbers put on `meshes` (aOcc0..2) and their materials marked; false (nothing changed) if it isn't theirs. */
export function applySelfOcclusion(buf: ArrayBuffer, meshes: THREE.Mesh[]): boolean {
  const dv = new DataView(buf);
  if (buf.byteLength < 48 || dv.getUint32(0, true) !== MAGIC) return false;
  if (dv.getUint32(4, true) !== vertexHash(meshes) || dv.getUint32(8, true) !== meshes.length) return false;
  const scale = Array.from({ length: 9 }, (_, k) => dv.getFloat32(12 + k * 4, true) / 127);
  let at = 48;
  const sets: Float32Array[][] = [];
  for (const m of meshes) {
    const count = dv.getUint32(at, true);
    at += 4;
    if (count !== m.geometry.getAttribute('position').count) return false;
    const three = [0, 1, 2].map(() => new Float32Array(count * 3));
    for (let v = 0; v < count; v++) for (let k = 0; k < 9; k++) three[Math.floor(k / 3)][v * 3 + (k % 3)] = dv.getInt8(at++) * scale[k];
    sets.push(three);
  }
  meshes.forEach((m, i) => {
    sets[i].forEach((a, k) => m.geometry.setAttribute(OCC_NAMES[k], new THREE.BufferAttribute(a, 3)));
    for (const mat of ([] as THREE.Material[]).concat(m.material)) markSelfOccluded(mat);
  });
  return true;
}

const OCC_NAMES = ['aOcc0', 'aOcc1', 'aOcc2'] as const;

/** A geometry's view of the sphere all open (nothing blocked): for parts drawn in a marked material without one of their own. */
export function openSelfOcclusion(g: THREE.BufferGeometry): void {
  const n = g.getAttribute('position').count;
  for (const name of OCC_NAMES) g.setAttribute(name, new THREE.BufferAttribute(new Float32Array(n * 3), 3));
}

/** Evenly spread directions (a Fibonacci sphere): the turned numbers' sums (turnSelfOcclusion). */
const SPREAD = (() => {
  const out: THREE.Vector3[] = [];
  const n = 256;
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < n; i++) {
    const y = 1 - (2 * (i + 0.5)) / n;
    const r = Math.sqrt(1 - y * y);
    out.push(new THREE.Vector3(Math.cos(golden * i) * r, y, Math.sin(golden * i) * r));
  }
  return out;
})();

/**
 * A geometry's view of the sphere (if it has one) for its vertices moved into another frame by `matrix` (as
 * applyMatrix4 moves them: a part baked into its vehicle's space) - its numbers in the new frame. A matrix that only
 * moves and evenly scales leaves them as they are.
 */
export function turnSelfOcclusion(g: THREE.BufferGeometry, matrix: THREE.Matrix4): void {
  const a = OCC_NAMES.map((n) => g.getAttribute(n));
  if (a.some((x) => !x)) return;
  const e = matrix.elements;
  const s = Math.hypot(e[0], e[1], e[2]);
  const even = [0, 1, 2, 4, 5, 6, 8, 9, 10].every((k) => Math.abs(e[k] - (k % 5 === 0 ? s : 0)) < 1e-6 * Math.max(1, s));
  if (even) return;
  // c'_i = sum over directions d of Y_i(d) f(d back in the old frame): f's numbers in the old frame, 9 x 9.
  const back = new THREE.Matrix3().setFromMatrix4(matrix).invert();
  const w = (4 * Math.PI) / SPREAD.length;
  const turn = new Float64Array(81);
  const yNew = new Float64Array(9);
  const yOld = new Float64Array(9);
  const old = new THREE.Vector3();
  for (const d of SPREAD) {
    harmonics(d.x, d.y, d.z, yNew);
    old.copy(d).applyMatrix3(back).normalize();
    harmonics(old.x, old.y, old.z, yOld);
    for (let i = 0; i < 9; i++) for (let k = 0; k < 9; k++) turn[i * 9 + k] += w * yNew[i] * yOld[k];
  }
  const c = new Float64Array(9);
  const n = a[0]!.count;
  const out = OCC_NAMES.map(() => new Float32Array(n * 3));
  for (let v = 0; v < n; v++) {
    for (let k = 0; k < 9; k++) c[k] = a[Math.floor(k / 3)]!.getComponent(v, k % 3);
    for (let i = 0; i < 9; i++) {
      let sum = 0;
      for (let k = 0; k < 9; k++) sum += turn[i * 9 + k] * c[k];
      out[Math.floor(i / 3)][v * 3 + (i % 3)] = sum;
    }
  }
  OCC_NAMES.forEach((name, k) => g.setAttribute(name, new THREE.BufferAttribute(out[k], 3)));
}

/** A geometry's view of the sphere copied onto `to` (its vertices the same, in the same order), or all open if it has none. */
export function copySelfOcclusion(from: THREE.BufferGeometry, to: THREE.BufferGeometry): void {
  if (!from.getAttribute('aOcc0')) return openSelfOcclusion(to);
  for (const name of OCC_NAMES) to.setAttribute(name, (from.getAttribute(name) as THREE.BufferAttribute).clone());
}

/**
 * A material whose parts all carry their view of the sphere (or are given an open one): its lights read it
 * (selfOccludeLights), its reflection's copy too. Once its shader changes are set.
 */
export function markSelfOccluded(m: THREE.Material): void {
  m.userData.selfOcclusion = true;
  selfOccludeLights(m);
}

/** Whether a material's parts carry their view of the sphere (applySelfOcclusion): its reflection's copy reads it. */
export function selfOccluded(m: THREE.Material): boolean {
  return !!m.userData.selfOcclusion;
}

// ---- The shader: a marked material's own (its lights), its reflection's copies (carReflections: the map). ----

const DEFINE = '#define SELF_OCCLUSION\n';
const POINT_INFO = 'getPointLightInfo( pointLight, geometryPosition, directLight );';
const SPOT_INFO = 'getSpotLightInfo( spotLight, geometryPosition, directLight );';
/** A car's lamp's spot light (headlight: decay HEADLIGHT_DECAY to HIGH_BEAM_DECAY) by its decay under this; the street lamps', the helicopter's 1.6. */
const CAR_LAMP_DECAY = HIGH_BEAM_DECAY + 0.01;

const VERTEX_PARS = `
attribute vec3 aOcc0;
attribute vec3 aOcc1;
attribute vec3 aOcc2;
varying vec3 vOcc0;
varying vec3 vOcc1;
varying vec3 vOcc2;
varying mat3 vOccLocal;
`;
const VERTEX_AT = '#include <begin_vertex>';
const VERTEX = `${VERTEX_AT}
	vOcc0 = aOcc0;
	vOcc1 = aOcc1;
	vOcc2 = aOcc2;
	mat3 occFrame = mat3( modelMatrix );
	#ifdef USE_INSTANCING
		occFrame = occFrame * mat3( instanceMatrix );
	#endif
	vOccLocal = inverse( occFrame );`;
const FRAGMENT_PARS = `
varying vec3 vOcc0;
varying vec3 vOcc1;
varying vec3 vOcc2;
varying mat3 vOccLocal;
uniform vec2 selfOccEdges;
float selfOccOpen( const in vec3 worldDir ) {
	vec3 d = normalize( vOccLocal * worldDir );
	float x = d.x, y = d.y, z = d.z;
	float blocked = vOcc0.x * 0.282095 + vOcc0.y * 0.488603 * y + vOcc0.z * 0.488603 * z
		+ vOcc1.x * 0.488603 * x + vOcc1.y * 1.092548 * x * y + vOcc1.z * 1.092548 * y * z
		+ vOcc2.x * 0.315392 * ( 3.0 * z * z - 1.0 ) + vOcc2.y * 1.092548 * x * z + vOcc2.z * 0.546274 * ( x * x - y * y );
	return 1.0 - smoothstep( selfOccEdges.x, selfOccEdges.y, blocked );
}
`;

/** The map's colour read along world direction `dir` into `color` (a vec4), dimmed where its own body blocks it. */
export function selfOcclusionDim(color: string, dir: string): string {
  return `#ifdef SELF_OCCLUSION\n\t\t\t${color}.rgb *= selfOccOpen( ${dir} );\n\t\t\t#endif`;
}

/** A marked material's reflection copy's shader given its view of the sphere (its fragment reads selfOccOpen where its map is read). */
export function withSelfOcclusion(shader: THREE.WebGLProgramParametersWithUniforms): void {
  if (shader.fragmentShader.startsWith(DEFINE)) return; // (given it already: its material's own, under a copy's)
  shader.uniforms.selfOccEdges = EDGES;
  const v = shader.vertexShader.replace(VERTEX_AT, VERTEX);
  if (v === shader.vertexShader) throw new Error('selfOcclusion: three\'s vertex chunk changed');
  shader.vertexShader = `${VERTEX_PARS}${v}`;
  let f = shader.fragmentShader.replace('#include <lights_fragment_begin>', THREE.ShaderChunk.lights_fragment_begin);
  if (!f.includes(POINT_INFO) || !f.includes(SPOT_INFO)) throw new Error('selfOcclusion: three\'s light code changed');
  const dim = 'directLight.color *= selfOccOpen( inverseTransformDirection( directLight.direction, viewMatrix ) );';
  f = f.replace(POINT_INFO, `${POINT_INFO}\n\t\t${dim}`);
  f = f.replace(SPOT_INFO, `${SPOT_INFO}\n\t\tif ( spotLight.decay < ${CAR_LAMP_DECAY.toFixed(3)} ) ${dim}`);
  shader.fragmentShader = `${DEFINE}${FRAGMENT_PARS}${f}`;
}

/**
 * A marked material's own shader given its view of the sphere: the lights low and near - a point light (a police
 * car's beacon), a car's lamps (the rivals', the player's) - not lighting it through its own body. Not the other spot
 * lights: the view's 9 numbers too blurred for the street lamps high over it (the body ahead of a part blurs over
 * them). Again after anything that sets its shader anew.
 */
export function selfOccludeLights(m: THREE.Material): void {
  if (!selfOccluded(m) || hooked.has(m)) return;
  const own = m.onBeforeCompile;
  const ownKey = m.customProgramCacheKey;
  // (three's own key is the shader change's text: its own, not this one's - the same for every material)
  const key = ownKey === THREE.Material.prototype.customProgramCacheKey ? () => own.toString() : ownKey.bind(m);
  m.onBeforeCompile = (shader, renderer) => {
    own.call(m, shader, renderer);
    withSelfOcclusion(shader);
  };
  m.customProgramCacheKey = () => `${key()}|selfOcclusion`;
  hooked.set(m, own);
}
/** The marked materials given it (selfOccludeLights), each by its shader changes before. */
const hooked = new WeakMap<THREE.Material, THREE.Material['onBeforeCompile']>();

/** A material's shader changes but its view of the sphere's (selfOccludeLights): three's own, for one that has none else. */
export function ownCompile(m: THREE.Material): THREE.Material['onBeforeCompile'] {
  return hooked.get(m) ?? m.onBeforeCompile;
}
