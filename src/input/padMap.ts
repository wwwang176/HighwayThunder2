import type { DriveInput } from '../vehicles/handling';
import type { Store } from '../game/storage';

/**
 * A wheel or a pad (the browser's Gamepad API) read into the driver's inputs: its axes and buttons through a map -
 * a standard pad's own (STANDARD_MAP), a wheel's found by calibrating it (Calibrator: wheels' axes differ make to
 * make, so none is guessed) - and the player's choices for it (ControlSettings: kept between visits).
 */

/** One reading of the pad: its axes (-1..1) and its buttons' values (0..1; a trigger in between). */
export interface PadState {
  axes: readonly number[];
  buttons: readonly number[];
}

/** An axis between two readings: `rest` (let go, or centred) and `full` (pressed fully, or turned fully right). */
export interface AxisMap {
  axis: number;
  rest: number;
  full: number;
}

/** A pedal: an axis, or a button with a value (a pad's trigger). */
export type PedalSource = AxisMap | { button: number };

/** What the pad's buttons do (each the key it stands for: gamepad.ts). */
export type PadAction = 'handbrake' | 'nitro' | 'pause' | 'reset' | 'view' | 'lookBack';

export interface PadMap {
  steer: AxisMap;
  throttle: PedalSource;
  brake: PedalSource;
  buttons: Partial<Record<PadAction, number>>;
}

/** A standard pad (the browser's 'standard' mapping): the left stick, the right trigger the throttle, the left the brake. */
export const STANDARD_MAP: PadMap = {
  steer: { axis: 0, rest: 0, full: 1 },
  throttle: { button: 7 },
  brake: { button: 6 },
  buttons: { handbrake: 0, nitro: 2, view: 3, lookBack: 4, reset: 8, pause: 9 },
};

/** A pedal this far in (of its travel) is let go: its noise, never a touch of throttle (on the grid that is a burnout). */
export const PEDAL_DEAD = 0.05;
/** A stick's dead zone round its centre (a wheel's: none). */
export const STICK_DEAD = 0.12;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** A pedal's travel 0..1: nothing in its first PEDAL_DEAD, then rising to 1 pressed fully. */
export function pedal(s: PadState, src: PedalSource): number {
  let v: number;
  if ('button' in src) v = s.buttons[src.button] ?? 0;
  else {
    const span = src.full - src.rest;
    v = span === 0 ? 0 : ((s.axes[src.axis] ?? src.rest) - src.rest) / span;
  }
  v = clamp(v, 0, 1);
  return v < PEDAL_DEAD ? 0 : (v - PEDAL_DEAD) / (1 - PEDAL_DEAD);
}

/** The steering -1 (full left) .. 1 (full right): about its centre, nothing inside `dead`, times `gain`. */
export function steerOf(s: PadState, m: AxisMap, gain: number, dead: number): number {
  const span = m.full - m.rest;
  const v = span === 0 ? 0 : clamp(((s.axes[m.axis] ?? m.rest) - m.rest) / span, -1, 1);
  const a = Math.abs(v);
  if (a <= dead) return 0;
  return clamp(((Math.sign(v) * (a - dead)) / (1 - dead)) * gain, -1, 1);
}

/** A wheel turning `rotation`° stop to stop, full lock at `lock`° each way: the gain on its reading (never below 1). */
export function wheelGain(rotation: number, lock: number): number {
  return Math.max(1, rotation / 2 / lock);
}

export interface PadRead {
  /** Times the steering (a wheel's: wheelGain; a stick's 1). */
  gain: number;
  /** The steering's dead zone (STICK_DEAD, a wheel's 0). */
  dead: number;
  /** Has this axis moved since the pad was found? (An axis reads 0 till then: a pedal resting at -1 would look half down.) */
  moved: (axis: number) => boolean;
}

/** The pad's pedals and steering. */
export function padDrive(s: PadState, map: PadMap, o: PadRead): { throttle: number; brake: number; steer: number } {
  const ped = (src: PedalSource) => ('axis' in src && !o.moved(src.axis) ? 0 : pedal(s, src));
  return { throttle: ped(map.throttle), brake: ped(map.brake), steer: steerOf(s, map.steer, o.gain, o.dead) };
}

/**
 * The keys and the pad together: the more of each pedal; the steering a key's while one is held (smoothed as
 * before), else the pad's - analog, not smoothed again (`analogSteer`). No pad: the keys as they are.
 */
export function mergeDrive(kb: DriveInput, pad: PadDrive | null): DriveInput {
  if (!pad) return kb;
  const out: DriveInput = { ...kb, throttle: Math.max(kb.throttle, pad.throttle), brake: Math.max(kb.brake, pad.brake) };
  if (kb.steer === 0) {
    out.steer = pad.steer;
    out.analogSteer = true;
    if (pad.direct) out.directSteer = true;
  }
  return out;
}

