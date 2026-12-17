import { MAX_WRECKS, WRECK_LIFETIME, type VehicleKind } from '../config';
import { CAR_COLORS, CONTAINER_COLORS, TRUCK_COLORS } from '../vehicles/models';
import type { EntityRef, PhysicsWorld } from '../physics/physicsWorld';
import { ONCOMING_FRAME, OUR_FRAME, RoadFrame } from '../road/frame';
import { laneCenter, lanesOccupied } from '../road/coords';
import { Agent, Obstacle, TrafficSim } from '../traffic/trafficAI';
import { BEHIND_DESPAWN, DEFAULT_SPACING, FAR_DESPAWN, Occupant, planSpawns, shouldDespawnRange } from '../traffic/spawner';
import { NpcVehicle } from '../vehicles/npcVehicle';
import type { TrafficBox } from '../ai/sensors';
import type { Rng } from '../ai/rng';
import { type Mover, onCourse, WAKE, type Wakeable } from '../traffic/wake';

const SPAWN_INTERVAL = 0.25;
/** Asleep NPCs wake within a racer's reach (rouse); awake ones sleep only this much farther out (no flicking to and fro). */
const SLEEP_MARGIN = 40;

/** A racer as rouse sees it: where it is along our carriageway (s), and how far round it our carriageway's traffic is awake (m). */
export interface Rouser {
  s: number;
  reach: number;
}
/** A car further along than this (m) from a vehicle is not checked for its course to it (closing at 110 m/s for WAKE.ahead s, a truck's length and more). */
const COURSE_NEAR = 80;
const ONCOMING_FIRST_ID = 1_000_000;
/** The game's traffic planned every this many physics steps (60 Hz: its drivers' choices; the bodies driven at 120) - the sims' too. */
export const TRAFFIC_PLAN_EVERY = 2;
/**
 * The game's traffic steered (and its sleepers put where their planners have them) every this many physics steps -
 * 60 Hz; the sims' every step.
 */
export const TRAFFIC_STEER_EVERY = 2;

/** One carriageway: its traffic planner, coordinate frame and direction relative to us. */
export interface TrafficSide {
  name: 'ours' | 'oncoming';
  frame: RoadFrame;
  facing: 1 | -1;
  sim: TrafficSim;
}

/**
 * Where the drivers traffic is kept around are, along our carriageway: the player
 * alone (lead = tail), or a spread-out group of AI cars in training. Traffic is
 * added ahead of the lead and removed only once far behind the tail.
 */
export interface TrafficFocus {
  sLead: number;
  sTail: number;
  vLead: number;
  raceTime: number;
}

/** An obstacle whose numbers are numbers (a body the physics blew up on gives NaN: the planners never see one). */
const finiteObstacle = (o: Obstacle) => Number.isFinite(o.s) && Number.isFinite(o.v) && Number.isFinite(o.dMin) && Number.isFinite(o.dMax) && Number.isFinite(o.length);

/** Position along a carriageway's own s axis of a point at our-carriageway s. */
const frameS = (frame: RoadFrame, s: number) => frame.sOf(s);

/**
 * The traffic on the road: planners for each carriageway, the NPC bodies that
 * follow them, wrecks, spawning and despawning. Shared by the game and AI training.
 */
export class TrafficWorld {
  readonly npcs = new Map<number, NpcVehicle>();
  sides: TrafficSide[] = [];
  spacing = DEFAULT_SPACING;
  /** How far ahead of the first racer traffic goes (opts.gone, else FAR_DESPAWN). */
  private get ahead(): number {
    return this.opts.gone ?? FAR_DESPAWN;
  }
  /** How far behind the last racer (both ways: as far as ahead; else the plain rule's). */
  private get behind(): number {
    return this.opts.bothWays ? this.ahead : BEHIND_DESPAWN;
  }
  private readonly side = new Map<number, TrafficSide>();
  /** When (rouse's `time`) each vehicle was last needed awake (a racer's reach, a car's course to it). */
  private readonly needed = new Map<number, number>();
  private spawnTimer = 0;
  /** The time, and the steps, since the traffic was last planned (stepAI). */
  private sincePlan = 0;
  private stepsSincePlan = 0;
  private stepsSinceSteer = 0;

