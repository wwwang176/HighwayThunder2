import * as THREE from 'three';
import { reflectShare } from './plainParts';
import { selfOccluded, selfOcclusionDim, withSelfOcclusion } from './selfOcclusion';

/**
 * The cars' reflections of what is round them: a cube camera by a car (the player's) draws the scene all round into a
 * cube map each frame - the road, the lamps, the barriers, the city, the cars near - which the cars' paint, glass and
 * rims reflect (each by its roughness: the renderer blurs the map down for the rougher). The car itself is not in it:
 * hidden while its map is drawn (a car right up against it in it - a near cut at the body's size cut that off).
 *
 * The cars' materials are not changed: each car part's material swapped for a copy of it with the map (`adopt`, kept
 * per original) - the paint's copy given a clear coat (a sharp gloss over the paint, as a car's lacquer). The copies are
 * this renderer's alone (the title's garage draws the same cars' materials with another renderer).
 *
 * A live map shown once drawn whole, faded in over the one before (FADE_PARS). A car not drawing its own (off, or a
 * racer far from the player), on a course the road's probes (render/roadProbes: `probe`, PROBE_PARS) - maps drawn
 * along the road ahead, each car's parts looking up the two round it. Off elsewhere (the garage, the practice
 * ground) a still map: drawn whole once (redraw: the race's at each intro cut) and not again, fixed to the world (not
 * turned with the car) - the sky, the far ridges or city, the lamps round it; the reflections that share it
 * (`stillFrom`: the other racers' the player's) reflecting it too.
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
  /** Nearer than this (m) the cube camera sees nothing (the car itself hidden while it draws: only the depth's range). */
  near: number;
  /** The cube camera's height over the car's origin (m). */
  lift: number;
  /**
   * The other racers (rivals, police) within this (m) of the player reflect too - each its own map; further (a few m
   * past it once drawing), the road's probes where each is (none off a course).
   */
  othersWithin: number;
  /** The traffic within this (m) of the car drawn for it, out of the screen's view or not (beside it, behind it). */
  carsWithin: number;
  /** The map lighting the parts from all round too (three's way: the lamps' light a second time) - off: reflected only. */
  lightFromMap: boolean;
  /**
   * The city's lit windows in the maps, times as bright as on the screen (REFLECTED_WINDOWS): reflected off the paint's
   * clear coat (a few percent to a fifth, by the angle) at `strength`, dark buildings' windows as they are all but
   * vanished in it.
   */
  windows: number;
  /**
   * What is above the horizon in the map stretched up, times (1 as it is): the parts facing up (roof, deck, wing)
   * reflecting the buildings, not the black sky over them - below the horizon as it is (the road under the car, not
   * the sky: not floating). The user's call (3, from the chase view; the garage's too - its city a thin band, the car
   * dark in it).
   */
  stretch: number;
  /**
   * How often each map is drawn whole, in frames (its six faces spread over them - by frames, not time: the user's
   * call, the reflections' rate a share of the game's): the player's car's; the nearest other racer's, the second
   * nearest's, the rest's (within othersWithin).
   */
  ownEvery: number;
  nearestEvery: number;
  secondEvery: number;
  restEvery: number;
  /**
   * Off (`on` false), the paint's roughness at most this - under the road's probes or the still map (CarReflections),
   * its lamps' sheen a smaller, sharper spot.
   */
  stillPaintRoughness: number;
}

export const REFLECTION: ReflectionParams = {
  on: true,
  size: 256, // (mid's)
  strength: 0.6, // (the user's, in the reflections' lab - the windows glass, the clear coat sharp)
  clearcoat: 1,
  clearcoatRoughness: 0.005,
  near: 0.2,
  lift: 0.3,
  othersWithin: 10, // (mid's: graphics.ts REFLECTIONS)
  carsWithin: 50, // (the user's 2026-12-14, 60 before - and only these now, not every car in the screen's view too)
  lightFromMap: false,
  windows: 3,
  stretch: 3,
  // (the user's: about the cost of the turns before - two faces a frame, five racers near - the player's every 4th
  // frame, the others' together about half a face a frame)
  ownEvery: 4,
  nearestEvery: 24,
  secondEvery: 48,
  restEvery: 96,
  stillPaintRoughness: 0.2,
};

/** The materials a car's reflecting parts have: its paint, its plain parts (glass, trim: plainParts), its rims and brake discs. */
function reflects(m: THREE.Material): m is THREE.MeshStandardMaterial {
  const s = m as THREE.MeshStandardMaterial;
  if (!s.isMeshStandardMaterial || s.side === THREE.BackSide) return false;
  return s.name === 'paint' || s.name === 'glass' || s.customProgramCacheKey() === 'plainParts' || /^wheel_(rim|lip|spoke|hub|lug|brake)$/.test(s.name);
}

const all = new Set<CarReflections>();
const FRUSTUM = new THREE.Frustum();
const VIEW = new THREE.Matrix4();
/** Each renderer's blurring of the live maps (CarReflections.blur). */
const BLURRERS = new WeakMap<THREE.WebGLRenderer, THREE.PMREMGenerator>();

/**
 * A live map's bright things spread a texel each way before it is blurred (the user's: as a glow) - the white posts,
 * the lamps' heads, the signs, a texel or less across in it, there in one drawing and not the next (flickering as one
 * fades into the other, at any size short of 1024): each texel the brightest of its 3x3, those as bright as `from`
 * (luminance) partly, `full` wholly - the dark as it is. `on` false: blurred as drawn.
 */
