import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { CarStyle } from './cars/types';
import { addDiscSlots } from './brakeDisc';
import { addTread } from './tyreTread';
import { FILE_GROUND, modelScale } from './modelScale';
import { bulgeNormals, smoothNormals } from './smoothNormals';
import { applySelfOcclusion, bakedMeshes, openSelfOcclusion, selfOccluded } from '../render/selfOcclusion';

/**
 * Car bodies made in Blender (tools/models/*.py → public/models/*.glb, see
 * docs/car-models.md), loaded once at start-up. A style without a file here
 * (or before loading, or in the tests) keeps its procedural body from models.ts.
 *
 * What a file holds (by node name): `body` (materials `paint`, `glass`); lamps
 * `head_L` `head_R`, `tail_L` `tail_R` (also the brake lights; extras `bar`: a
 * light bar), `ind_FL` `ind_FR` `ind_RL` `ind_RR`, maybe `brake_C` (the third brake light, at the
 * rear window's top: the cars, not the trucks); and one `wheel` at the
 * origin, axle along X, its rim facing +X (extras: where the wheels go, `x`,
 * `front`, `rear` along the nose, and its radius `r`); maybe a `caliper`, where
 * it sits on that wheel (it steers with the wheel but doesn't roll; mirrored on
 * the left); maybe exhaust pipes, `exhaust_0`, `exhaust_1`, ..., each with its
 * origin at its tip (models.ts: root.userData.exhausts). The body's origin is the centre of the physics box (ground at
 * -0.55), its nose toward -Z. Some are drawn bigger than made (modelScale.ts): grown here as they load.
 *
 * Beside it, `<file without .glb>/liveries.json`: the paint jobs, each a texture
 * for the `paint` material (the first is the car's own).
 *
 * The traffic's bodies too (`sedan`, `truck`, the container truck's `cab` and
 * `trailer`: models.ts buildTrafficBody), their own wheels and lamps from the
 * same file; a truck's box is `plain` (no livery), what of a body has no paint on
 * it `trim` (the generated texture).
 */
export type TrafficModel = 'sedan' | 'truck' | 'cab' | 'trailer';
type ModelName = CarStyle | TrafficModel;

const FILES: Partial<Record<ModelName, string>> = {
  super: 'models/supercar.glb',
  muscle: 'models/muscle-car.glb',
  jdm: 'models/jdm.glb',
  suv: 'models/police-suv.glb',
  sedan: 'models/sedan.glb',
  truck: 'models/truck.glb',
  cab: 'models/cab.glb',
  trailer: 'models/trailer.glb',
};

/** The files whose tyres get a car tyre's tread (tyreTread; the trucks' stay plain). */
const TREADED = new Set<ModelName>(['super', 'muscle', 'jdm', 'sedan', 'suv']);

/** The racers' paint's roughness, in place of the file's (the traffic's keep theirs). */
const PAINT_ROUGHNESS: Partial<Record<ModelName, number>> = { super: 0.2, muscle: 0.2, jdm: 0.2, suv: 0.2 };

/**
 * Where each file's headlight glows (its flare sprite, render/lightFlares): the left lamp's, in the file's space
 * (nose toward -Z; the right lamp's mirrored), just ahead of the lamp's face. Measured off the files' head_L meshes -
 * UPDATE THESE WHEN A MODEL'S HEADLIGHTS MOVE OR CHANGE SHAPE (a file not listed: its lamp's box, which a strip
 * swept back across the nose, the supercar's, leaves floating ahead of it).
 */
const HEAD_GLOW: Partial<Record<ModelName, [number, number, number]>> = {
  super: [-0.694, -0.05, -2.011], // (the swept strip's middle)
  muscle: [-0.607, 0.101, -2.119],
  jdm: [-0.6, -0.012, -2.025],
  sedan: [-0.527, 0.074, -2.025],
  truck: [-0.884, 0.504, -3.665],
  cab: [-0.896, 0.294, -3.441],
};

/**
 * A file whose cabin rocks on its chassis (vehicles/cabinSway.ts; drawn only): what of its body is cabin - above
 * `above`, ahead of `ahead` (its back wall's just behind: the nose is -Z) -, and its front mounts, what it rocks about
 * (`pivot`); in the file's space. Its lamps stay on the chassis (the cab's are in its bumper). Each triangle goes with
 * its middle: its cut follows the mesh's, a few cm ragged.
 */
const CABIN: Partial<Record<ModelName, { above: number; ahead: number; pivot: [number, number, number] }>> = {
  cab: { above: 0.56, ahead: -0.75, pivot: [0, 0.56, -2.5] },
};

