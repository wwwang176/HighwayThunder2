import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { keepHeights } from '../src/render/carReflections';

describe('keepHeights', () => {
  it('the world heights of what is drawn: each vertex, each instance, the parents moved', () => {
    const root = new THREE.Group();
    root.position.y = -15;
    const box = new THREE.Mesh(new THREE.BoxGeometry(1, 2, 1)); // y -1..1
    box.position.y = 3;
    const posts = new THREE.InstancedMesh(new THREE.BoxGeometry(0.1, 0.8, 0.1), undefined, 3); // y -0.4..0.4
    posts.setMatrixAt(0, new THREE.Matrix4().makeTranslation(5, 0.4, 0));
    posts.setMatrixAt(1, new THREE.Matrix4().makeTranslation(-5, 10.4, 0));
    posts.setMatrixAt(2, new THREE.Matrix4().makeTranslation(0, 99, 0));
    posts.count = 2; // (the third not drawn)
    const group = new THREE.Group();
    root.add(box, posts, group);
    keepHeights(root);
    expect(box.userData.heights).toEqual([-13, -11]);
    expect(posts.userData.heights[0]).toBeCloseTo(-15);
    expect(posts.userData.heights[1]).toBeCloseTo(-4.2);
    expect(group.userData.heights).toBeUndefined();
  });
});
