import * as THREE from 'three';
import { BRAKE3_OFF, BRAKE_DIM, BRAKE_ON, type VehicleLights } from '../vehicles/models';
import { leaveOutOfReflections } from './carReflections';
import { GLOW_ATTRIBUTE, glowMaterial, type GlowKind } from './heatGlow';
import { depthSide, isPlain, plainGeometry, plainMaterial, shadowGeometry, shadowMaterial, SHADOW_LAYER, type Part } from './plainParts';

export { SHADOW_LAYER };

/** How BodyInstances.add drew a vehicle: in view, casting a shadow (both, either, or 0: not at all). */
export const SEEN = 1;
export const CASTS = 2;
/** ... and within begin's `near` (drawn in the reflections too). */
export const NEAR = 4;

/** A vehicle's small parts' materials (wheels, tyres, brakes, calipers): not in the cars' reflections (a pool of them merged: plainPool). */
const SMALL_PART = /^(tyre|wheel_|caliper|npc_wheel)/;
const AT = new THREE.Matrix4();
const SPHERE = new THREE.Sphere();
const IDENTITY = new THREE.Matrix4();

/** One instanced mesh: a geometry in a material, as many times as vehicles show it this frame. */
interface Pool {
  mesh: THREE.InstancedMesh;
  n: number;
  /** Of those, the first so many within begin's `near` (kept first: the reflections draw only them - reflected). */
  near: number;
  /** A glowing part's (render/heatGlow): each instance's glow. */
  glow?: THREE.InstancedBufferAttribute;
}

/** A part of a template: where it sits on the vehicle, its pool (a brake light two: dim and on). */
interface Piece {
  local: THREE.Matrix4;
  pool: Pool;
  on?: Pool;
  role: 'body' | 'L' | 'R' | 'B' | 'C';
}

/**
 * A vehicle model as drawn: its parts (its plain ones as one a side: plainMaterial), and its shadow casters as one a
 * side they draw into the shadow maps (a shadow is the same whatever the paint: only where the part is, and which
 * of its faces). Models with the same parts in other paint share those pools.
 */
interface Template {
  pieces: Piece[];
  shadows: Pool[];
  bounds: THREE.Sphere; // template space
}

/**
 * Vehicles drawn instanced: each part of a vehicle model (its compacted template's meshes) one InstancedMesh for
 * every vehicle showing it, so draw calls go by kinds of part, not by vehicles (89 cars of 8 parts each were ~700
 * draws). Refilled every frame (begin, add each vehicle, end), the lights by their state (indicators shown when
 * on, brake lights dim or on). Culled by vehicle: drawn if in the camera's view; casting shadows (a second set of
 * pools, on SHADOW_LAYER: only the shadow-casting lights see it) if in such a light's reach - an InstancedMesh
 * isn't culled by the lights itself, and every one in view drew into each headlight's shadow map.
 */
export class BodyInstances {
  private readonly templates = new Map<string, Template>();
  private readonly pools = new Map<string, Pool>();
  private readonly frustum = new THREE.Frustum();
  private readonly lightFrusta: THREE.Frustum[] = [];
  private cull = false;
  /** Drawn too, out of the view: those within this (the cars round the player, in its reflections - only they there). */
  private near: THREE.Sphere | null = null;

  constructor(
    private readonly scene: THREE.Scene,
    private readonly capacity = 32,
  ) {}

  /**
   * Start a frame; with a camera, vehicles out of its view are left out. Vehicles cast shadows only for
   * `shadowLights` (their shadow cameras made to see SHADOW_LAYER), where those reach. `near`: those within it drawn
   * too, in view or not (seen in the player car's reflections - carReflections).
   */
  begin(camera?: THREE.Camera, shadowLights: THREE.SpotLight[] = [], near: THREE.Sphere | null = null): void {
    for (const p of this.pools.values()) p.n = p.near = 0;
    this.cull = !!camera;
    this.near = near;
    if (camera) {
      camera.updateMatrixWorld();
      AT.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      this.frustum.setFromProjectionMatrix(AT);
    }
    this.lightFrusta.length = 0;
    for (const l of shadowLights) {
      if (!l.castShadow || !l.visible) continue;
      l.updateWorldMatrix(true, false);
      l.target.updateWorldMatrix(true, false);
      l.shadow.updateMatrices(l);
      l.shadow.camera.layers.enable(SHADOW_LAYER);
      this.lightFrusta.push(l.shadow.getFrustum());
    }
  }