  constructor(
    private readonly physics: PhysicsWorld,
    public rng: Rng,
    /**
     * `planEvery`: the traffic planned every this many steps (its lane changes and speeds held between; the bodies
     * driven, and those asleep moved, every step). None: every step.
     * `steerEvery`: the awake ones' steering, pedals and lamps set every this many steps (held between: their
     * wheels' springs and the contacts every step); those asleep put where their planners have them as often,
     * going on as they went between. None: every step.
     */
    private readonly opts: { oncoming: boolean; bothWays?: boolean; edge?: [number, number]; gone?: number; planEvery?: number; steerEvery?: number },
  ) {}

  /** Clear all traffic and wrecks and fill the road ahead of the focus (`fill` false: none, a road without traffic). */
  reset(focus: TrafficFocus, occupants: (frame: RoadFrame) => Occupant[], fill = true): void {
    for (const npc of this.npcs.values()) npc.dispose();
    this.npcs.clear();
    this.side.clear();
    this.needed.clear();
    this.sides = [{ name: 'ours', frame: OUR_FRAME, facing: 1, sim: new TrafficSim() }];
    if (this.opts.oncoming) this.sides.push({ name: 'oncoming', frame: ONCOMING_FRAME, facing: -1, sim: new TrafficSim(ONCOMING_FIRST_ID) });
    this.spawnTimer = SPAWN_INTERVAL;
    this.sincePlan = 0;
    this.stepsSincePlan = 0;
    this.stepsSinceSteer = 0;
    if (fill) this.spawn(focus, occupants, true);
  }

  sideOf(id: number): TrafficSide | undefined {
    return this.side.get(id);
  }

  agentOf(id: number): Agent | undefined {
    return this.side.get(id)?.sim.agents.get(id);
  }

  /**
   * Plan traffic on every carriageway (wrecks and `obstacles` are respected; every opts.planEvery steps: `obstacles`
   * asked for only then), then drive the NPC bodies. The awake ones' agents read off their bodies every step (the
   * racers' AIs see them).
   */
  stepAI(dt: number, simTime: number, obstacles: (frame: RoadFrame) => Obstacle[]): void {
    this.sincePlan += dt;
    const plan = ++this.stepsSincePlan >= (this.opts.planEvery ?? 1);
    // A vehicle the physics blew up on (NaN, infinite) gone before it is planned round: kept, every planner seeing it
    // went NaN too, and spawning, never culled, ran on into thousands.
    if (plan) for (const npc of [...this.npcs.values()]) if (!npc.finite()) this.removeNpc(npc);
    for (const side of this.sides) {
      for (const npc of this.npcs.values()) {
        if (!npc.wrecked && !npc.asleep && this.side.get(npc.id) === side) npc.syncAgent(side.sim.agents.get(npc.id)!);
      }
      if (plan) {
        const obs = obstacles(side.frame).filter(finiteObstacle); // (a racer blown up: not seen)
        for (const npc of this.npcs.values()) if (npc.wrecked) obs.push(...npc.obstacles(side.frame));
        side.sim.plan(this.sincePlan, obs, this.rng);
      }
      side.sim.move(dt, false);
    }
    if (plan) {
      this.sincePlan = 0;
      this.stepsSincePlan = 0;
    }
    const steer = ++this.stepsSinceSteer >= (this.opts.steerEvery ?? 1);
    if (steer) this.stepsSinceSteer = 0;
    for (const npc of this.npcs.values()) {
      npc.savePrev();
      if (npc.wrecked) npc.updateWreck(dt, simTime);
      else if (npc.asleep) npc.follow(this.agentOf(npc.id)!, dt, simTime, steer);
      else npc.drive(this.agentOf(npc.id)!, dt, simTime, steer);
    }
  }