/** Where a file car's wheels go (model space; nose toward -Z) and their radius. */
export interface WheelSpots {
  x: number;
  front: number;
  rear: number;
  r: number;
}

export interface CarTemplate {
  /** Everything but the wheel (and the cabin, if it has one of its own). */
  body: THREE.Object3D;
  /** Its cabin, rocking on the body (CABIN; its own scene, placed as the body's), if it has one; and its front mounts. */
  cabin: THREE.Object3D | null;
  cabinPivot: THREE.Vector3 | null;
  wheel: THREE.Object3D | null;
  /** On the wheel, not rolling with it. */
  caliper: THREE.Object3D | null;
  /** Where its wheels go on its body as drawn (grown: modelScale.ts), their radius. */
  spots: WheelSpots | null;
  /** The radius of `wheel` itself (the file's, not grown: what a wheel's drawn size is scaled from). */
  wheelR: number | null;
  /** Its left headlight's glow (HEAD_GLOW, in the file's space: the lamp's own, its matrix grows it), if listed. */
  headGlow: THREE.Vector3 | null;
  /** Paint jobs by name, in the file's order (the first is the car's own). */
  liveries: Map<string, THREE.Texture>;
  /** The same, what they are (their colours: the garage's swatches). */
  paints: PaintJob[];
}

/** A paint job: its name, its paint and stripes (none: plain), as CSS colours. */
export interface PaintJob {
  name: string;
  paint: string;
  stripe: string | null;
}

interface LiveryEntry extends PaintJob {
  file: string;
}

const templates = new Map<ModelName, CarTemplate>();

export function carTemplate(style: ModelName): CarTemplate | undefined {
  return templates.get(style);
}

/** A style's paint jobs (none before its file is loaded, or without one). */
export function paintJobs(style: CarStyle): PaintJob[] {
  return templates.get(style)?.paints ?? [];
}

/** A style's paint jobs' names (none before its file is loaded, or without one). */
export function liveryNames(style: CarStyle): string[] {
  return [...(templates.get(style)?.liveries.keys() ?? [])];
}

/** The paint job a car of `style` asked for `livery` wears (an unknown one or none: its own, the first). */
export function wornLivery(style: CarStyle, livery: string | undefined): string | undefined {
  const names = liveryNames(style);
  return livery !== undefined && names.includes(livery) ? livery : names[0];
}

/**
 * The number plates' picture, one for every car (tools/models/plate_picture.py). A plate is part of its body's paint
 * (tools/models/glb_plate.mjs): its UVs the picture's moved PLATE_U along u, past every livery's - there the paint
 * reads the picture instead of its livery.
 */
const PLATE_FILE = 'models/plate.png';
const PLATE_U = 2;
const plateMap: THREE.IUniform<THREE.Texture | null> = { value: null };

/** A car's paint `m` showing the plate picture where its body's UVs are the plate's. */
export function withPlate(m: THREE.Material): void {
  m.onBeforeCompile = (shader) => {
    shader.uniforms.plateMap = plateMap;
    shader.fragmentShader =
      'uniform sampler2D plateMap;\n' +
      shader.fragmentShader.replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        #ifdef USE_MAP
          vec3 plateTexel = texture2D(plateMap, vMapUv - vec2(${PLATE_U.toFixed(1)}, 0.0)).rgb;
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuse * plateTexel, step(${(PLATE_U - 0.5).toFixed(1)}, vMapUv.x));
        #endif`,
      );
  };
  m.customProgramCacheKey = () => 'plate';
}

