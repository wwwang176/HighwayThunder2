import * as THREE from 'three';
import type { Centerline } from '../road/centerline';
import { REFLECTION, RoundDrawing, type ProbeView, type Unseen } from './carReflections';

/** A course for the probes: its road, and the s they are laid from and to. */
export interface ProbeCourse {
  road: Centerline;
  from: number;
  to: number;
}

/**
 * The road's probes (reflections off, on a course): cube maps drawn at points along the road's centre line, ahead of
 * the player, of what stands along it (not what moves: the cars, the traffic, their lamps' light) - lit as a car's own
 * headlights light it, the car standing there facing down the road (the chevron boards, the rail's reflectors: lit by
 * nothing else) - each car's parts looking up the two either side of it (render/carReflections' PROBE_PARS: toward
 * where the reflected ray meets the road).
 *
 * - `height`: over the road's surface (m): the cars' own maps' (their origin, REFLECTION.lift over it).
 * - `spacing`: m apart, the same on a straight as in a hairpin - drawn a second by a car's speed (on the highway at
 *   300 km/h about 7). Measured against the map drawn where the car is (each lane, all round): the error grows with
 *   the spacing on either course (the mountain's scenery near, the highway's wet road mirroring its lamps), not
 *   with the bend - closer in the bends and further on the straights no better for as many drawn a second.
 * - `blend`: the share of the way from one to the next over which a car's parts go from the one to the other (eased):
 *   all of it - as near the truth as less, the least jump.
 * - `ahead`: how many drawn ahead of the player's station (and the one behind it: backing up).
 * - `fade`: frames a probe newly drawn takes to come in (none snapping in).
 */
export const PROBES = {
  size: 128, // (the user's: as good as 256 under the paint's roughness, a quarter of the memory)
  height: 0.8,
  spacing: 12,
  blend: 1,
  ahead: 5,
  fade: 12,
};

interface Slot {
  station: number;
  pos: THREE.Vector3;
  pmrem: THREE.WebGLCubeRenderTarget | null;
  ready: boolean;
  /** 0 .. 1 coming in, once ready. */
  shown: number;
}

/** The road's surface's plane at s (ProbeView.ground). */
export function groundPlane(road: Centerline, s: number, out: THREE.Vector4): THREE.Vector4 {
  const c = road.center(s);
  const n = road.surfaceNormal(s, 0);
  const l = Math.hypot(n.x, n.y, n.z);
  const nx = n.x / l, ny = n.y / l, nz = n.z / l;
  return out.set(nx, ny, nz, -(nx * c.x + ny * road.surfaceHeight(s, 0) + nz * c.z));
}

export class RoadProbes {
  private course: ProbeCourse | null = null;
  private stations: number[] = [];
  private readonly round = new RoundDrawing(PROBES.size, REFLECTION.near);
  private readonly pmrem: THREE.PMREMGenerator;
  private readonly slots: Slot[] = [];
  /** The slot whose faces are being drawn (round's face: how far), and one drawn whole, its blurring owed. */
  private drawing: Slot | null = null;
  private blurOwed: Slot | null = null;

  constructor(private readonly renderer: THREE.WebGLRenderer) {
    this.pmrem = new THREE.PMREMGenerator(renderer);
  }

  /** A course's probes (none: no course - the still map), every `spacing` m from its `from` to its `to`; those of the one before let go. */
  setCourse(course: ProbeCourse | null): void {
    this.course = course;
    this.stations = [];
    if (course) {
      const n = Math.max(1, Math.round((course.to - course.from) / PROBES.spacing));
      for (let i = 0; i <= n; i++) this.stations.push(course.from + ((course.to - course.from) * i) / n);
    }
    for (const k of this.slots) {
      k.ready = false;
      k.station = -1;
    }
    this.drawing = null;
    this.blurOwed = null;
  }

  get active(): boolean {
    return !!this.course;
  }

  /** The station at or before s (clamped to the last but one). */
  private stationAt(s: number): number {
    const st = this.stations;
    if (st.length < 2) return 0;
    const i = Math.floor((s - st[0]) / (st[1] - st[0]));
    return Math.min(st.length - 2, Math.max(0, i));
  }