  /**
   * A vehicle of model `key` (its template `root`, the first time) at `matrix`, its lights as `lights`.
   * How it is drawn (SEEN: in view; CASTS: casting a shadow; NEAR: in the reflections too; 0: not at all). `as`: a
   * part of a vehicle already added inside its bounds (a wheel) - drawn as that was, not culled itself: what is
   * outside the view or a beam is not seen there either way. `glow`: its glowing parts' (render/heatGlow; a wheel's
   * hot brake), 0 to 1.
   */
  add(key: string, root: THREE.Object3D, matrix: THREE.Matrix4, lights: VehicleLights, as?: number, glow = 0): number {
    const t = this.templates.get(key) ?? this.register(key, root);
    let seen: boolean;
    let casts: boolean;
    let near: boolean;
    if (as === undefined) {
      SPHERE.copy(t.bounds).applyMatrix4(matrix);
      near = !!this.near?.intersectsSphere(SPHERE);
      seen = !this.cull || near || this.frustum.intersectsSphere(SPHERE);
      casts = false;
      for (const f of this.lightFrusta) if (f.intersectsSphere(SPHERE)) { casts = true; break; }
    } else {
      seen = (as & SEEN) !== 0;
      casts = (as & CASTS) !== 0;
      near = (as & NEAR) !== 0;
    }
    if (!seen && !casts) return 0;
    if (casts) for (const s of t.shadows) this.put(s, matrix, IDENTITY);
    if (!seen) return CASTS;
    const braking = lights.brake.length > 0 && lights.brake[0].material === BRAKE_ON;
    const left = lights.left.length > 0 && lights.left[0].visible;
    const right = lights.right.length > 0 && lights.right[0].visible;
    for (const p of t.pieces) {
      if ((p.role === 'L' && !left) || (p.role === 'R' && !right)) continue;
      this.put((p.role === 'B' || p.role === 'C') && braking ? p.on! : p.pool, matrix, p.local, glow, near);
    }
    return SEEN | (casts ? CASTS : 0) | (near ? NEAR : 0);
  }

  /**
   * The reflections being drawn (on) or the screen (off): with them, only the vehicles within begin's `near` - not
   * every one in the screen's view too, each kind of part a draw in every one of a map's faces (~30 a face; far ones
   * a dot or two in a 256 px face). Between end and the drawing.
   */
  reflected(on: boolean): void {
    for (const p of this.pools.values()) {
      const n = on ? p.near : p.n;
      p.mesh.count = n;
      p.mesh.visible = n > 0;
      // (and round its few, for the faces they are not in to leave it out: carReflections' reflectSphere - not three's
      // boundingSphere, which it sorts by on the screen too)
      if (on && n > 0) {
        const s = (p.mesh.userData.reflectSphere ??= new THREE.Sphere()) as THREE.Sphere;
        const g = p.mesh.geometry;
        if (!g.boundingSphere) g.computeBoundingSphere();
        s.makeEmpty();
        for (let i = 0; i < n; i++) s.union(SPHERE.copy(g.boundingSphere!).applyMatrix4(p.mesh.getMatrixAt(i, AT)));
      } else delete p.mesh.userData.reflectSphere;
    }
  }

  end(): void {
    for (const p of this.pools.values()) {
      p.mesh.count = p.n; // (drawn: this frame's, not its whole room)
      p.mesh.visible = p.n > 0;
      if (p.n === 0) continue;
      const m = p.mesh.instanceMatrix;
      m.clearUpdateRanges();
      m.addUpdateRange(0, p.n * 16);
      m.needsUpdate = true;
      if (p.glow) {
        p.glow.clearUpdateRanges();
        p.glow.addUpdateRange(0, p.n);
        p.glow.needsUpdate = true;
      }
    }
  }

  /** An instance into `pool`; `near` ones kept first (the one in their place moved to the end). */
  private put(pool: Pool, matrix: THREE.Matrix4, local: THREE.Matrix4, glow = 0, near = false): void {
    if (pool.n === pool.mesh.instanceMatrix.count) this.grow(pool);
    let at = pool.n++;
    if (near) {
      if (pool.near < at) {
        const m = pool.mesh.instanceMatrix.array;
        m.copyWithin(at * 16, pool.near * 16, pool.near * 16 + 16);
        pool.glow?.setX(at, pool.glow.getX(pool.near));
        at = pool.near;
      }
      pool.near++;
    }
    pool.glow?.setX(at, glow);
    pool.mesh.setMatrixAt(at, AT.multiplyMatrices(matrix, local));
  }