/** The pad's driving: its pedals, its steering, and whether that steering is a wheel's in direct mode. */
export interface PadDrive {
  throttle: number;
  brake: number;
  steer: number;
  direct?: boolean;
}

// --- calibrating ---------------------------------------------------------------

export type CalStep = 'center' | 'steer' | 'throttle' | 'brake' | 'handbrake' | 'nitro' | 'pause' | 'reset' | 'done';
export const CAL_STEPS: CalStep[] = ['center', 'steer', 'throttle', 'brake', 'handbrake', 'nitro', 'pause', 'reset', 'done'];
const BUTTON_STEPS: CalStep[] = ['handbrake', 'nitro', 'pause', 'reset'];
/** An axis (or a trigger) must swing this much in a step to be the one moved. */
const CAL_SWING = 0.4;
const PRESSED = 0.5;

/**
 * Calibrating a wheel, a step at a time: everything let go and centred; the wheel turned fully right and back; each
 * pedal pressed fully and let go; then a button for each of the handbrake, the nitro, the pause, the reset.
 * A wheel or pedal step is taken (next: Enter, or any button on the wheel) by what swung most in it - its rest
 * where it was let go (an axis reads 0 till first moved), its other end the farthest from that; a button step by
 * the first button pressed in it (Enter skips it).
 */
export class Calibrator {
  step: CalStep = 'center';
  private last: PadState = { axes: [], buttons: [] };
  private center: readonly number[] = [];
  private lo: number[] = [];
  private hi: number[] = [];
  private blo: number[] = [];
  private bhi: number[] = [];
  /** Buttons seen in between (a trigger's value): pedals, never a press that takes a step. */
  private analog = new Set<number>();
  private held = new Set<number>();
  private out: Partial<PadMap> & { buttons: PadMap['buttons'] } = { buttons: {} };

  /** The map found (whole once `step` is 'done'). */
  get map(): PadMap {
    return this.out as PadMap;
  }

  /** The step's index (0 the centring) of how many. */
  get index(): number {
    return CAL_STEPS.indexOf(this.step);
  }

  /** A reading of the pad (every frame the step is open). */
  feed(s: PadState): void {
    this.last = s;
    s.axes.forEach((v, i) => {
      this.lo[i] = Math.min(this.lo[i] ?? v, v);
      this.hi[i] = Math.max(this.hi[i] ?? v, v);
    });
    s.buttons.forEach((v, i) => {
      this.blo[i] = Math.min(this.blo[i] ?? v, v);
      this.bhi[i] = Math.max(this.bhi[i] ?? v, v);
      if (v > 0.05 && v < 0.95) this.analog.add(i);
    });
    // A button newly down (not a trigger, not a pedal's; not one down as calibrating began): a button step's
    // answer, or another step taken.
    const used = new Set([this.out.throttle, this.out.brake].flatMap((p) => (p && 'button' in p ? [p.button] : [])));
    let press = -1;
    s.buttons.forEach((v, i) => {
      if (v <= PRESSED) this.held.delete(i);
      else if (!this.held.has(i)) {
        this.held.add(i);
        if (this.seeded && press < 0 && !this.analog.has(i) && !used.has(i)) press = i;
      }
    });
    this.seeded = true;
    if (press < 0 || this.step === 'done') return;
    if (BUTTON_STEPS.includes(this.step)) {
      if (!Object.values(this.out.buttons).includes(press)) {
        this.out.buttons[this.step as PadAction] = press;
        this.advance();
      }
    } else this.next();
  }
  private seeded = false;

  /** Take the step (Enter): false if nothing swung enough in a wheel or pedal step (it stays); a button step skipped. */
  next(): boolean {
    const s = this.last;
    if (this.step === 'done') return false;
    if (this.step === 'center') this.center = [...s.axes];
    else if (this.step === 'steer') {
      const a = this.swungAxis(-1);
      if (a < 0) return false;
      const rest = this.center[a] ?? 0;
      this.out.steer = { axis: a, rest, full: this.farther(a, rest) };
    } else if (this.step === 'throttle' || this.step === 'brake') {
      const a = this.swungAxis(this.out.steer?.axis ?? -1);
      const b = this.swungButton();
      const axisSwing = a < 0 ? 0 : this.hi[a] - this.lo[a];
      const buttonSwing = b < 0 ? 0 : this.bhi[b] - this.blo[b];
      if (a < 0 && b < 0) return false;
      let src: PedalSource;
      if (buttonSwing > axisSwing / 2) src = { button: b }; // (a trigger's 0..1 against an axis's -1..1)
      else {
        const rest = s.axes[a] ?? 0;
        src = { axis: a, rest, full: this.farther(a, rest) };
      }
      this.out[this.step] = src;
    }
    this.advance();
    return true;
  }