/** Load every car file; one that fails to load leaves its car procedural. */
export async function loadCarModels(onProgress?: (done: number, total: number) => void, base = import.meta.env.BASE_URL): Promise<void> {
  const loader = new GLTFLoader();
  const plate = new THREE.TextureLoader().loadAsync(base + PLATE_FILE).then(
    (t) => {
      t.flipY = false; // glTF's UV convention
      t.colorSpace = THREE.SRGBColorSpace;
      plateMap.value = t;
    },
    (e) => console.warn(`${PLATE_FILE} not loaded`, e),
  );
  const total = Object.keys(FILES).length;
  let done = 0;
  onProgress?.(0, total);
  await Promise.all(
    Object.entries(FILES).map(async ([style, file]) => {
      try {
        const [gltf, liveries, occlusion] = await Promise.all([
          loader.loadAsync(base + file),
          loadLiveries(base + file.replace(/\.glb$/, '/')),
          fetch(base + occlusionFile(file)).then((r) => (r.ok ? r.arrayBuffer() : null), () => null),
        ]);
        // Double-sided parts cast shadows from their back faces only, as single-sided ones do: three picks a
        // shadow shader per side by the order things are drawn in, and the double-sided one came along
        // mid-race, compiled there (~60 ms) whatever was drawn ahead of the race (Game.prewarm).
        gltf.scene.traverse((o) => {
          const m = (o as THREE.Mesh).material as THREE.Material | undefined;
          if (m && m.side === THREE.DoubleSide) m.shadowSide = THREE.BackSide;
          if (m && (m.name === 'paint' || m.name === 'glass')) curved(o as THREE.Mesh, m.name === 'glass');
          const rough = PAINT_ROUGHNESS[style as ModelName];
          if (m?.name === 'paint' && rough !== undefined) (m as THREE.MeshStandardMaterial).roughness = rough;
        });
        const wheel = gltf.scene.getObjectByName('wheel') ?? null;
        wheel?.removeFromParent();
        if (wheel && TREADED.has(style as ModelName)) addTread(wheel);
        if (wheel) addDiscSlots(wheel); // (the wheels with a brake disc: the cars')
        const caliper = gltf.scene.getObjectByName('caliper') ?? null;
        caliper?.removeFromParent();
        const fileSpots = wheel && 'r' in wheel.userData ? (wheel.userData as WheelSpots) : null;
        const cut = CABIN[style as ModelName];
        const cabinPart = cut ? splitCabin(gltf.scene, cut) : null;
        const cabin = cabinPart && new THREE.Group().add(cabinPart);
        // Drawn bigger than it was made (modelScale.ts): every part grown about its ground, its wheels' places too.
        const s = modelScale(style);
        for (const part of gltf.scene.children) grow(part, s);
        if (cabinPart) grow(cabinPart, s);
        const cabinPivot = cut ? grown(new THREE.Vector3(...cut.pivot), s) : null;
        const spots = fileSpots && { x: fileSpots.x * s, front: fileSpots.front * s, rear: fileSpots.rear * s, r: fileSpots.r * s };
        const glow = HEAD_GLOW[style as ModelName];
        // (in the file's space, as listed: it's put through the lamp's own matrix, which carries the growth)
        const headGlow = glow ? new THREE.Vector3(...glow) : null;
        selfOcclusionOf(file, occlusion, gltf.scene, cabin, [wheel, caliper]);
        templates.set(style as ModelName, { body: gltf.scene, cabin, cabinPivot, wheel, caliper, spots, wheelR: fileSpots?.r ?? null, headGlow, ...liveries });
      } catch (e) {
        console.warn(`car model ${file} not loaded, using the built-in shape`, e);
      }
      onProgress?.(++done, total); // (the loading screen's bar: a model in, or given up on)
    }),
  );
  await plate;
}

/** Every model file (by style), for the tools that work them over (lab/occlusion-bake.html). */
export function modelFiles(): [ModelName, string][] {
  return Object.entries(FILES) as [ModelName, string][];
}

/** A model file's body's view of the sphere (render/selfOcclusion), beside it. */
export function occlusionFile(file: string): string {
  return file.replace(/\.glb$/, '.occ.bin');
}

/**
 * A model's body (`body`, `cabin`: as loaded, cut, grown) given its view of the sphere from its file (none: as
 * without, and a warning) - and any part elsewhere (`others`: the wheel, the caliper) in one of its materials an
 * open one.
 */
function selfOcclusionOf(file: string, data: ArrayBuffer | null, body: THREE.Object3D, cabin: THREE.Object3D | null, others: (THREE.Object3D | null)[]): void {
  if (!data) return console.warn(`${occlusionFile(file)} missing: run lab/occlusion-bake.html`);
  if (!applySelfOcclusion(data, bakedMeshes([body, cabin]))) return console.warn(`${occlusionFile(file)} is not this model's (remade since?): run lab/occlusion-bake.html`);
  for (const o of others) {
    o?.traverse((m) => {
      const mesh = m as THREE.Mesh;
      if (mesh.isMesh && !mesh.geometry.getAttribute('aOcc0') && ([] as THREE.Material[]).concat(mesh.material).some(selfOccluded)) openSelfOcclusion(mesh.geometry);
    });
  }
}

/**
 * The body's paint and glass smoothed across their gentle folds (under this many degrees; smoothNormals), the glass
 * tipped out from its middle this much at its edges too (bulgeNormals): the files' flat low-poly faces - a windscreen
 * one flat face, a flat mirror once the cars reflect what is round them - lit and reflecting as curved panels. The
 * user's call (A + C), from the garage. Corners within WELD (the file's metres) blended as one: the jdm's and the
 * sedan's roofs had a triangle behind their middle tipped another way, its point 1.5 cm off the roof's (at 1 cm the
 * jdm's still showed; 2, the user's pick, from 0-3 side by side).
 */
const CREASE_DEG = 50;
const GLASS_BULGE = 0.35;
const WELD = 0.02;