export const SPREAD = { on: true, from: 0.3, full: 0.8 };
const SPREAD_MATERIAL = new THREE.ShaderMaterial({
  uniforms: { src: { value: null }, face: { value: 0 }, size: { value: 1 }, from: { value: SPREAD.from }, full: { value: SPREAD.full } },
  vertexShader: 'void main() { gl_Position = vec4( position.xy, 0.0, 1.0 ); }',
  fragmentShader: `
uniform samplerCube src;
uniform int face;
uniform float size;
uniform float from;
uniform float full;
// (a cube face's point (-1..1 across, up its rows) as the direction it holds - the cube map's own layout)
vec3 dirOf( vec2 st ) {
	if ( face == 0 ) return vec3( 1.0, - st.y, - st.x );
	if ( face == 1 ) return vec3( - 1.0, - st.y, st.x );
	if ( face == 2 ) return vec3( st.x, 1.0, st.y );
	if ( face == 3 ) return vec3( st.x, - 1.0, - st.y );
	if ( face == 4 ) return vec3( st.x, - st.y, 1.0 );
	return vec3( - st.x, - st.y, - 1.0 );
}
void main() {
	vec2 st = gl_FragCoord.xy / size * 2.0 - 1.0;
	float px = 2.0 / size;
	vec4 c = textureLod( src, dirOf( st ), 0.0 );
	vec3 m = c.rgb;
	for ( int y = -1; y <= 1; y ++ ) for ( int x = -1; x <= 1; x ++ ) {
		vec3 n = textureLod( src, dirOf( st + vec2( float( x ), float( y ) ) * px ), 0.0 ).rgb;
		m = max( m, n * smoothstep( from, full, dot( n, vec3( 0.2126, 0.7152, 0.0722 ) ) ) );
	}
	gl_FragColor = vec4( m, c.a );
}`,
  depthTest: false,
  depthWrite: false,
  blending: THREE.NoBlending,
});
const SPREAD_SCENE = new THREE.Scene();
const SPREAD_QUAD = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), SPREAD_MATERIAL);
SPREAD_QUAD.frustumCulled = false;
SPREAD_SCENE.add(SPREAD_QUAD);
const SPREAD_CAMERA = new THREE.OrthographicCamera();

/** `src`'s six faces into `out` (the same size), its bright things spread (SPREAD). */
function spreadBright(renderer: THREE.WebGLRenderer, src: THREE.Texture, out: THREE.WebGLCubeRenderTarget): void {
  const u = SPREAD_MATERIAL.uniforms;
  u.src.value = src;
  u.size.value = out.width;
  u.from.value = SPREAD.from;
  u.full.value = SPREAD.full;
  const target = renderer.getRenderTarget();
  const face = renderer.getActiveCubeFace();
  const mip = renderer.getActiveMipmapLevel();
  for (let f = 0; f < 6; f++) {
    u.face.value = f;
    renderer.setRenderTarget(out, f);
    renderer.render(SPREAD_SCENE, SPREAD_CAMERA);
  }
  renderer.setRenderTarget(target, face, mip);
}
/**
 * Each face is drawn anti-aliased (`samples` a texel) into a 2D target of its size, then copied into the cube's face
 * (three draws no cube target multisampled): a post less than a texel across covers some of a texel's samples and is
 * there as faint in every drawing, not whole in one and gone in the next. 0: drawn straight into the cube.
 */
export const SMOOTH = { samples: 4 };
/** The 2D targets the faces are drawn in, by size (one for all the maps of that size). */
const SMOOTHED = new Map<number, THREE.WebGLRenderTarget>();
const COPY_MATERIAL = new THREE.ShaderMaterial({
  uniforms: { src: { value: null } },
  vertexShader: 'void main() { gl_Position = vec4( position.xy, 0.0, 1.0 ); }',
  fragmentShader: `
uniform sampler2D src;
// (a NaN or infinite texel taken as black: the blur would spread it over the whole map, the paint reflecting it to
// the screen's bloom - all black - and to the next car's map, and back). Told by its bits (an exponent all ones):
// isnan/isinf are compiled away on some drivers.
void main() {
	vec4 c = texelFetch( src, ivec2( gl_FragCoord.xy ), 0 );
	uvec4 e = floatBitsToUint( c ) & 0x7f800000u;
	gl_FragColor = any( equal( e, uvec4( 0x7f800000u ) ) ) ? vec4( 0.0, 0.0, 0.0, 1.0 ) : c;
}`,
  depthTest: false,
  depthWrite: false,
  blending: THREE.NoBlending,
});
const COPY_SCENE = new THREE.Scene();
const COPY_QUAD = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), COPY_MATERIAL);
COPY_QUAD.frustumCulled = false;
COPY_SCENE.add(COPY_QUAD);

/** The 2D target a `size` px face is drawn in with `samples`, made (or remade for new samples) when first wanted. */
function smoothedOf(size: number, samples: number): THREE.WebGLRenderTarget {
  let t = SMOOTHED.get(size);
  if (t && t.samples !== samples) {
    t.dispose();
    t = undefined;
  }
  if (!t) {
    t = new THREE.WebGLRenderTarget(size, size, { type: THREE.HalfFloatType, generateMipmaps: false, samples });
    SMOOTHED.set(size, t);
  }
  return t;
}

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

/**
 * The heights (world y, lowest and highest) of what is drawn in the maps under `root` as it is laid now - each
 * instance's box: kept, so a map's up face leaves out what is all below its camera (the road, the rails), its down
 * face what is all above it (the lamps' lenses) - each always out of that face's view, three drawing it there all
 * the same when not culled (those laid along the road round the player). Again each time it is laid anew (laid
 * before, its instances all at the origin: a whole city's buildings "under" the camera). Not what a shader of its
 * own places (ShaderMaterial: its vertices' heights not its own - the city's cars' lights), nor what is never in
 * the maps (leaveOutOfReflections).
 */