  /**
   * Wake the NPCs within a racer's reach, or one of `movers` would touch within WAKE.ahead s (wake.ts); put those
   * out of every racer's reach (and SLEEP_MARGIN past it), not needed for WAKE.keep s (`time`: the race's), to sleep
   * (call before stepAI). Never called (training, unless asked): all stay awake.
   */
  rouse(racers: readonly Rouser[], movers: readonly Mover[], time: number): void {
    for (const npc of this.npcs.values()) {
      if (npc.wrecked) continue;
      const side = this.side.get(npc.id);
      const agent = this.agentOf(npc.id);
      // (the oncoming, beyond the median's rails - nothing of ours reaches it: asleep, put where its planner has it)
      if (side?.name === 'oncoming') {
        if (!npc.asleep && agent) npc.sleep(agent);
        continue;
      }
      const s = npc.s;
      // How far inside the nearest reach it is (negative: out of every one).
      let inside = -Infinity;
      for (const r of racers) inside = Math.max(inside, r.reach - Math.abs(r.s - s));
      // (a car about to touch it: awake for it - wake.ts)
      const course = !!agent && this.onAnyCourse(agent, s, movers);
      if (inside > 0 || course) this.needed.set(npc.id, time);
      if (npc.asleep && (inside > 0 || course)) npc.wake(agent);
      else if (!npc.asleep && agent && inside < -SLEEP_MARGIN && time - (this.needed.get(npc.id) ?? -Infinity) >= WAKE.keep) npc.sleep(agent);
    }
  }

  /** Any of `movers` about to touch the vehicle of `agent` (on our carriageway; `s` its cab's). */
  private onAnyCourse(agent: Agent, s: number, movers: readonly Mover[]): boolean {
    let b: Wakeable | null = null;
    for (const m of movers) {
      if (Math.abs(m.s - s) > COURSE_NEAR) continue;
      b ??= { s: agent.s, d: agent.d, vS: agent.v, halfLength: agent.length / 2, halfWidth: agent.width / 2 };
      if (onCourse(m, b)) return true;
    }
    return false;
  }

  /** Call after the physics step. */
  afterPhysics(): void {
    for (const npc of this.npcs.values()) npc.capture();
  }

  /** Remove traffic that fell out of range and periodically add more. */
  maintain(dt: number, focus: TrafficFocus, occupants: (frame: RoadFrame) => Occupant[]): void {
    this.cull(focus);
    this.spawnTimer -= dt;
    if (this.spawnTimer <= 0) {
      this.spawnTimer = SPAWN_INTERVAL;
      this.spawn(focus, occupants, false);
    }
  }

  /**
   * Contact callback for the physics step. Two NPCs touching both become wrecks
   * (returns null); an NPC hitting anything else returns its id for the caller
   * to handle (the game wrecks it and shakes the camera).
   */
  onNpcContact(a: EntityRef, b: EntityRef): number | null {
    if (a.type === 'static' || b.type === 'static') return null;
    if (a.type === 'npc' && b.type === 'npc') {
      this.wreck(a.id);
      this.wreck(b.id);
      return null;
    }
    return a.type === 'npc' ? a.id : b.type === 'npc' ? b.id : null;
  }

  wreck(id: number): void {
    const npc = this.npcs.get(id);
    if (!npc || npc.wrecked) return;
    npc.wake(this.agentOf(id)); // (asleep: on at its speed, a body again)
    npc.wreck();
    this.side.get(id)?.sim.removeAgent(id);
  }

  /**
   * Every vehicle and wreck on our carriageway as boxes in our road coordinates
   * (a car changing lanes also blocks its target lane).
   */
  ourBoxes(out: TrafficBox[] = []): TrafficBox[] {
    out.length = 0;
    const ours = this.sides[0];
    for (const a of ours.sim.agents.values()) {
      // (across, as far as its bodies reach: a trailer swung out, a body at an angle - Agent.span)
      out.push({ id: a.id, s: a.s, dMin: a.span?.[0] ?? a.d - a.width / 2, dMax: a.span?.[1] ?? a.d + a.width / 2, v: a.v, length: a.length });
      // The lane it is moving into counts as taken. Only signalling, it still waits until the change is
      // safe (for the player too, in the game), so that lane is not blocked yet.
      if (a.lcState === 'move' && a.targetLane !== null && a.targetLane !== a.lane) {
        const c = laneCenter(a.targetLane);
        out.push({ id: a.id, s: a.s, dMin: c - a.width / 2, dMax: c + a.width / 2, v: a.v, length: a.length, phantom: true });
      }
    }
    for (const npc of this.npcs.values()) if (npc.wrecked) out.push(...npc.obstacles(OUR_FRAME));
    return out;
  }