  private register(key: string, root: THREE.Object3D): Template {
    root.updateMatrixWorld(true);
    const toRoot = new THREE.Matrix4().copy(root.matrixWorld).invert();
    const pieces: Piece[] = [];
    const plain = new Map<THREE.Side, Part[]>();
    const casters = new Map<THREE.Side, Part[]>();
    const box = new THREE.Box3();
    root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const role = (m.userData.role as Piece['role'] | undefined) ?? 'body';
      const local = new THREE.Matrix4().multiplyMatrices(toRoot, m.matrixWorld);
      const material = m.material as THREE.Material;
      const glow = m.userData.glow as GlowKind | undefined;
      if (role === 'body' && m.castShadow) {
        const side = depthSide(material);
        (casters.get(side) ?? casters.set(side, []).get(side)!).push({ mesh: m, local });
      }
      if (role === 'body' && isPlain(material, glow)) (plain.get(material.side) ?? plain.set(material.side, []).get(material.side)!).push({ mesh: m, local });
      else {
        pieces.push({
          local,
          pool: this.pool(m.geometry, role === 'B' ? BRAKE_DIM : role === 'C' ? BRAKE3_OFF : material, false, glow),
          on: role === 'B' || role === 'C' ? this.pool(m.geometry, BRAKE_ON, false) : undefined,
          role,
        });
      }
      m.geometry.computeBoundingBox();
      box.union(m.geometry.boundingBox!.clone().applyMatrix4(local));
    });
    for (const [side, parts] of plain) pieces.push({ local: IDENTITY, pool: this.plainPool(side, parts), role: 'body' });
    const shadows = [...casters].map(([side, parts]) => this.shadowPool(side, parts));
    const t = { pieces, shadows, bounds: box.getBoundingSphere(new THREE.Sphere()) };
    this.templates.set(key, t);
    return t;
  }

  /** The pool of a model's plain parts on `side` as one (shared by every model with these parts so placed). */
  private plainPool(side: THREE.Side, parts: Part[]): Pool {
    const key = `plain|${side}|` + parts.map((p) => `${p.mesh.geometry.uuid}:${(p.mesh.material as THREE.Material).uuid}:${p.local.elements.join(',')}`).join(';');
    let p = this.pools.get(key);
    if (!p) {
      p = { mesh: this.make(plainGeometry(parts), plainMaterial(side), false, this.capacity), n: 0, near: 0 };
      // (a wheel's rim, spokes, hub, lugs as one: its material unnamed - left out of the reflections as its parts would be)
      if (parts.every((q) => SMALL_PART.test((q.mesh.material as THREE.Material).name))) leaveOutOfReflections(p.mesh);
      this.pools.set(key, p);
      this.scene.add(p.mesh);
    }
    return p;
  }

  /** The pool of a model's shadow casters drawing `side` into the shadow maps, as one (shared likewise). */
  private shadowPool(side: THREE.Side, parts: Part[]): Pool {
    const key = `shadow|${side}|` + parts.map((p) => `${p.mesh.geometry.uuid}:${p.local.elements.join(',')}`).join(';');
    let p = this.pools.get(key);
    if (!p) {
      p = { mesh: this.make(shadowGeometry(parts), shadowMaterial(side), true, this.capacity), n: 0, near: 0 };
      this.pools.set(key, p);
      this.scene.add(p.mesh);
    }
    return p;
  }

  /** The pool of a geometry in a material: seen (by the camera), or casting shadows (seen only by the lights). */
  private pool(geometry: THREE.BufferGeometry, material: THREE.Material, shadow: boolean, glow?: GlowKind): Pool {
    const key = `${geometry.uuid}|${material.uuid}|${shadow}|${glow ?? ''}`;
    let p = this.pools.get(key);
    if (!p) {
      // A glowing part: its geometry its own (each instance's glow on it), its material the glowing copy.
      const mesh = glow
        ? this.make(geometry.clone(), glowMaterial(material, glow), shadow, this.capacity)
        : this.make(geometry, material, shadow, this.capacity);
      p = { mesh, n: 0, near: 0, glow: glow ? this.glowOn(mesh) : undefined };
      this.pools.set(key, p);
      this.scene.add(p.mesh);
    }
    return p;
  }

  private make(geometry: THREE.BufferGeometry, material: THREE.Material, shadow: boolean, room: number): THREE.InstancedMesh {
    const mesh = new THREE.InstancedMesh(geometry, material, room);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.count = 0;
    mesh.castShadow = shadow;
    if (shadow) mesh.layers.set(SHADOW_LAYER);
    mesh.frustumCulled = false; // (culled by vehicle in add)
    mesh.visible = false;
    // (a vehicle's small parts - wheels, calipers, lamps' lenses - not in the cars' reflections: its body is)
    if ((material as THREE.MeshBasicMaterial).isMeshBasicMaterial || SMALL_PART.test(material.name)) leaveOutOfReflections(mesh);
    return mesh;
  }

  /** A glowing part's pool: room for each instance's glow, on its geometry. */
  private glowOn(mesh: THREE.InstancedMesh): THREE.InstancedBufferAttribute {
    const a = new THREE.InstancedBufferAttribute(new Float32Array(mesh.instanceMatrix.count), 1);
    a.setUsage(THREE.DynamicDrawUsage);
    mesh.geometry.setAttribute(GLOW_ATTRIBUTE, a);
    return a;
  }

  /** Twice the room, this frame's instances so far copied over. */
  private grow(p: Pool): void {
    const old = p.mesh;
    const mesh = this.make(old.geometry, old.material as THREE.Material, old.castShadow, old.instanceMatrix.count * 2);
    mesh.instanceMatrix.array.set(old.instanceMatrix.array);
    if (p.glow) {
      const was = p.glow;
      p.glow = this.glowOn(mesh); // (the same geometry: its glow made roomier)
      p.glow.array.set(was.array);
    }
    this.scene.remove(old);
    old.dispose(); // (its geometry and material stay: shared with the templates)
    this.scene.add(mesh);
    p.mesh = mesh;
  }
}