/** A body part (paint or glass) given curved panels' normals (CREASE_DEG, WELD, GLASS_BULGE). */
function curved(mesh: THREE.Mesh, glass: boolean): void {
  const g = smoothNormals(mesh.geometry, CREASE_DEG, WELD);
  if (glass) bulgeNormals(g, GLASS_BULGE);
  mesh.geometry.dispose();
  mesh.geometry = g;
}

/** A point in a file's space (`v`, set) where it is once the file is grown `s` times about its ground. */
function grown(v: THREE.Vector3, s: number): THREE.Vector3 {
  return v.set(v.x * s, FILE_GROUND + (v.y - FILE_GROUND) * s, v.z * s);
}

/** One of a file's parts (the scene's child) grown `s` times about the file's ground. */
function grow(part: THREE.Object3D, s: number): void {
  grown(part.position, s);
  part.scale.multiplyScalar(s);
}

/**
 * A file's cabin taken off its body (CABIN, in the file's space): the `body` node's every triangle whose middle is in
 * the cabin moved into a copy of it (returned: the scene's child no more), the rest left. Null without a body.
 */
function splitCabin(scene: THREE.Object3D, cut: { above: number; ahead: number }): THREE.Object3D | null {
  const body = scene.getObjectByName('body');
  if (!body) return null;
  scene.updateMatrixWorld(true);
  const cabin = body.clone(true);
  cabin.name = 'cabin';
  const meshes = (o: THREE.Object3D) => {
    const all: THREE.Mesh[] = [];
    o.traverse((m) => (m as THREE.Mesh).isMesh && all.push(m as THREE.Mesh));
    return all;
  };
  const theirs = meshes(cabin);
  const mid = new THREE.Vector3();
  const corner = new THREE.Vector3();
  meshes(body).forEach((m, i) => {
    const g = m.geometry;
    const pos = g.getAttribute('position');
    const index = g.getIndex();
    const n = index ? index.count : pos.count;
    const sides: number[][] = [[], []]; // (the body's, the cabin's)
    for (let k = 0; k < n; k += 3) {
      mid.set(0, 0, 0);
      const tri = [0, 1, 2].map((j) => (index ? index.getX(k + j) : k + j));
      for (const v of tri) mid.add(corner.fromBufferAttribute(pos, v).applyMatrix4(m.matrixWorld));
      mid.divideScalar(3);
      sides[mid.y > cut.above && mid.z < cut.ahead ? 1 : 0].push(...tri);
    }
    m.geometry = picked(g, sides[0]);
    theirs[i].geometry = picked(g, sides[1]);
  });
  // (a part all on the one side: none on the other)
  for (const m of [...meshes(body), ...theirs]) if (!m.geometry.getIndex()!.count) m.removeFromParent();
  return cabin;
}

/** The triangles `corners` (vertex numbers, by threes) of `g`, as a geometry of their own (only their vertices). */
function picked(g: THREE.BufferGeometry, corners: number[]): THREE.BufferGeometry {
  const at = new Map<number, number>();
  const order: number[] = [];
  const index = corners.map((v) => {
    let k = at.get(v);
    if (k === undefined) {
      k = order.length;
      at.set(v, k);
      order.push(v);
    }
    return k;
  });
  const out = new THREE.BufferGeometry();
  for (const [name, a] of Object.entries(g.attributes)) {
    const size = a.itemSize;
    const Arr = a.array.constructor as new (n: number) => THREE.TypedArray;
    const arr = new Arr(order.length * size);
    order.forEach((v, k) => {
      for (let j = 0; j < size; j++) arr[k * size + j] = a.getComponent(v, j);
    });
    out.setAttribute(name, new THREE.BufferAttribute(arr, size, a.normalized));
  }
  out.setIndex(index);
  return out;
}

/** The paint jobs in `dir` (none if it has no liveries.json): their textures by name, and what they are. */
async function loadLiveries(dir: string): Promise<{ liveries: Map<string, THREE.Texture>; paints: PaintJob[] }> {
  const liveries = new Map<string, THREE.Texture>();
  const res = await fetch(dir + 'liveries.json');
  if (!res.ok) return { liveries, paints: [] };
  const list = (await res.json()) as LiveryEntry[];
  const loader = new THREE.TextureLoader();
  const textures = await Promise.all(list.map((l) => loader.loadAsync(dir + l.file)));
  list.forEach((l, i) => {
    const t = textures[i];
    t.flipY = false; // glTF's UV convention
    t.colorSpace = THREE.SRGBColorSpace;
    liveries.set(l.name, t);
  });
  return { liveries, paints: list.map(({ name, paint, stripe }) => ({ name, paint, stripe })) };
}
