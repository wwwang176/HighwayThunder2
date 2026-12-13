import * as THREE from 'three';

/**
 * The cars' reflections of what is round them: a cube camera by a car (the player's) draws the scene all round into a
 * cube map each frame - the road, the lamps, the barriers, the city, the cars near - which the cars' paint, glass and
 * rims reflect (each by its roughness: the renderer blurs the map down for the rougher). The car itself is not in it:
 * the cube camera sees nothing nearer than `near` (the car's own body and wheels round it).
 *
 * The cars' materials are not changed: each car part's material swapped for a copy of it with the map (`adopt`, kept
 * per original) - the paint's copy given a clear coat (a sharp gloss over the paint, as a car's lacquer). The copies are
 * this renderer's alone (the title's garage draws the same cars' materials with another renderer).
 */
export interface ReflectionParams {
  on: boolean;
  /** The cube map's side (px). */
  size: number;
  /** How strongly the parts reflect it (envMapIntensity). */
  strength: number;
  /** The paint's clear coat: 0 none .. 1 full; and its roughness (0 a mirror). */
  clearcoat: number;
  clearcoatRoughness: number;
  /** Nearer than this (m) the cube camera sees nothing: the car's own body and wheels. */
  near: number;
  /** The cube camera's height over the car's origin (m). */
  lift: number;
  /** The other racers (rivals, police) within this (m) of the player reflect too - each its own map, drawn in turn
   *  (one a frame); further, none. */
  othersWithin: number;
  /** The traffic within this (m) of the car drawn for it, out of the screen's view or not (beside it, behind it). */
  carsWithin: number;
  /** The map lighting the parts from all round too (three's way: the lamps' light a second time) - off: reflected only. */
  lightFromMap: boolean;
  /** How many of a map's six faces drawn a frame (6: all; 2: the map whole every third frame). */
  facesPerFrame: number;
}

export const REFLECTION: ReflectionParams = {
  on: true,
  size: 256,
  strength: 0.6, // (the user's, in the reflections' lab - the windows glass, the clear coat sharp)
  clearcoat: 1,
  clearcoatRoughness: 0.005,
  near: 2.4,
  lift: 0.3,
  othersWithin: 50,
  carsWithin: 60,
  lightFromMap: false,
  facesPerFrame: 2,
};

/** The materials a car's reflecting parts have: its paint, its plain parts (glass, trim: plainParts), its rims. */
function reflects(m: THREE.Material): m is THREE.MeshStandardMaterial {
  const s = m as THREE.MeshStandardMaterial;
  if (!s.isMeshStandardMaterial || s.side === THREE.BackSide) return false;
  return s.name === 'paint' || s.name === 'glass' || s.customProgramCacheKey() === 'plainParts' || /^wheel_(rim|lip|spoke|hub|lug)$/.test(s.name);
}

const all = new Set<CarReflections>();
/** Every reflection's copies (a car's own: not taken over by another reflection adopting round it). */
const anyCopy = new WeakSet<THREE.Material>();

/**
 * Something the cube cameras leave out (hidden while they draw): the stars (a point a few px across on the screen -
 * in a 256 px cube map a square spanning degrees, a block in the glass); the small things (posts, shrubs, poles, the
 * city's streets, the vehicles' wheels and lamps' lenses: each of the six faces drew every instanced lot of them -
 * no culling of their own - for what in a small blurred map shows little or nothing).
 */
export function leaveOutOfReflections(o: THREE.Object3D): void {
  o.userData.unreflected = true;
}

/** The layer of things only the cube cameras see (in the cars' reflections, not on the screen: the garage's
 *  backdrop behind its camera). */
export const REFLECTED_ONLY_LAYER = 4;

/** The map only reflected, not lighting the parts too (three's environment map lights a part from all round as well -
 *  the lamps' light a second time, on top of the scene's own lights that already light it). */
const SPECULAR_ONLY = THREE.ShaderChunk.lights_fragment_maps.replace('iblIrradiance += getIBLIrradiance( geometryNormal );', '');
if (SPECULAR_ONLY === THREE.ShaderChunk.lights_fragment_maps) throw new Error('carReflections: three\'s IBL chunk changed');
/** The sky's dome (2500 m out) within the cube camera's reach: the city's glow along the horizon. */
const FAR = 3000;