export function keepHeights(root: THREE.Object3D): void {
  root.updateWorldMatrix(true, true);
  const m = new THREE.Matrix4();
  root.traverse((o) => {
    const d = o as THREE.Mesh;
    delete o.userData.heights;
    if (!(d.isMesh || (o as THREE.Points).isPoints || (o as THREE.Line).isLine) || o.userData.unreflected) return;
    if ((d.material as THREE.ShaderMaterial).isShaderMaterial || !d.geometry.getAttribute('position')) return;
    const inst = (o as THREE.InstancedMesh).isInstancedMesh ? (o as THREE.InstancedMesh) : null;
    // (an instanced geometry as made; any other as laid now)
    if (!inst || !d.geometry.boundingBox) d.geometry.computeBoundingBox();
    const box = d.geometry.boundingBox!;
    let lo = Infinity;
    let hi = -Infinity;
    for (let k = 0; k < (inst ? inst.count : 1); k++) {
      if (inst) inst.getMatrixAt(k, m).premultiply(o.matrixWorld);
      else m.copy(o.matrixWorld);
      BOX.copy(box).applyMatrix4(m);
      lo = Math.min(lo, BOX.min.y);
      hi = Math.max(hi, BOX.max.y);
    }
    if (lo <= hi) o.userData.heights = [lo, hi];
  });
}
const BOX = new THREE.Box3();

/** The layer of things only the cube cameras see (in the cars' reflections, not on the screen: the garage's
 *  backdrop behind its camera). */
export const REFLECTED_ONLY_LAYER = 4;

/** The lit windows' brightness, times (a uniform for the city's shaders): 1, but REFLECTION.windows while a map is drawn. */
export const REFLECTED_WINDOWS: THREE.IUniform<number> = { value: 1 };

/** The map only reflected, not lighting the parts too (three's environment map lights a part from all round as well -
 *  the lamps' light a second time, on top of the scene's own lights that already light it). */
const SPECULAR_ONLY = THREE.ShaderChunk.lights_fragment_maps.replace('iblIrradiance += getIBLIrradiance( geometryNormal );', '');
if (SPECULAR_ONLY === THREE.ShaderChunk.lights_fragment_maps) throw new Error('carReflections: three\'s IBL chunk changed');
/**
 * The clear coat glossy with the map only, not with the lamps too: three's clear coat gives each light a highlight of
 * its own - at the coat's roughness (all but a mirror) a pinpoint far over 1, the bloom spreading it into a haze (the
 * garage's car's nose aglow as the reflections came on). The lamps are in the map anyway; the paint under it keeps
 * its own sheen of them.
 */
const COAT_LAMPS = 'clearcoatSpecularDirect += ccIrradiance * BRDF_GGX_Clearcoat( directLight.direction, geometryViewDir, geometryClearcoatNormal, material );';
const COAT_MAP_ONLY = THREE.ShaderChunk.lights_physical_pars_fragment.replace(COAT_LAMPS, '');
if (COAT_MAP_ONLY === THREE.ShaderChunk.lights_physical_pars_fragment) throw new Error('carReflections: three\'s clear coat chunk changed');
/**
 * The glass the same (its own gloss, all but a mirror, as the coat's): the garage's street lamp a pinpoint on the
 * windscreen, the bloom a ball of light round it, once the glass was bulged (vehicles/smoothNormals: some point of
 * it facing the lamp into the camera from a whole range of the camera's swing). The lamp's in the map: a small one.
 */
const GLASS_LAMPS = 'reflectedLight.directSpecular += irradiance * specularBRDF * material.multiScatteringCompensation;';
const GLASS_MAP_ONLY = COAT_MAP_ONLY.replace(GLASS_LAMPS, '');
if (GLASS_MAP_ONLY === COAT_MAP_ONLY) throw new Error('carReflections: three\'s direct specular chunk changed');
/** The map looked up stretched (ReflectionParams.stretch): a direction above the horizon taken lower, by `reflectStretch` (1 / stretch). */
const STRETCH_AT = 'reflectVec = transformDirectionByInverseViewMatrix( reflectVec, viewMatrix );';
const STRETCHED = THREE.ShaderChunk.envmap_physical_pars_fragment.replace(
  STRETCH_AT,
  `${STRETCH_AT}\n\t\t\tif ( reflectVec.y > 0.0 ) reflectVec = normalize( vec3( reflectVec.x, reflectVec.y * reflectStretch, reflectVec.z ) );`,
);
if (STRETCHED === THREE.ShaderChunk.envmap_physical_pars_fragment) throw new Error('carReflections: three\'s envmap chunk changed');
/**
 * Off (ReflectionParams.on false) on a course: the map looked up from the road's probes (render/roadProbes) - the two
 * either side of the car, mixed by `probeMix` - each toward where the reflected ray meets the road's surface where
 * the car is (`probeGround`: its plane, normal and offset - the road's grade and bank in it): the road, its markings,
 * the lamps' pools on it the same thing from either probe (no ghost of the one in the other), as from where the car
 * is. A ray not down to it looked up as it is: the far off the same from either (the road only - walls along its
 * edges and a ceiling at the lamps' height fit the courses' rails, cuts' faces and lamps worse: further from the map
 * drawn where the car is). Eased off as the road it meets is far (FAR_HIT m): its texels there the far's anyway.
 */
