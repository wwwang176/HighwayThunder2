import type { Keyboard } from './keyboard';
import { store } from '../game/storage';
import {
  loadControls, padDrive, STANDARD_MAP, STICK_DEAD, wheelGain,
  type ControlSettings, type PadAction, type PadDrive, type PadMap, type PadState,
} from './padMap';

/** The key each of the pad's buttons stands for (its press is that key's: the game's keys, game.bindKeys). */
const KEY_OF: Record<PadAction, string> = {
  handbrake: 'Space',
  nitro: 'ShiftLeft',
  pause: 'Escape',
  reset: 'KeyR',
  view: 'KeyV',
  lookBack: 'KeyC',
};
/** An axis this far from its first reading has moved (padMap.PadRead.moved). */
const MOVED = 0.02;

/** The pad found: its name, whether the browser knows its layout ('standard'), its reading now. */
export interface PadNow {
  id: string;
  standard: boolean;
  state: PadState;
}

/**
 * The wheel or pad (the browser's Gamepad API), read every frame (poll): its pedals and steering (drive), its
 * buttons pressed as the keys they stand for (KEY_OF, onto the keyboard). A browser shows a pad only once one of its
 * buttons is pressed. The controls (the settings' controls page) say whether it drives at all, and a wheel drives
 * only once calibrated (its map); a standard pad from the start.
 */
export class GamepadInput {
  controls: ControlSettings = loadControls(store);
  /** The pad now (none: null). */
  now: PadNow | null = null;
  /** Its buttons not pressed as keys (calibrating: they are being given their jobs). */
  quiet = false;
  /** Called after each reading (the settings' live meters, their calibration). */
  onPoll: (() => void) | null = null;
  private first: readonly number[] = [];
  private movedAxes = new Set<number>();

  constructor(
    private readonly keys: Keyboard,
    private readonly read: () => ArrayLike<Gamepad | null> = () => (typeof navigator !== 'undefined' && navigator.getGamepads ? navigator.getGamepads() : []),
  ) {}

  /** The map a pad drives by: its calibration, else a standard pad's own; none (a wheel not calibrated yet): null. */
  mapOf(now: PadNow | null, c: ControlSettings = this.controls): PadMap | null {
    if (!now) return null;
    return c.maps[now.id] ?? (now.standard ? STANDARD_MAP : null);
  }

  /** Has this axis moved since the pad was found? */
  moved = (axis: number): boolean => this.movedAxes.has(axis);

  /** Read the pad (every frame, paused or not: its pause button must work paused); its buttons onto the keys. */
  poll(): void {
    let pad: Gamepad | null = null;
    try {
      const all = this.read();
      for (let i = 0; i < all.length && !pad; i++) if (all[i]?.connected) pad = all[i];
    } catch {
      // (the page not allowed pads: none)
    }
    if (!pad) {
      if (this.now) this.release();
      this.now = null;
    } else {
      const state = { axes: [...pad.axes], buttons: pad.buttons.map((b) => b.value || (b.pressed ? 1 : 0)) };
      if (this.now?.id !== pad.id) {
        this.release();
        this.first = state.axes;
        this.movedAxes.clear();
      }
      state.axes.forEach((v, i) => Math.abs(v - (this.first[i] ?? v)) > MOVED && this.movedAxes.add(i));
      this.now = { id: pad.id, standard: pad.mapping === 'standard', state };
      this.pressKeys();
    }
    this.onPoll?.();
  }

  /** The pad's pedals and steering, if it drives (the controls on it, and it has a map). */
  drive(): PadDrive | null {
    const map = this.controls.device === 'pad' ? this.mapOf(this.now) : null;
    if (!map || !this.now) return null;
    const d: PadDrive = padDrive(this.now.state, map, this.readOf(this.now, this.controls));
    if (this.isWheel(this.now, this.controls) && this.controls.steerMode === 'direct') d.direct = true;
    return d;
  }

  /** Is this pad read as a wheel under the controls `c` (calibrated, or not a standard pad) - else as a stick? */
  isWheel(now: PadNow, c: ControlSettings): boolean {
    return !now.standard || !!c.maps[now.id];
  }

  /** How a pad's steering is read under the controls `c` (a wheel's gain and no dead zone; a stick's dead zone). */
  readOf(now: PadNow, c: ControlSettings) {
    return this.isWheel(now, c)
      ? { gain: wheelGain(c.rotation, c.lock), dead: 0, moved: this.moved }
      : { gain: 1, dead: STICK_DEAD, moved: this.moved };
  }

  private pressKeys(): void {
    const buttons = this.now!.state.buttons;
    // (a button down while quiet is no key till let go: the last one pressed calibrating not taken as its new job)
    buttons.forEach((v, i) => (v <= 0.5 ? this.hush.delete(i) : this.quiet && this.hush.add(i)));
    const map = this.controls.device === 'pad' ? this.mapOf(this.now) : null;
    for (const [action, key] of Object.entries(KEY_OF) as [PadAction, string][]) {
      const b = map?.buttons[action];
      this.keys.setVirtual(key, b !== undefined && !this.hush.has(b) && (buttons[b] ?? 0) > 0.5);
    }
  }
  private hush = new Set<number>();

  /** Every key the pad held, let go. */
  private release(): void {
    for (const key of Object.values(KEY_OF)) this.keys.setVirtual(key, false);
  }
}