  /**
   * Kept round the player at `s`: the probes of the stations from the one behind to PROBES.ahead ahead, drawn as
   * owed, the nearest first - a face a frame and the next frame its blurring; two faces a frame and the blurring with
   * the last, once fewer than half of those ahead are drawn. `now` (an intro's cut, a reset, a new race), or the two
   * round the player not drawn: those two drawn whole at once. `unseen`: what moves, for a probe drawn at a station (s).
   */
  update(scene: THREE.Scene, s: number, now: boolean, unseen: (s: number) => Unseen): void {
    const course = this.course;
    if (!course) return;
    const i = this.stationAt(s);
    const want = [i, i + 1];
    for (let k = 2; k <= PROBES.ahead; k++) want.push(i + k);
    want.push(i - 1);
    for (let k = want.length - 1; k >= 0; k--) if (want[k] < 0 || want[k] >= this.stations.length) want.splice(k, 1);
    // (slots of stations no longer wanted freed; the wanted without one given one)
    const free = this.slots.filter((k) => !want.includes(k.station));
    for (const j of want) {
      if (this.slots.some((k) => k.station === j)) continue;
      let k = free.shift();
      if (!k) this.slots.push((k = { station: j, pos: new THREE.Vector3(), pmrem: null, ready: false, shown: 0 }));
      if (k === this.drawing) this.drawing = null;
      if (k === this.blurOwed) this.blurOwed = null;
      k.station = j;
      k.ready = false;
      k.shown = 0;
      const st = this.stations[j];
      const c = course.road.center(st);
      k.pos.set(c.x, course.road.surfaceHeight(st, 0) + PROBES.height, c.z);
    }
    for (const k of this.slots) if (k.ready) k.shown = Math.min(1, k.shown + 1 / PROBES.fade);
    const slotOf = (j: number) => this.slots.find((k) => k.station === j)!;
    const round2 = want.slice(0, 2).map(slotOf);
    if (now || round2.some((k) => !k.ready)) {
      for (const k of round2) if (now || !k.ready) this.drawWhole(scene, k, unseen(this.stations[k.station]));
      return;
    }
    const ahead = want.slice(2, PROBES.ahead + 1).map(slotOf);
    const behind = ahead.filter((k) => k.ready).length < ahead.length / 2;
    if (this.blurOwed) {
      this.blur(this.blurOwed);
      this.blurOwed = null;
      if (!behind) return;
    }
    if (!this.drawing) {
      this.drawing = want.map(slotOf).find((k) => !k.ready) ?? null;
      this.round.face = 0;
    }
    const k = this.drawing;
    if (!k) return;
    this.round.draw(this.renderer, scene, k.pos, behind ? 2 : 1, REFLECTION.windows, unseen(this.stations[k.station]));
    if (this.round.face === 0) {
      this.drawing = null;
      if (behind) this.blur(k);
      else this.blurOwed = k;
    }
  }

  private drawWhole(scene: THREE.Scene, k: Slot, unseen: Unseen): void {
    // (one drawn whole before it: blurred first, its faces about to be drawn over; one part-way: begun again later)
    if (this.blurOwed && this.blurOwed !== k) this.blur(this.blurOwed);
    this.blurOwed = null;
    this.drawing = null;
    this.round.face = 0;
    this.round.draw(this.renderer, scene, k.pos, 6, REFLECTION.windows, unseen);
    this.blur(k);
    k.shown = 1;
  }

  /** The faces drawn, blurred for the parts' roughness (the PMREM): the probe ready. */
  private blur(k: Slot): void {
    k.pmrem = this.pmrem.fromCubemap(this.round.target.texture, k.pmrem);
    k.ready = true;
  }

  /**
   * The probes a car at `s` looks up: the two either side of it, the second's share eased in over PROBES.blend of the
   * way between them (and as one newly drawn comes in); one only, or the nearest drawn, when they are not both
   * drawn. Null: none drawn.
   */
  view(s: number, out: ProbeView): ProbeView | null {
    const course = this.course;
    if (!course) return null;
    const i = this.stationAt(s);
    let a: Slot | undefined;
    let b: Slot | undefined;
    for (const k of this.slots) {
      if (!k.ready) continue;
      if (k.station === i) a = k;
      if (k.station === i + 1) b = k;
    }
    let mix = 0;
    if (a && b) {
      const s0 = this.stations[i];
      const u = (s - s0) / (this.stations[i + 1] - s0);
      const h = PROBES.blend / 2;
      const x = Math.min(1, Math.max(0, (u - (0.5 - h)) / Math.max(1e-6, 2 * h)));
      // (the second's share as far as it has come in; the first's what is left, as far as it has)
      mix = 1 - (1 - x * x * (3 - 2 * x) * b.shown) * a.shown;
    } else {
      // (one of them, or the nearest drawn)
      let best = a ?? b;
      if (!best)
        for (const k of this.slots)
          if (k.ready && (!best || Math.abs(this.stations[k.station] - s) < Math.abs(this.stations[best.station] - s))) best = k;
      if (!best) return null;
      a = b = best;
    }
    out.a = a.pmrem!.texture;
    out.b = b!.pmrem!.texture;
    out.posA.copy(a.pos);
    out.posB.copy(b!.pos);
    out.mix = mix;
    groundPlane(course.road, s, out.ground);
    return out;
  }

  /** A view to fill (view's `out`). */
  static newView(): ProbeView {
    const t = new THREE.Texture();
    return { a: t, b: t, posA: new THREE.Vector3(), posB: new THREE.Vector3(), mix: 0, ground: new THREE.Vector4() };
  }

  dispose(): void {
    this.round.dispose();
    for (const k of this.slots) k.pmrem?.dispose();
    this.pmrem.dispose();
  }
}