const FAR_HIT = [150, 300];
const PROBE_PARS = `
uniform samplerCube probeMapA;
uniform samplerCube probeMapB;
uniform vec3 probeA;
uniform vec3 probeB;
uniform float probeMix;
uniform vec4 probeGround;
varying vec3 vProbeWorld;
vec4 probeLookup( const in vec3 dw, const in float mip ) {
	float h = dot( probeGround.xyz, vProbeWorld ) + probeGround.w;
	float down = dot( probeGround.xyz, dw );
	float t = h > 0.0 && down < -1e-3 ? - h / down : 1e4;
	float keep = 1.0 - smoothstep( ${FAR_HIT[0].toFixed(1)}, ${FAR_HIT[1].toFixed(1)}, t );
	vec3 hit = vProbeWorld + min( t, 1e4 ) * dw;
	vec4 a = textureLod( probeMapA, normalize( mix( dw, normalize( hit - probeA ), keep ) ), mip );
	vec4 b = textureLod( probeMapB, normalize( mix( dw, normalize( hit - probeB ), keep ) ), mip );
	return mix( a, b, probeMix );
}
`;
/**
 * The map looked up stretched, and off on a course from the road's probes (PROBE_PARS); what is read dimmed where the
 * part's own body blocks that direction (selfOcclusion: the parts that carry it).
 */
const PROBE_AT = 'vec4 envMapColor = textureLod( envMap, envMapRotation * reflectVec, roughnessToMip( roughness ) );';
/**
 * A live map faded in over the one before it (`fadeMix`, 0..1: CarReflections' fade) - the reflection sliding from
 * one drawing to the next, not stepping. Each blurred its own (fadeCur, fadePrev), both fixed to the world (the user's
 * call): the road and the scenery where they are in either while the car turns (a drift) - no double image of them.
 *
 * And each looked up from where it was drawn (fadeCurAt, fadePrevAt) toward where the reflected ray meets the road
 * round the car (CarReflections.corridor: the road's surface, a wall up from either edge - the rails, the posts by
 * them): what is there in the same place in either map as the car goes on, not two of it, one fading out as the other
 * fades in (the user's: the posts by the road). Eased off up the walls (CORRIDOR_UP m: the lamps, the buildings - far
 * off, the walls no fit) and far along them (FAR_HIT m): those looked up as they are.
 */
const CORRIDOR_UP = [4, 8];
const FADE_PARS = `
uniform samplerCube fadeCur;
uniform samplerCube fadePrev;
uniform float fadeMix;
uniform vec3 fadeCurAt;
uniform vec3 fadePrevAt;
uniform vec4 corrGround;
uniform vec4 corrSide;
uniform vec2 corrEdges;
uniform float corrOn;
varying vec3 vProbeWorld;
vec4 fadeLookup( const in vec3 dw, const in float mip ) {
	vec3 p = vProbeWorld;
	float t = 1e4;
	float h = dot( corrGround.xyz, p ) + corrGround.w;
	float down = dot( corrGround.xyz, dw );
	if ( h > 0.0 && down < -1e-3 ) t = - h / down;
	float u = dot( corrSide.xyz, p ) + corrSide.w;
	float across = dot( corrSide.xyz, dw );
	float tw = across > 1e-3 ? ( corrEdges.y - u ) / across : across < -1e-3 ? ( corrEdges.x - u ) / across : -1.0;
	if ( tw > 0.0 ) t = min( t, tw );
	vec3 hit = p + t * dw;
	float up = dot( corrGround.xyz, hit ) + corrGround.w;
	float keep = corrOn * ( 1.0 - smoothstep( ${FAR_HIT[0].toFixed(1)}, ${FAR_HIT[1].toFixed(1)}, t ) ) * ( 1.0 - smoothstep( ${CORRIDOR_UP[0].toFixed(1)}, ${CORRIDOR_UP[1].toFixed(1)}, up ) );
	vec4 a = textureLod( fadePrev, normalize( mix( dw, normalize( hit - fadePrevAt ), keep ) ), mip );
	vec4 b = textureLod( fadeCur, normalize( mix( dw, normalize( hit - fadeCurAt ), keep ) ), mip );
	return mix( a, b, fadeMix );
}
`;
const FADED_AT = `vec4 envMapColor = fadeLookup( reflectVec, roughnessToMip( roughness ) );`;
const PROBED = STRETCHED.replace(
  PROBE_AT,
  `#if defined( ROAD_PROBES )\n\t\t\tvec4 envMapColor = probeLookup( reflectVec, roughnessToMip( roughness ) );\n\t\t\t#elif defined( LIVE_FADE )\n\t\t\t${FADED_AT}\n\t\t\t#else\n\t\t\t${PROBE_AT}\n\t\t\t#endif\n\t\t\t${selfOcclusionDim('envMapColor', 'reflectVec')}`,
).replace('#ifdef USE_ENVMAP', `#ifdef USE_ENVMAP\n#ifdef ROAD_PROBES\n${PROBE_PARS}\n#endif\n#ifdef LIVE_FADE\n${FADE_PARS}\n#endif`);
if (PROBED === STRETCHED || !PROBED.includes('probeLookup( reflectVec')) throw new Error('carReflections: three\'s envmap chunk changed');
/** The fragment's world position, for the probes' lookup. */
const WORLD_AT = '#include <worldpos_vertex>';

/** The road's probes as a car's parts look them up (RoadProbes.view): the two, how much of the second, and the road's surface where the car is. */
export interface ProbeView {
  a: THREE.Texture;
  b: THREE.Texture;
  posA: THREE.Vector3;
  posB: THREE.Vector3;
  mix: number;
  /** The road's surface's plane at the car: its up normal (xyz) and offset (w: normal . point + w = height over it). */
  ground: THREE.Vector4;
}

/** The sky's dome (2500 m out) within the cube camera's reach: the city's glow along the horizon. */
const FAR = 3000;

/** REFLECTION changed (the tuning panel): every reflection's copies and map anew. */
export function retuneReflections(): void {
  for (const r of all) r.retune();
}

