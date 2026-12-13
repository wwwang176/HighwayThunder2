import * as THREE from 'three';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * A low-poly body's normals smoothed across its gentle folds (a fold under `creaseDeg` degrees: its faces' normals
 * blended at the corners they share; a sharper one kept a crease), each face's share by its area (three's
 * toCreasedNormals counts every face alike: a sliver beside a big face bent its corner as much, a bright or dark
 * triangle on the panel). Flat faces lit and reflecting as curved panels. A new geometry, indexed as `g` was
 * (vertices shared where all their attributes are).
 */
export function smoothNormals(g: THREE.BufferGeometry, creaseDeg: number): THREE.BufferGeometry {
  const flat = g.index ? g.toNonIndexed() : g.clone();
  const pos = flat.getAttribute('position');
  const faces = pos.count / 3;
  const cos = Math.cos((creaseDeg * Math.PI) / 180);
  const area = new Float64Array(faces * 3); // (each face's normal, its length twice its area)
  const unit = new Float64Array(faces * 3);
  const own = flat.getAttribute('normal'); // (the file's)
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  for (let f = 0; f < faces; f++) {
    a.fromBufferAttribute(pos, 3 * f);
    b.fromBufferAttribute(pos, 3 * f + 1).sub(a);
    c.fromBufferAttribute(pos, 3 * f + 2).sub(a);
    b.cross(c);
    // Facing the way the file's normals have it, whatever its corners' order: every car's paint has a few faces
    // wound backwards (the jdm's 23 - one on its roof), drawn right by the file's normals, but by their winding
    // facing in - dark, and kept out of their neighbours' blend.
    if (own) {
      let d = 0;
      for (let k = 3 * f; k < 3 * f + 3; k++) d += b.x * own.getX(k) + b.y * own.getY(k) + b.z * own.getZ(k);
      if (d < 0) b.negate();
    }
    area.set([b.x, b.y, b.z], 3 * f);
    const l = b.length() || 1;
    unit.set([b.x / l, b.y / l, b.z / l], 3 * f);
  }
  // The corners at each place (to 0.1 mm).
  const at = new Map<string, number[]>();
  const key = (i: number) => `${Math.round(pos.getX(i) * 1e4)},${Math.round(pos.getY(i) * 1e4)},${Math.round(pos.getZ(i) * 1e4)}`;
  for (let i = 0; i < pos.count; i++) {
    const k = key(i);
    const list = at.get(k);
    if (list) list.push(i);
    else at.set(k, [i]);
  }
  const normal = new Float32Array(pos.count * 3); // (a corner of a face of no area keeps the file's - see below)
  for (let i = 0; i < pos.count; i++) {
    const f = Math.floor(i / 3);
    let x = 0;
    let y = 0;
    let z = 0;
    for (const j of at.get(key(i))!) {
      const h = Math.floor(j / 3);
      if (unit[3 * f] * unit[3 * h] + unit[3 * f + 1] * unit[3 * h + 1] + unit[3 * f + 2] * unit[3 * h + 2] < cos) continue;
      x += area[3 * h];
      y += area[3 * h + 1];
      z += area[3 * h + 2];
    }
    const l = Math.hypot(x, y, z);
    // (a face of no area - the jdm's paint has some - has no way it faces, not even its own: its corner's normal
    // nothing, normalised to NaN in the shader, which the bloom smeared over the whole screen, black)
    if (l > 1e-12) normal.set([x / l, y / l, z / l], 3 * i);
    else if (own && Math.hypot(own.getX(i), own.getY(i), own.getZ(i)) > 0.5) normal.set([own.getX(i), own.getY(i), own.getZ(i)], 3 * i);
    else normal.set([0, 1, 0], 3 * i); // (the file's none either)
  }
  flat.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
  if (!g.index) return flat;
  const out = mergeVertices(flat);
  flat.dispose();
  return out;
}

/**
 * Glass's normals tipped out from its middle (its box's; `k` at its edges: across fully, along half) - a windscreen
 * modelled as one flat face, a flat mirror, reflecting as a curved one.
 */
export function bulgeNormals(g: THREE.BufferGeometry, k: number): void {
  g.computeBoundingBox();
  const box = g.boundingBox!;
  const mid = box.getCenter(new THREE.Vector3());
  const half = box.getSize(new THREE.Vector3()).multiplyScalar(0.5);
  const pos = g.getAttribute('position');
  const n = g.getAttribute('normal');
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(n, i);
    v.x += (k * (pos.getX(i) - mid.x)) / (half.x || 1);
    v.z += (k * 0.5 * (pos.getZ(i) - mid.z)) / (half.z || 1);
    v.normalize();
    n.setXYZ(i, v.x, v.y, v.z);
  }
  n.needsUpdate = true;
}