/** REFLECTION changed (the tuning panel): every reflection's copies and map anew. */
export function retuneReflections(): void {
  for (const r of all) r.retune();
}

export class CarReflections {
  private target: THREE.WebGLCubeRenderTarget;
  private cam: THREE.CubeCamera;
  private readonly copies = new Map<THREE.Material, THREE.MeshStandardMaterial>();
  /** Reflecting (off: its car's parts as without - a racer far from the player). */
  private active = true;

  constructor(private readonly params: ReflectionParams = REFLECTION) {
    this.target = CarReflections.makeTarget(params.size);
    this.cam = CarReflections.makeCam(params.near, this.target);
    all.add(this);
  }

  private static makeTarget(size: number): THREE.WebGLCubeRenderTarget {
    return new THREE.WebGLCubeRenderTarget(size, { type: THREE.HalfFloatType, generateMipmaps: false });
  }

  /** Its cube camera: seeing what the screen does and REFLECTED_ONLY_LAYER. */
  private static makeCam(near: number, target: THREE.WebGLCubeRenderTarget): THREE.CubeCamera {
    const cam = new THREE.CubeCamera(near, FAR, target);
    for (const c of cam.children) c.layers.enable(REFLECTED_ONLY_LAYER);
    return cam;
  }

  /** The car parts under `root` reflecting the map (their materials swapped for copies with it; once each). */
  adopt(root: THREE.Object3D): void {
    root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh || Array.isArray(mesh.material)) return;
      const m = mesh.material;
      if (anyCopy.has(m) || !reflects(m)) return;
      mesh.material = this.copyOf(m);
    });
  }

  private copyOf(m: THREE.MeshStandardMaterial): THREE.MeshStandardMaterial {
    let c = this.copies.get(m);
    if (c) return c;
    if (m.name === 'paint') {
      // (a physical material, the paint's own settings copied over: its clear coat on top)
      const p = new THREE.MeshPhysicalMaterial();
      THREE.MeshStandardMaterial.prototype.copy.call(p, m);
      p.defines = { STANDARD: '', PHYSICAL: '' };
      c = p;
    } else c = m.clone();
    // (the plain parts' shader changes: a copy doesn't take them by itself; then the map's light taken out)
    const own = m.onBeforeCompile;
    const key = m.customProgramCacheKey();
    c.onBeforeCompile = (shader, renderer) => {
      own.call(c, shader, renderer);
      if (!this.params.lightFromMap) shader.fragmentShader = shader.fragmentShader.replace('#include <lights_fragment_maps>', SPECULAR_ONLY);
    };
    c.customProgramCacheKey = () => `${key}|${this.params.lightFromMap ? 'lit' : 'reflectOnly'}`;
    c.envMap = this.target.texture;
    this.copies.set(m, c);
    anyCopy.add(c);
    this.tune(c);
    return c;
  }

  /** Reflecting or not (its copies' map on or off); true: just turned on (its map old - to be drawn first). */
  setActive(active: boolean): boolean {
    if (active === this.active) return false;
    this.active = active;
    for (const c of this.copies.values()) this.tune(c);
    return active;
  }

  /** Done with (its car gone): its map and copies let go. */
  dispose(): void {
    this.target.dispose();
    for (const c of this.copies.values()) c.dispose();
    all.delete(this);
  }

  private tune(c: THREE.MeshStandardMaterial): void {
    const p = this.params;
    const on = p.on && this.active;
    c.envMap = on ? this.target.texture : null;
    c.envMapIntensity = p.strength;
    if ((c as THREE.MeshPhysicalMaterial).isMeshPhysicalMaterial) {
      const q = c as THREE.MeshPhysicalMaterial;
      q.clearcoat = on ? p.clearcoat : 0;
      q.clearcoatRoughness = p.clearcoatRoughness;
    }
    c.needsUpdate = true;
  }

  /** The settings changed (the tuning panel): the copies, the map's size. */
  retune(): void {
    if (this.target.width !== this.params.size) {
      this.target.dispose();
      this.target = CarReflections.makeTarget(this.params.size);
      this.cam = CarReflections.makeCam(this.params.near, this.target);
      this.face = 0;
    }
    this.cam.children.forEach((c) => {
      const pc = c as THREE.PerspectiveCamera;
      pc.near = this.params.near;
      pc.updateProjectionMatrix();
    });
    for (const c of this.copies.values()) this.tune(c);
  }

  /** Where the traffic is to be drawn for the map, round `at` (BodyInstances' `near`; none when off). */
  carsRound(at: THREE.Vector3): THREE.Sphere | null {
    if (!this.params.on) return null;
    this.reach.center.copy(at);
    this.reach.radius = this.params.carsWithin;
    return this.reach;
  }
  private readonly reach = new THREE.Sphere();

  /**
   * The map's next faces drawn from `at` (the car's origin) - REFLECTION.facesPerFrame of the six, in turn: the map
   * whole anew (the renderer's blurring of it for the rougher parts redone) as its last is drawn; true then. `own`:
   * the car itself, hidden (inside the camera's near: drawn for nothing). The scene's shadows as they are.
   */
  update(renderer: THREE.WebGLRenderer, scene: THREE.Scene, at: THREE.Vector3, own?: THREE.Object3D): boolean {
    if (!this.params.on || !this.active) return false;
    this.cam.position.set(at.x, at.y + this.params.lift, at.z);
    this.cam.updateMatrixWorld();
    const shadows = renderer.shadowMap.autoUpdate;
    renderer.shadowMap.autoUpdate = false;
    // What it leaves out (leaveOutOfReflections), hidden; and the lights' glows (lightFlares: sized in the screen's
    // pixels) sized for the cube's faces (90 degrees, `size` px) - left as the screen's, each glow ~9x as wide in
    // the map: a lamp's glow filling a face, the car lit by it.
    // (the car's own meshes, not the car: its headlights' real lights stay - the scene's lights changing in number,
    // every material's shaders changed)
    const hidden: THREE.Object3D[] = [];
    own?.traverseVisible((o) => {
      if ((o as THREE.Mesh).isMesh) hidden.push(o);
    });
    const glows = new Map<THREE.IUniform<number>, number>(); // (as they were; a material may be shared)
    scene.traverseVisible((o) => {
      if (o.userData.unreflected) hidden.push(o);
      const u = ((o as THREE.Points).isPoints && ((o as THREE.Points).material as THREE.ShaderMaterial).uniforms) || null;
      if (!u?.scale || !u.minPx || glows.has(u.scale)) return;
      glows.set(u.scale, u.scale.value).set(u.minPx, u.minPx.value);
      u.scale.value = this.params.size / 2; // (size / 2 / tan 45)
      u.minPx.value = 1;
    });
    for (const o of hidden) o.visible = false;
    const done = this.drawFaces(renderer, scene, Math.max(1, Math.round(this.params.facesPerFrame)));
    for (const [u, v] of glows) u.value = v;
    for (const o of hidden) o.visible = true;
    renderer.shadowMap.autoUpdate = shadows;
    return done;
  }

  /** The next `n` faces (as three's CubeCamera.update draws all six); true: the sixth drawn (the map blurred anew). */
  private drawFaces(renderer: THREE.WebGLRenderer, scene: THREE.Scene, n: number): boolean {
    const cam = this.cam;
    if (cam.coordinateSystem !== renderer.coordinateSystem) {
      cam.coordinateSystem = renderer.coordinateSystem;
      cam.updateCoordinateSystem();
    }
    const target = renderer.getRenderTarget();
    const face = renderer.getActiveCubeFace();
    const mip = renderer.getActiveMipmapLevel();
    let done = false;
    for (let k = 0; k < n && !done; k++) {
      renderer.setRenderTarget(this.target, this.face);
      renderer.render(scene, cam.children[this.face] as THREE.Camera);
      this.face = (this.face + 1) % 6;
      done = this.face === 0;
    }
    renderer.setRenderTarget(target, face, mip);
    if (done) this.target.texture.needsPMREMUpdate = true;
    return done;
  }
  /** The face to draw next (0..5). */
  private face = 0;
}