/**
 * What a drawing round a point leaves out besides what the reflections always do (leaveOutOfReflections): the drawn
 * things under `roots`; `darken`, their lights at nothing too (hidden, the scene's lights changing in number, every
 * material's shaders anew) but those `lit`; `before` and `after` round it (something else of theirs put out and back).
 */
export interface Unseen {
  roots: readonly THREE.Object3D[];
  darken?: boolean;
  lit?: readonly THREE.Light[];
  before?: () => void;
  after?: () => void;
}

/**
 * A cube map drawn round a point face by face (as three's CubeCamera draws all six), as the cars' reflections see
 * the scene: what they leave out hidden, the lights' glows (lightFlares: sized in the screen's pixels) sized for the
 * cube's faces (90 degrees, `size` px) - left as the screen's, each glow ~9x as wide in the map: a lamp's glow filling
 * a face, the car lit by it - the city's lit windows as REFLECTION.windows says. The scene's shadows as they are.
 */
export class RoundDrawing {
  readonly target: THREE.WebGLCubeRenderTarget;
  readonly cam: THREE.CubeCamera;
  /** The face to draw next (0..5). */
  face = 0;

  constructor(readonly size: number, near: number) {
    this.target = new THREE.WebGLCubeRenderTarget(size, { type: THREE.HalfFloatType, generateMipmaps: false });
    // (seeing what the screen does and REFLECTED_ONLY_LAYER)
    this.cam = new THREE.CubeCamera(near, FAR, this.target);
    for (const c of this.cam.children) c.layers.enable(REFLECTED_ONLY_LAYER);
  }

  setNear(near: number): void {
    this.cam.children.forEach((c) => {
      const pc = c as THREE.PerspectiveCamera;
      pc.near = near;
      pc.updateProjectionMatrix();
    });
  }

  dispose(): void {
    this.target.dispose();
  }

  /** The next faces, up to `n`, drawn from `at` - stopping at the sixth (the map whole anew: blurred anew where it is reflected). How many. */
  draw(renderer: THREE.WebGLRenderer, scene: THREE.Scene, at: THREE.Vector3, n: number, windows: number, unseen: Unseen): number {
    this.cam.position.copy(at);
    this.cam.updateMatrixWorld();
    const shadows = renderer.shadowMap.autoUpdate;
    renderer.shadowMap.autoUpdate = false;
    const hidden: THREE.Object3D[] = [];
    const dark = new Map<THREE.Light, number>();
    for (const root of unseen.roots)
      root.traverseVisible((o) => {
        const d = o as THREE.Mesh & THREE.Sprite & THREE.Points & THREE.Line;
        if (d.isMesh || d.isSprite || d.isPoints || d.isLine) hidden.push(o);
        else if (unseen.darken && (o as THREE.Light).isLight && !unseen.lit?.includes(o as THREE.Light))
          dark.set(o as THREE.Light, (o as THREE.Light).intensity);
      });
    const glows = new Map<THREE.IUniform<number>, number>(); // (as they were; a material may be shared)
    HEIGHTED.length = 0;
    SPHERED.length = 0;
    scene.traverseVisible((o) => {
      if (o.userData.unreflected) hidden.push(o);
      else {
        if (o.userData.heights) HEIGHTED.push(o);
        if (o.userData.reflectSphere) SPHERED.push(o);
      }
      const u = ((o as THREE.Points).isPoints && ((o as THREE.Points).material as THREE.ShaderMaterial).uniforms) || null;
      if (!u?.scale || !u.minPx || glows.has(u.scale)) return;
      glows.set(u.scale, u.scale.value).set(u.minPx, u.minPx.value);
      u.scale.value = this.size / 2; // (size / 2 / tan 45)
      u.minPx.value = 1;
    });
    for (const o of hidden) o.visible = false;
    for (const l of dark.keys()) l.intensity = 0;
    unseen.before?.();
    REFLECTED_WINDOWS.value = windows;
    const drawn = this.drawFaces(renderer, scene, Math.floor(n));
    REFLECTED_WINDOWS.value = 1;
    unseen.after?.();
    for (const [l, v] of dark) l.intensity = v;
    for (const [u, v] of glows) u.value = v;
    for (const o of hidden) o.visible = true;
    renderer.shadowMap.autoUpdate = shadows;
    return drawn;
  }