  private advance(): void {
    this.step = CAL_STEPS[Math.min(CAL_STEPS.length - 1, this.index + 1)];
    // (the swings counted afresh from where everything is now; the buttons down now not pressed again till let go)
    this.lo = [...this.last.axes];
    this.hi = [...this.last.axes];
    this.blo = [...this.last.buttons];
    this.bhi = [...this.last.buttons];
  }

  /** The axis that swung most this step (not `skip`), if enough; else -1. */
  private swungAxis(skip: number): number {
    let best = -1;
    let swing = CAL_SWING;
    this.hi.forEach((h, i) => {
      if (i !== skip && h - this.lo[i] >= swing) [best, swing] = [i, h - this.lo[i]];
    });
    return best;
  }

  /** The trigger that swung most this step, if enough; else -1. */
  private swungButton(): number {
    let best = -1;
    let swing = CAL_SWING;
    this.bhi.forEach((h, i) => {
      if (this.analog.has(i) && h - this.blo[i] >= swing) [best, swing] = [i, h - this.blo[i]];
    });
    return best;
  }

  /** The end of the axis's swing this step farther from `rest`. */
  private farther(a: number, rest: number): number {
    return Math.abs(this.hi[a] - rest) >= Math.abs(this.lo[a] - rest) ? this.hi[a] : this.lo[a];
  }
}

// --- the player's choices --------------------------------------------------------

/** A wheel's turn stop to stop (as set in its own driver), and full lock each way: the choices. */
export const ROTATIONS = [270, 540, 900, 1080];
export const LOCKS = [90, 180, 270, 360, 450, 540];

export interface ControlSettings {
  /** What drives: the keyboard alone, or a wheel / pad (the keys still too). */
  device: 'keyboard' | 'pad';
  /** A wheel's turn stop to stop (°) and its full lock each way (°): wheelGain. */
  rotation: number;
  lock: number;
  /**
   * A wheel's steering: assisted (as the keys': its range narrowing with speed, the front wheels trailing a slide) or
   * direct (the front wheels its turn over the lock times the car's full lock, at any speed).
   */
  steerMode: 'assist' | 'direct';
  /** Each wheel's calibration, by its name (Gamepad.id). */
  maps: Record<string, PadMap>;
}

export const CONTROLS_KEY = 'ht2.controls';
export const DEFAULT_CONTROLS: ControlSettings = { device: 'keyboard', rotation: 900, lock: 180, steerMode: 'assist', maps: {} };

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isAxis = (v: unknown): v is AxisMap => !!v && typeof v === 'object' && isNum((v as AxisMap).axis) && isNum((v as AxisMap).rest) && isNum((v as AxisMap).full);
const isPedal = (v: unknown): v is PedalSource => isAxis(v) || (!!v && typeof v === 'object' && isNum((v as { button: number }).button));
const isMap = (v: unknown): v is PadMap => {
  const m = v as PadMap;
  return !!m && typeof m === 'object' && isAxis(m.steer) && isPedal(m.throttle) && isPedal(m.brake) && !!m.buttons && typeof m.buttons === 'object' && Object.values(m.buttons).every(isNum);
};

/** The controls saved (none, or broken: each thing broken its default). */
export function loadControls(storage: Pick<Store, 'getItem'>): ControlSettings {
  const d = { ...DEFAULT_CONTROLS, maps: {} };
  try {
    const o = JSON.parse(storage.getItem(CONTROLS_KEY) ?? 'null') as Partial<Record<keyof ControlSettings, unknown>> | null;
    if (!o || typeof o !== 'object') return d;
    const maps: Record<string, PadMap> = {};
    if (o.maps && typeof o.maps === 'object') for (const [k, m] of Object.entries(o.maps)) if (isMap(m)) maps[k] = m;
    return {
      device: o.device === 'pad' ? 'pad' : 'keyboard',
      rotation: ROTATIONS.includes(o.rotation as number) ? (o.rotation as number) : d.rotation,
      lock: LOCKS.includes(o.lock as number) ? (o.lock as number) : d.lock,
      steerMode: o.steerMode === 'direct' ? 'direct' : 'assist',
      maps,
    };
  } catch {
    return d;
  }
}

/** Remember them (storage full or off: not remembered, the game goes on). */
export function saveControls(storage: Pick<Store, 'setItem'>, c: ControlSettings): void {
  try {
    storage.setItem(CONTROLS_KEY, JSON.stringify(c));
  } catch {
    // (the next visit: the defaults)
  }
}