  /**
   * Debug (the render bench): a vehicle of `kind` standing at `s` in `lane` on our carriageway, in paint job `paint`
   * (a container: its cab's; its box CONTAINER_COLORS[`color`]).
   */
  place(kind: VehicleKind, s: number, lane: number, paint = 0, color = 0): NpcVehicle {
    const side = this.sides[0];
    const agent = side.sim.addAgent(kind, s, lane, this.rng);
    agent.v = 0;
    // (its paint picked by these, in the order NpcVehicle picks: a container's box colour, then its cab's paint job)
    const paints = kind === 'truck' || kind === 'container' ? TRUCK_COLORS : CAR_COLORS;
    const picks = kind === 'container' ? [(color + 0.5) / CONTAINER_COLORS.length, (paint + 0.5) / paints.length] : [(paint + 0.5) / paints.length];
    const npc = new NpcVehicle(this.physics, side.frame, agent, () => picks.shift() ?? 0);
    this.npcs.set(agent.id, npc);
    this.side.set(agent.id, side);
    return npc;
  }

  /** Remove every NPC (e.g. when a training generation ends). */
  dispose(): void {
    for (const npc of this.npcs.values()) npc.dispose();
    this.npcs.clear();
    this.side.clear();
    // Their planners' agents too: left without bodies, they drove on unseen and unculled (the asleep ones moving
    // themselves) - and went NaN, spreading to the traffic spawned after.
    for (const s of this.sides) s.sim.agents.clear();
  }

  private removeNpc(npc: NpcVehicle): void {
    npc.dispose();
    this.npcs.delete(npc.id);
    this.needed.delete(npc.id);
    this.side.get(npc.id)?.sim.removeAgent(npc.id);
    this.side.delete(npc.id);
  }

  private cull(focus: TrafficFocus): void {
    const wrecks: NpcVehicle[] = [];
    for (const npc of [...this.npcs.values()]) {
      if (npc.wrecked) {
        if (npc.wreckTime > WRECK_LIFETIME || npc.s < focus.sTail - this.behind || npc.s > focus.sLead + this.ahead) this.removeNpc(npc);
        else wrecks.push(npc);
      } else {
        const side = this.side.get(npc.id)!;
        const agent = side.sim.agents.get(npc.id);
        if (!agent || shouldDespawnRange(agent.s, frameS(side.frame, focus.sTail), frameS(side.frame, focus.sLead), side.facing, this.behind, this.ahead)) this.removeNpc(npc);
      }
    }
    if (wrecks.length > MAX_WRECKS) {
      // Oldest first, and only ones nobody still has to drive past.
      const removable = wrecks.filter((w) => w.s < focus.sTail).sort((x, y) => y.wreckTime - x.wreckTime);
      for (let i = 0; i < wrecks.length - MAX_WRECKS && i < removable.length; i++) this.removeNpc(removable[i]);
    }
  }

  private spawn(focus: TrafficFocus, occupants: (frame: RoadFrame) => Occupant[], initial: boolean): void {
    for (const side of this.sides) {
      const occupied: Occupant[] = [];
      for (const a of side.sim.agents.values()) {
        occupied.push({ s: a.s, lane: a.lane, length: a.length, v: a.v });
        if (a.targetLane !== null && a.targetLane !== a.lane) occupied.push({ s: a.s, lane: a.targetLane, length: a.length, v: a.v });
      }
      occupied.push(...occupants(side.frame));
      for (const npc of this.npcs.values()) {
        if (!npc.wrecked) continue;
        // A wreck blocks every lane it touches.
        for (const o of npc.obstacles(side.frame)) for (const lane of lanesOccupied(o.dMin, o.dMax)) occupied.push({ s: o.s, lane, length: o.length, v: 0 });
      }
      const reqs = planSpawns({
        playerS: frameS(side.frame, focus.sLead),
        playerV: focus.vLead,
        raceTime: focus.raceTime,
        occupied,
        rng: this.rng,
        initial,
        spacing: this.spacing,
        facing: side.facing,
        bothWays: this.opts.bothWays,
        edge: this.opts.edge,
        tailS: frameS(side.frame, focus.sTail),
      });
      for (const r of reqs) {
        const agent = side.sim.addAgent(r.kind, r.s, r.lane, this.rng);
        agent.v = Math.min(agent.v, r.vMax);
        this.npcs.set(agent.id, new NpcVehicle(this.physics, side.frame, agent, this.rng));
        this.side.set(agent.id, side);
      }
    }
  }
}