  /** The next faces, up to `n` (as three's CubeCamera.update draws all six), stopping at the sixth; how many. */
  private drawFaces(renderer: THREE.WebGLRenderer, scene: THREE.Scene, n: number): number {
    const cam = this.cam;
    if (cam.coordinateSystem !== renderer.coordinateSystem) {
      cam.coordinateSystem = renderer.coordinateSystem;
      cam.updateCoordinateSystem();
    }
    const target = renderer.getRenderTarget();
    const face = renderer.getActiveCubeFace();
    const mip = renderer.getActiveMipmapLevel();
    let drawn = 0;
    const y = cam.position.y;
    const out: THREE.Object3D[] = [];
    while (drawn < n) {
      // (the up face (2) sees only what is above the camera, the down face (3) only what is below)
      out.length = 0;
      if (this.face === 2 || this.face === 3)
        for (const o of HEIGHTED) {
          const [lo, hi] = o.userData.heights as [number, number];
          if (this.face === 2 ? hi < y : lo > y) out.push(o);
        }
      if (SPHERED.length) {
        const c = cam.children[this.face] as THREE.PerspectiveCamera;
        FRUSTUM.setFromProjectionMatrix(VIEW.multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse), c.coordinateSystem);
        for (const o of SPHERED) if (!FRUSTUM.intersectsSphere(o.userData.reflectSphere as THREE.Sphere)) out.push(o);
      }
      for (const o of out) o.visible = false;
      if (SMOOTH.samples > 0) {
        const smoothed = smoothedOf(this.size, SMOOTH.samples);
        renderer.setRenderTarget(smoothed);
        renderer.render(scene, cam.children[this.face] as THREE.Camera);
        COPY_MATERIAL.uniforms.src.value = smoothed.texture;
        renderer.setRenderTarget(this.target, this.face);
        renderer.render(COPY_SCENE, SPREAD_CAMERA);
      } else {
        renderer.setRenderTarget(this.target, this.face);
        renderer.render(scene, cam.children[this.face] as THREE.Camera);
      }
      for (const o of out) o.visible = true;
      drawn++;
      this.face = (this.face + 1) % 6;
      if (this.face === 0) break;
    }
    renderer.setRenderTarget(target, face, mip);
    if (this.face === 0) this.target.texture.needsPMREMUpdate = true;
    return drawn;
  }
}
/** What is drawn with its heights kept (keepHeights), as a drawing found it: left out of the faces it can't be seen in. */
const HEIGHTED: THREE.Object3D[] = [];
/** What is drawn with a world sphere round it for the maps (userData.reflectSphere: BodyInstances' traffic), likewise. */
const SPHERED: THREE.Object3D[] = [];
const AT = new THREE.Vector3();

export class CarReflections {
  private round: RoundDrawing;
  private readonly copies = new Map<THREE.Material, THREE.MeshStandardMaterial>();
  /** Its car's own parts' copies (adopt `own`: a material may be shared with the traffic). */
  private readonly ownCopies = new Map<THREE.Material, THREE.MeshStandardMaterial>();
  /** Drawing its own map (off: a racer far from the player - on a course the road's probes, else its parts as without). */
  private active = true;
  /** Its map drawn whole since it was (re)made or turned on: till then the probes, or its parts as without (not a map half drawn, or one of where its car was long ago). */
  private ready = false;
  /**
   * Live: its maps drawn whole, blurred for the parts' roughness (two in turn, `latest` the newest: the one before
   * faded out under it - FADE_PARS), the fade's uniforms; frames since the newest was blurred, the fade's length
   * (frames the newest took to draw), and the next map shown at once (none faded from: a cut, a map anew).
   */
  private readonly blurred: (THREE.WebGLCubeRenderTarget | null)[] = [null, null];
  /** Its newest map's bright things spread (spreadBright), to be blurred. */
  private spread: THREE.WebGLCubeRenderTarget | null = null;
  private latest = 0;
  private readonly fadeUniforms = {
    fadeCur: { value: null as THREE.Texture | null },
    fadePrev: { value: null as THREE.Texture | null },
    fadeMix: { value: 1 },
    fadeCurAt: { value: new THREE.Vector3() },
    fadePrevAt: { value: new THREE.Vector3() },
    corrGround: { value: new THREE.Vector4() },
    corrSide: { value: new THREE.Vector4() },
    corrEdges: { value: new THREE.Vector2() },
    corrOn: { value: 0 },
  };
  /** Where each blurred map was drawn from (its faces' points, on average - drawn over frames); the faces so far. */
  private readonly drawnAt = [new THREE.Vector3(), new THREE.Vector3()];
  private readonly facesAt = new THREE.Vector3();
  private facesSoFar = 0;
  private sinceWhole = 0;
  private fadeFrames = 1;
  private fadeNext = false;
  /** Its copies' `reflectStretch` (1 / the stretch). */
  private readonly stretchK: THREE.IUniform<number> = { value: 1 };

  /** Its params' `on` as last retuned: changed, its map drawn anew (the live one, or the still one). */
  private wasOn: boolean;
  /** Off, on a course: the road's probes as its car's parts look them up (probe; null: none - the still map). */
  private view: ProbeView | null = null;
  /** Its copies' uniforms for the probes (PROBE_PARS) - given every program of theirs, the probes' or not (three keeps a material's uniforms of its last compiled program, whichever it goes back to). */
  private readonly probeUniforms = {
    probeMapA: { value: null as THREE.Texture | null },
    probeMapB: { value: null as THREE.Texture | null },
    probeA: { value: new THREE.Vector3() },
    probeB: { value: new THREE.Vector3() },
    probeMix: { value: 0 },
    probeGround: { value: new THREE.Vector4() },
  };

  /** `stretch`: its own (the garage's), in place of params.stretch. `stillFrom`: off, the still map its copies reflect (none: its own). */
  constructor(
    private readonly params: ReflectionParams = REFLECTION,
    private readonly stretch: number | null = null,
    private readonly stillFrom: CarReflections | null = null,
  ) {
    this.wasOn = params.on;
    this.round = new RoundDrawing(params.size, params.near);
    all.add(this);
  }

  /** Its own live map shown (drawn whole, blurred). */
  private get live(): boolean {
    return this.params.on && this.active && this.ready && !!this.blurred[0];
  }

  /** Looking the road's probes up (on a course, its own live map not shown) - not the still map. */
  private get probed(): boolean {
    return !!this.view && !this.live;
  }

  /**
   * On a course: the road's probes its parts look up while its own live map is not shown, each frame (RoadProbes.view:
   * those round its car), or none (the still map; on: its parts as without). From probes to none or back: its copies anew.
   */
  probe(view: ProbeView | null): void {
    const was = this.probed;
    this.view = view;
    if (view) {
      const u = this.probeUniforms;
      u.probeMapA.value = view.a;
      u.probeMapB.value = view.b;
      u.probeA.value.copy(view.posA);
      u.probeB.value.copy(view.posB);
      u.probeMix.value = view.mix;
      u.probeGround.value.copy(view.ground);
    }
    if (this.probed !== was) this.tuneAll();
  }

