import * as THREE from 'three';

const CAPACITY = 4000; // segments (ring buffer)
const WIDTH = 0.24;
const Y = 0.02;
const MIN_SEG = 0.25; // m between points (a strip's last piece, shorter, drawn on up to its tyre)
const MAX_JUMP = 3; // m: farther than this means the trail was interrupted

/** A contact on the road: its middle, and the strip's left and right edges there. */
interface Point { x: number; y: number; z: number; lx: number; lz: number; rx: number; rz: number }

/** A sliding tyre's strip, still growing. */
interface Trail {
  /** Where its last piece starts, and its newest contact. */
  from: Point;
  cur: Point;
  /** How far the contact moved in the last step (m): show() carries the last piece on by a share of it. */
  dx: number;
  dy: number;
  dz: number;
  alpha: number;
  /** Its last piece's place among all pieces ever taken (-1: none taken yet). */
  piece: number;
  /** The physics step it was last reported in. */
  step: number;
  /** Reported where its car is drawn, not by a physics step: not carried on. */
  drawn: boolean;
}

/**
 * Tyre marks left on the road while a tyre slides. Each wheel extends its own
 * strip: its last piece stretches from the one before up to the tyre, laid for
 * good once MIN_SEG long. Marks are stored in one ring-buffer geometry (one draw
 * call) and the oldest marks are overwritten.
 */
export class SkidMarks {
  private readonly geo = new THREE.BufferGeometry();
  private readonly pos: Float32Array;
  private readonly alpha: Float32Array;
  /** Pieces ever taken (each at its number modulo CAPACITY). */
  private taken = 0;
  private stepNo = 0;
  private readonly trails = new Map<number, Trail>();

  constructor(scene: THREE.Scene) {
    this.pos = new Float32Array(CAPACITY * 6 * 3);
    this.alpha = new Float32Array(CAPACITY * 6);
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('alpha', new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage));
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      fog: true,
      uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog]),
      vertexShader: `
        attribute float alpha;
        varying float vAlpha;
        #include <fog_pars_vertex>
        void main() {
          vAlpha = alpha;
          vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }`,
      fragmentShader: `
        varying float vAlpha;
        #include <fog_pars_fragment>
        void main() {
          // Black at vAlpha: the road under the mark keeps vAlpha less of its light,
          // like rubber lowering its albedo. (A fixed dark grey instead brightened
          // the road wherever it was darker than that grey, i.e. most of it at night.)
          gl_FragColor = vec4(0.0, 0.0, 0.0, vAlpha);
          #include <fog_fragment>
        }`,
    });
    const mesh = new THREE.Mesh(this.geo, mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = 1;
    scene.add(mesh);
  }

  /** A physics step's contacts follow (add): a trail none of them goes on with is over (show). */
  beginStep(): void {
    this.stepNo++;
  }

  /**
   * Report a wheel contact this step. `intensity` 0..1 (0 = not sliding).
   * `dirX/dirZ` is the wheel's heading on the ground (unit vector). `drawn`: the
   * contact is where the car is drawn this frame (an intro's), not a physics step's.
   */
  add(wheel: number, x: number, z: number, dirX: number, dirZ: number, intensity: number, y = 0, drawn = false): void {
    const t = this.trails.get(wheel);
    if (intensity <= 0) {
      if (t) this.end(wheel, t);
      return;
    }
    // Perpendicular to the wheel heading.
    const px = -dirZ * (WIDTH / 2);
    const pz = dirX * (WIDTH / 2);
    const cur: Point = { x, y, z, lx: x - px, lz: z - pz, rx: x + px, rz: z + pz };
    const alpha = Math.min(0.7, 0.25 + intensity * 0.45);
    if (!t || Math.hypot(x - t.cur.x, z - t.cur.z) > MAX_JUMP) {
      if (t) this.end(wheel, t);
      this.trails.set(wheel, { from: cur, cur, dx: 0, dy: 0, dz: 0, alpha, piece: -1, step: this.stepNo, drawn });
      return;
    }
    t.dx = x - t.cur.x;
    t.dy = y - t.cur.y;
    t.dz = z - t.cur.z;
    t.cur = cur;
    t.alpha = alpha;
    t.step = this.stepNo;
    t.drawn = drawn;
    if (Math.hypot(x - t.from.x, z - t.from.z) < MIN_SEG) return;
    this.writeLast(t, 0);
    t.from = cur;
    t.piece = -1;
  }

  /**
   * Each strip's last piece drawn up to its tyre, `share` (0..1) of a physics step on: a step's contacts are where
   * the cars were at its start, and the cars are drawn that share of the way to its end.
   */
  show(share: number): void {
    for (const [wheel, t] of this.trails) {
      if (!t.drawn && t.step !== this.stepNo) this.end(wheel, t);
      else this.writeLast(t, t.drawn ? 0 : share);
    }
  }

  /** Break every trail (e.g. after a reset). */
  cut(): void {
    for (const [wheel, t] of this.trails) this.end(wheel, t);
  }

  clear(): void {
    this.pos.fill(0);
    this.alpha.fill(0);
    this.taken = 0;
    this.trails.clear();
    this.markDirty(0, CAPACITY);
  }

  /** The trail over: its last piece left where its tyre stopped sliding. */
  private end(wheel: number, t: Trail): void {
    if (t.piece >= 0) this.writeLast(t, 0);
    this.trails.delete(wheel);
  }

  /** `t`'s last piece, up to its newest contact and `share` of a step on. */
  private writeLast(t: Trail, share: number): void {
    // (its own overwritten since - standing long while others marked the road: a new one)
    if (t.piece < 0 || this.taken - t.piece >= CAPACITY) t.piece = this.taken++;
    const i = t.piece % CAPACITY;
    const a = t.from, b = t.cur;
    const x = t.dx * share, y = t.dy * share, z = t.dz * share;
    const v = [a.lx, a.lz, a.rx, a.rz, b.rx + x, b.rz + z, a.lx, a.lz, b.rx + x, b.rz + z, b.lx + x, b.lz + z];
    const ys = [a.y, a.y, b.y + y, a.y, b.y + y, b.y + y];
    for (let k = 0; k < 6; k++) {
      const o = (i * 6 + k) * 3;
      this.pos[o] = v[k * 2];
      this.pos[o + 1] = ys[k] + Y;
      this.pos[o + 2] = v[k * 2 + 1];
      this.alpha[i * 6 + k] = t.alpha;
    }
    this.markDirty(i, 1);
  }

  /** `count` pieces from the `first` changed: only they are sent to the GPU. */
  private markDirty(first: number, count: number): void {
    const pos = this.geo.getAttribute('position') as THREE.BufferAttribute;
    const alpha = this.geo.getAttribute('alpha') as THREE.BufferAttribute;
    pos.addUpdateRange(first * 18, count * 18);
    alpha.addUpdateRange(first * 6, count * 6);
    pos.needsUpdate = true;
    alpha.needsUpdate = true;
  }
}
