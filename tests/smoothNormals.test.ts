import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { smoothNormals } from '../src/vehicles/smoothNormals';

/** Two triangles sharing the edge x = 0 (z 0..1), the second folded `deg` degrees down about it. */
function fold(deg: number): THREE.BufferGeometry {
  const r = (deg * Math.PI) / 180;
  const g = new THREE.BufferGeometry();
  // prettier-ignore
  g.setAttribute('position', new THREE.Float32BufferAttribute([
    -1, 0, 0, 0, 0, 1, 0, 0, 0,
    0, 0, 0, 0, 0, 1, Math.cos(r), -Math.sin(r), 0,
  ], 3));
  g.computeVertexNormals();
  return g;
}

/** The normal at the corner (0, 0, 0) of each triangle. */
function cornerNormals(g: THREE.BufferGeometry): THREE.Vector3[] {
  const pos = g.getAttribute('position');
  const n = g.getAttribute('normal');
  const out: THREE.Vector3[] = [];
  for (let i = 0; i < pos.count; i++) if (Math.hypot(pos.getX(i), pos.getY(i), pos.getZ(i)) < 1e-6) out.push(new THREE.Vector3().fromBufferAttribute(n, i));
  return out;
}

describe('smoothNormals', () => {
  it('blends the normals across a gentle fold', () => {
    const [a, b] = cornerNormals(smoothNormals(fold(20), 50));
    expect(a.distanceTo(b)).toBeLessThan(1e-6);
    expect(a.y).toBeGreaterThan(0.98); // (halfway: 10 degrees off up)
  });

  it('keeps a sharp fold a crease', () => {
    const ns = cornerNormals(smoothNormals(fold(90), 50));
    expect(ns.length).toBe(2);
    expect(ns[0].angleTo(ns[1])).toBeGreaterThan(1.5);
  });

  it('gives a face of no area its own normal, not nothing', () => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 2, 0, 0], 3)); // (three in a row)
    g.setAttribute('normal', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1], 3));
    const n = smoothNormals(g, 50).getAttribute('normal');
    for (let i = 0; i < n.count; i++) expect(n.getZ(i)).toBe(1);
  });

  it('faces a backwards-wound face the way the file has it, blended with its neighbour', () => {
    const g = fold(20);
    const pos = g.getAttribute('position');
    // (the second triangle's last two corners swapped: wound backwards, its file normals still up)
    const p = (i: number) => [pos.getX(i), pos.getY(i), pos.getZ(i)];
    const swapped = [...p(0), ...p(1), ...p(2), ...p(3), ...p(5), ...p(4)];
    g.setAttribute('position', new THREE.Float32BufferAttribute(swapped, 3));
    const [a, b] = cornerNormals(smoothNormals(g, 50));
    expect(a.distanceTo(b)).toBeLessThan(1e-6);
    expect(a.y).toBeGreaterThan(0.98);
  });

  it('blends corners a little apart when told to weld them', () => {
    const g = fold(20);
    const pos = g.getAttribute('position');
    // (the second triangle's corner at the origin moved 1.5 cm along: no longer the first's point)
    for (let i = 3; i < 6; i++) if (Math.hypot(pos.getX(i), pos.getY(i), pos.getZ(i)) < 1e-6) pos.setZ(i, 0.015);
    const n = (w: number, i: number) => new THREE.Vector3().fromBufferAttribute(smoothNormals(g, 50, w).getAttribute('normal'), i);
    const at = [0, 1, 2].find((i) => Math.hypot(pos.getX(i), pos.getY(i), pos.getZ(i)) < 1e-6)!;
    const moved = [3, 4, 5].find((i) => Math.abs(pos.getZ(i) - 0.015) < 1e-6)!;
    expect(n(0, at).distanceTo(n(0, moved))).toBeGreaterThan(0.1); // (apart: each its own face's)
    expect(n(0.02, at).distanceTo(n(0.02, moved))).toBeLessThan(1e-6);
  });

  it('keeps a flat face flat', () => {
    for (const n of cornerNormals(smoothNormals(fold(0), 50))) expect(n.y).toBeCloseTo(1, 6);
  });
});