  /**
   * The car parts under `root` reflecting the map (their materials swapped for copies with it; once each). `own`:
   * the map's car's own parts (copies of their own - a material may be shared with the traffic's - turned with it).
   */
  adopt(root: THREE.Object3D, own = false): void {
    root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh || Array.isArray(mesh.material)) return;
      const m = mesh.material;
      if (anyCopy.has(m) || !reflects(m)) return;
      mesh.material = this.copyOf(m, own ? this.ownCopies : this.copies);
    });
  }

  private *allCopies(): Iterable<THREE.MeshStandardMaterial> {
    yield* this.copies.values();
    yield* this.ownCopies.values();
  }

  private copyOf(m: THREE.MeshStandardMaterial, copies: Map<THREE.Material, THREE.MeshStandardMaterial>): THREE.MeshStandardMaterial {
    let c = copies.get(m);
    if (c) return c;
    if (m.name === 'paint') {
      // (a physical material, the paint's own settings copied over: its clear coat on top)
      const p = new THREE.MeshPhysicalMaterial();
      THREE.MeshStandardMaterial.prototype.copy.call(p, m);
      p.defines = { STANDARD: '', PHYSICAL: '' };
      p.userData.roughness = m.roughness; // (its own: off, under the still map, at most stillPaintRoughness)
      c = p;
    } else c = m.clone();
    // (the plain parts' shader changes: a copy doesn't take them by itself; then the map's light taken out)
    const own = m.onBeforeCompile;
    const key = m.customProgramCacheKey();
    const glass = m.name === 'glass';
    const occluded = selfOccluded(m);
    c.onBeforeCompile = (shader, renderer) => {
      own.call(c, shader, renderer);
      if (occluded) withSelfOcclusion(shader);
      if (!this.params.lightFromMap) shader.fragmentShader = shader.fragmentShader.replace('#include <lights_fragment_maps>', SPECULAR_ONLY);
      shader.uniforms.reflectStretch = this.stretchK;
      Object.assign(shader.uniforms, this.probeUniforms, this.fadeUniforms);
      const probes = this.probed ? '#define ROAD_PROBES\n' : '';
      shader.fragmentShader =
        probes +
        (this.live ? '#define LIVE_FADE\n' : '') +
        'uniform float reflectStretch;\n' +
        shader.fragmentShader
          .replace('#include <envmap_physical_pars_fragment>', PROBED)
          .replace('#include <lights_physical_pars_fragment>', glass ? GLASS_MAP_ONLY : COAT_MAP_ONLY);
      if (probes || this.live)
        shader.vertexShader =
          'varying vec3 vProbeWorld;\n' +
          shader.vertexShader.replace(WORLD_AT, `${WORLD_AT}\n\tvProbeWorld = worldPosition.xyz;`);
    };
    c.customProgramCacheKey = () =>
      `${key}|${this.params.lightFromMap ? 'lit' : 'reflectOnly'}|stretch|${glass ? 'glassMapOnly' : 'coatMapOnly'}${this.probed ? '|probes' : ''}${this.live ? '|fade' : ''}${occluded ? '|selfOcclusion' : ''}`;
    copies.set(m, c);
    anyCopy.add(c);
    this.tune(c);
    return c;
  }

  /**
   * The road round its car now, for its live maps' lookups (FADE_PARS): its surface's plane (up normal, offset: as
   * groundPlane), its across (a level unit vector to the road's +d, and the offset: . point + w = d), and its edges'
   * d either side (left, right) - or none (off a course: looked up as they are).
   */
  corridor(ground: THREE.Vector4 | null, across?: THREE.Vector4, left = 0, right = 0): void {
    const u = this.fadeUniforms;
    u.corrOn.value = ground ? 1 : 0;
    if (!ground) return;
    u.corrGround.value.copy(ground);
    u.corrSide.value.copy(across!);
    u.corrEdges.value.set(left, right);
  }

  /** Drawing its own map (setActive). */
  get drawing(): boolean {
    return this.active;
  }

  /** Drawing its own map or not (not: the probes, or its copies without a map; again, those till it is drawn whole anew). */
  setActive(active: boolean): void {
    if (active === this.active) return;
    this.active = active;
    if (!active && this.params.on) this.unready();
    this.tuneAll();
  }

  /** Its map to be drawn whole from the start before its parts reflect it again (shown at once, not faded in). */
  private unready(): void {
    this.ready = false;
    this.round.face = 0;
    this.fadeNext = true;
  }

  /** Its blurred maps (and their spread one) let go (a new size). */
  private dropBlurred(): void {
    this.spread?.dispose();
    this.spread = null;
    for (const b of this.blurred) b?.dispose();
    this.blurred.fill(null);
    this.latest = 0;
  }

  /** Done with (its car gone): its map and copies let go. */
  dispose(): void {
    this.round.dispose();
    this.dropBlurred();
    for (const c of this.allCopies()) c.dispose();
    all.delete(this);
  }

  private tune(c: THREE.MeshStandardMaterial): void {
    const p = this.params;
    const on = this.live;
    // (its live map not shown: on a course the road's probes; off elsewhere the still map, once it is drawn - its own
    // or stillFrom's - each paint's roughness at most stillPaintRoughness under either)
    const probed = this.probed;
    const from = p.on || probed ? null : (this.stillFrom ?? this);
    const still = probed || !!from?.ready;
    this.stretchK.value = 1 / Math.max(1, this.stretch ?? p.stretch); // (a uniform: no shader change)
    // (the live maps and the probes' their own uniforms: the material's map one of the same size, for three's shader
    // to look them up as - the first blurred one, the same texture always: a new one would make three's program anew)
    c.envMap = on ? this.blurred[0]!.texture : probed ? this.view!.a : still ? from!.round.target.texture : null;
    c.envMapIntensity = p.strength * reflectShare(c); // (a rim's lip, a disc: more of the map than the paint)
    if ((c as THREE.MeshPhysicalMaterial).isMeshPhysicalMaterial) {
      const q = c as THREE.MeshPhysicalMaterial;
      q.clearcoat = c.envMap ? p.clearcoat : 0;
      q.clearcoatRoughness = p.clearcoatRoughness;
      const own = (q.userData.roughness as number | undefined) ?? q.roughness;
      q.roughness = still ? Math.min(own, p.stillPaintRoughness) : own;
    }
    c.needsUpdate = true;
  }

  /** Its copies tuned anew (its map, or the still one it shares, drawn whole or not now). */
  private tuneAll(): void {
    for (const c of this.allCopies()) this.tune(c);
  }

  /** The settings changed (the tuning panel): the copies, the map's size. */
  retune(): void {
    if (this.round.size !== this.params.size) {
      this.round.dispose();
      this.round = new RoundDrawing(this.params.size, this.params.near);
      this.dropBlurred();
      this.unready();
    }
    // (on or off anew: the map it had stale - the live one of where the car was then, maybe half drawn; the still one
    // turned with the car as last drawn - not shown till drawn anew)
    if (this.params.on !== this.wasOn) {
      this.wasOn = this.params.on;
      this.unready();
    }
    this.round.setNear(this.params.near);
    for (const c of this.allCopies()) this.tune(c);
  }

  /**
   * A frame on: its newest map faded in over the one before by as many frames as it took to draw (the user's: by
   * frames). Each frame, for every car drawing its own.
   */
  tick(): void {
    this.sinceWhole++;
    const m = this.fadeUniforms.fadeMix;
    if (m.value < 1) m.value = Math.min(1, m.value + 1 / this.fadeFrames);
  }

  /** Its map drawn whole: blurred into the older of its two (the newest kept to fade from - none at first, or after a cut). */
  private blur(renderer: THREE.WebGLRenderer): void {
    let gen = BLURRERS.get(renderer);
    if (!gen) BLURRERS.set(renderer, (gen = new THREE.PMREMGenerator(renderer)));
    const first = !this.blurred[0];
    const k = first ? 0 : this.latest ^ 1;
    let src = this.round.target.texture;
    if (SPREAD.on) {
      this.spread ??= new THREE.WebGLCubeRenderTarget(this.round.size, { type: THREE.HalfFloatType, generateMipmaps: false });
      spreadBright(renderer, src, this.spread);
      src = this.spread.texture;
    }
    this.blurred[k] = gen.fromCubemap(src, this.blurred[k] ?? undefined) as THREE.WebGLCubeRenderTarget;
    this.drawnAt[k].copy(this.facesAt).divideScalar(Math.max(1, this.facesSoFar));
    const u = this.fadeUniforms;
    u.fadeCur.value = this.blurred[k]!.texture;
    u.fadeCurAt.value.copy(this.drawnAt[k]);
    if (first || this.fadeNext || !this.ready) {
      u.fadePrev.value = u.fadeCur.value;
      u.fadePrevAt.value.copy(this.drawnAt[k]);
      u.fadeMix.value = 1;
    } else {
      u.fadePrev.value = this.blurred[this.latest]!.texture;
      u.fadePrevAt.value.copy(this.drawnAt[this.latest]);
      u.fadeMix.value = 0;
      this.fadeFrames = Math.max(1, this.sinceWhole);
    }
    this.latest = k;
    this.sinceWhole = 0;
    this.fadeNext = false;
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
   * The map's next `faces` of its six drawn from `at` (the car's origin), in turn - stopping at its last: the map
   * whole anew then (the renderer's blurring of it for the rougher parts redone). How many drawn. `own`: the car
   * itself, hidden. The scene's shadows as they are.
   */
  update(renderer: THREE.WebGLRenderer, scene: THREE.Scene, at: THREE.Vector3, faces: number, own?: THREE.Object3D): number {
    // (off: the still map, its own, drawn till it is whole - then not again till redrawn)
    const live = this.params.on;
    if ((live ? !this.active : this.stillFrom || this.ready) || faces < 1) return 0;
    // (the car's own drawn things - body, exhaust flames - not the car: its headlights' real lights stay)
    AT.set(at.x, at.y + this.params.lift, at.z);
    if (this.round.face === 0) {
      this.facesAt.set(0, 0, 0);
      this.facesSoFar = 0;
    }
    const drawn = this.round.draw(renderer, scene, AT, faces, this.params.windows, { roots: own ? [own] : [] });
    this.facesAt.addScaledVector(AT, drawn);
    this.facesSoFar += drawn;
    if (this.round.face === 0) {
      // (whole: live, blurred - faded in; reflected from now, if not yet)
      if (live) this.blur(renderer);
      if (!this.ready) {
        this.ready = true;
        this.tuneAll();
        if (!live) for (const r of all) if (r.stillFrom === this) r.tuneAll(); // (those sharing the still map)
      }
    }
    return drawn;
  }

  /** The map drawn whole now, from its first face (a face part-way through dropped), shown at once: update's six. How many drawn. */
  redraw(renderer: THREE.WebGLRenderer, scene: THREE.Scene, at: THREE.Vector3, own?: THREE.Object3D): number {
    this.round.face = 0;
    this.fadeNext = true;
    if (!this.params.on) this.ready = false; // (the still map: drawn whole again, here)
    return this.update(renderer, scene, at, 6, own);
  }
}
