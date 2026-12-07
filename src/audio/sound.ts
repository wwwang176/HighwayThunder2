import { ENGINE_BUNDLE_URL, ENGINE_SETS, popId, SKID_CLIP, WIND_COUNT, WIND_LOOP, windId, type EngineKind } from './engineCatalog';
import { EFFECTS_BUNDLE_URL, loadEngineBank, loadSoundBank } from './engineBank';
import { CRASH_BUNDLE_URL, loadCrashBank, type CrashClip } from './crashBank';
import { fetchBundle } from './bundleFetch';
import { EngineVoice } from './engineVoice';
import { OtherEngines, type EngineSource } from './otherEngines';
import { PlacedLoops, type LoopSource } from './placedLoops';
import { ROLLS } from './rolling';
import { windLevel, windRate, WINDS } from './wind';
import { azimuthDeg, equalPowerMono, inverseDistanceGain, type EarPose } from './pan';
import { Siren } from './siren';
import { Rotor, ROTOR_BUNDLE_URL } from './rotor';
import { EarMotion } from './earMotion';
import { dopplerFactor } from './spatial';
// (its own file, never inlined as a data: URL - not every browser loads a worklet from one)
import limiterUrl from './limiter.worklet.js?url&no-inline';

/** A police car's siren heard: its key (the car's), where it is and how it moves (world). */
export interface SirenSource {
  key: number;
  pos: number[];
  vel: number[];
}
/** s (the audio clock's) a siren whose car is no longer heard is kept, fading out, before it is freed. */
const SIREN_GONE = 1;

/**
 * The sound's bundles downloading now, before the first click wakes the sound (a download needs none): on a slow
 * line, begun at that click, the engines' came in 20 s on - a race started straight away silent. Decoded at the wake.
 */
export function prefetchSoundBundles(): void {
  for (const url of [ENGINE_BUNDLE_URL, EFFECTS_BUNDLE_URL, CRASH_BUNDLE_URL, ROTOR_BUNDLE_URL]) void fetchBundle(url);
}

/** The player's engine, this loud (its clips are at -16 LUFS each); the others' (each by its distance on top). */
const ENGINE_VOLUME = 0.8;
const OTHERS_VOLUME = 0.8;
/** The whole mix (everything summed) this loud: -6 dB of headroom, so the limiter steps in only on a pile-up. */
const MASTER = 0.5;
/** Past the finish line (its slow motion): everything faded away over this (s) - slowed down it sounds wrong. */
const FINISH_FADE = 2.5;
/** After a pause (or a tab coming back), everything fades back in over this (s): no pop. */
const RESUME_FADE = 0.8;
/** The start-up this loud (on the engine's own volume); played only if its clips are in within this (s). */
const STARTUP_VOLUME = 1;
const STARTUP_WAIT = 1;
/**
 * After the start-up its engine idles on (its idle clip) and fades away over STARTUP_TAIL s, in under the start-up's
 * last STARTUP_JOIN s: the start-ups hand over to the idle (the muscle car's stops dead at 0.64 s, still loud).
 */
const STARTUP_TAIL = 1.2;
const STARTUP_JOIN = 0.05;
/** A crash recording at full force (k = 1) this loud: -4 dB on its -12 LUFS. */
const CRASH_VOLUME = 10 ** (-4 / 20);
/** A crash's second recording, layered under the first this much quieter (dB). */
const CRASH_LAYER_DB = -6;
/**
 * The tyre squeal at its fullest (as loud as a rival's close by: 0.6 before, the user's call); the nitro's hiss while
 * it burns, its start as it lights (each clip -16 LUFS).
 */
const SKID_VOLUME = 1;
const NITRO_VOLUME = 0.125;
const NITRO_START_VOLUME = 0.1325;
/**
 * A rival's tyre squeal at its fullest within SKID_OTHERS_REF m (fading beyond it, inversely with distance, at
 * SKID_OTHERS_ROLLOFF of the engines' pace), none past SKID_OTHERS_RANGE m. (At the engines' pace at first - half at
 * 20 m: the rivals pulling away from a car left on the line were loud only their first second; the user's call.)
 * As loud as the player's own (the user's call: 0.6 at first, still too quiet).
 */
const SKID_OTHERS_VOLUME = 1;
const SKID_OTHERS_REF = 10;
const SKID_OTHERS_ROLLOFF = 0.5;
const SKID_OTHERS_RANGE = 220;
const SKID_PAN = new Float32Array(2);
/**
 * The traffic's tyres rolling (rolling.ts; the clip at -16 LUFS), full within their reference distance: this loud on
 * top of their distance and speed. (The player's and the rivals' not heard: their engines are.)
 */
const ROLL_OTHERS_VOLUME = 0.6;
/**
 * The countdown's beats (3, 2, 1) and its green, the finish line's impact and the menus' click (effects.bin, each at -16
 * LUFS, its loudest 0.4 s): this loud. Not the race's sound: on the player's volume, but past the finish's fade-away.
 */
const BEAT_VOLUME = 3;
const GO_VOLUME = 4;
/** The countdown's beats (3, 2, 1) faded away over this (s): their tails piled up a beat a second. */
const BEAT_FADE = 1;
/** The green's impact played this slow: deeper (its tail rings on). */
const GO_RATE = 0.7;
const FINISH_IMPACT_VOLUME = 2.5;
/** The jump's show (its slow motion) going on: the finish's impact played this slow - a little deeper (the user's call). */
const JUMP_IMPACT_RATE = 0.85;
const CLICK_VOLUME = 0.25;
/** The impact's loudest this far (s) into it (its hit at once: the 50 ms after). */
export const IMPACT_PEAK = 0.05;
/** The wind past the player's car (wind.ts; the clip at -16 LUFS) at its reference speed: this loud, under the engine. */
const WIND_VOLUME = 0.3;
/** The rivals' wind (wind.ts WINDS), full within its reference distance: this loud on top of its distance and speed. */
const WIND_OTHERS_VOLUME = 0.3;

/** A car whose tyres may squeal: where it is, how loud (0..1 of a full squeal: world/tyreTrace squealOf, absSqueal). */
export interface SkidSource {
  pos: { x: number; y: number; z: number };
  squeal: number;
}

const unit = (x: number): number => (Number.isFinite(x) ? Math.min(1, Math.max(0, x)) : 0);
/**
 * A backfire's pop (cut from crackles brought to -16 LUFS): the player's; another car's within BACKFIRE_REF m
 * (fading beyond it, inversely with distance, as the engines), none past BACKFIRE_RANGE m.
 */
const BACKFIRE_VOLUME = 0.7;
const BACKFIRE_OTHERS_VOLUME = 0.8;
const BACKFIRE_REF = 10;
const BACKFIRE_RANGE = 220;
const BACKFIRE_PAN = new Float32Array(2);
/**
 * A near miss's rush of air (the winds, their clips -16 LUFS): at its loudest this loud, NEAR_MISS_RISE s in,
 * dying away (time constant NEAR_MISS_FALL s); its pitch falling NEAR_MISS_PITCH[0] to [1] over NEAR_MISS_SWEEP s
 * (the car going by).
 */
const NEAR_MISS_VOLUME = 0.9;
const NEAR_MISS_RISE = 0.12;
const NEAR_MISS_FALL = 0.15;
const NEAR_MISS_PITCH = [1.15, 0.85] as const;
const NEAR_MISS_SWEEP = 0.5;
const NEAR_MISS_PAN = new Float32Array(2);

/** One of `size`, at random: not `last` (the same recording twice running is heard as one). */
function pickNoRepeat(size: number, last: number): number {
  if (size <= 1) return 0;
  const k = Math.floor(Math.random() * size);
  return k === last ? (k + 1 + Math.floor(Math.random() * (size - 1))) % size : k;
}

/**
 * Web Audio: the engines (recorded, engineVoice: the player's unplaced - straight into the mix, whichever way the
 * camera looks - the others' each from where it is, otherEngines; silent without the built sound bundle), the crashes
 * (recorded, crashBank; silent without their bundle), the tyre squeal (built with the engines), the nitro
 * (recorded: effects.bin; silent without it), the traffic's tyres rolling (rolling.ts: effects.bin), the wind past the player's car (wind.ts), the backfires' pops and the police helicopter's rotor (rotor.ts: rotor.bin). Nothing synthesised but the sirens. All of it through a lookahead limiter (limiter.worklet.js).
 */
export class Sound {
  private ctx: AudioContext | null = null;
  /**
   * System sounds - the menus' clicks, the start-up - on a context of their own: the race's is stopped while paused
   * (suspend) and the pause menu clicked silently. On the player's volume (uiOut), straight out (no limiter: one at a
   * time, short).
   */
  private uiCtx: AudioContext | null = null;
  private uiOut!: GainNode;
  private master!: GainNode;
  private fade!: GainNode;
  /** The scene's level: 1, faded away past the finish (fadeAway), back for the next race or the garage (bringBack). */
  private scene!: GainNode;
  /** The race's sound turned down for a moment (a bust's slow motion: setDuck), 1 otherwise; not the cues, nor music. */
  private duck!: GainNode;
  private duckLevel = 1;
  private engineLevel = 1;
  private limiter: AudioWorkletNode | null = null;
  private engineBus!: GainNode;
  private skidGain!: GainNode;
  private nitroGain!: GainNode;
  /** The nitro's clips (null: none to be had, or not loaded yet); its loop and the squeal's, once going. */
  private effects: Map<string, AudioBuffer> | null = null;
  private skidLoop: AudioBufferSourceNode | null = null;
  /** The rivals' squeals: a loop each (made as first heard), its left and right gains. */
  private readonly otherSkids: { src: AudioBufferSourceNode; l: GainNode; r: GainNode }[] = [];
  private nitroLoop: AudioBufferSourceNode | null = null;
  /** The wind past the player's car (its loop, once going); the traffic's tyres rolling (once the recording's in). */
  private windGain!: GainNode;
  private windLoop: AudioBufferSourceNode | null = null;
  private rolls: PlacedLoops | null = null;
  private rollsBus!: GainNode;
  /** The rivals' wind (once the clip's in). */
  private winds: PlacedLoops | null = null;
  private windsBus!: GainNode;
  /** The countdown's, the finish's and the menus' cues: on the player's volume (as master), not faded with the race. */
  private cues!: GainNode;
  /** The cues playing (quiet: stopped). */
  private readonly cuesOn = new Set<AudioBufferSourceNode>();
  private nitroOn = false;
  /** How many pops the bank holds; the one last played (not the same one twice running). */
  private popCount = 0;
  private lastPop = -1;
  /** The wind clip a near miss last played (not the same one twice running). */
  private lastWind = -1;
  /** The engine clips (null: none to be had - no bundle - or not loaded yet). */
  private bank: Map<string, AudioBuffer> | null = null;
  /** The clips' loading (resolved once they're in, or known not to be had). */
  private bankLoaded: Promise<void> = Promise.resolve();
  private engine: EngineVoice | null = null;
  private others: OtherEngines | null = null;
  private othersBus!: GainNode;
  /** The crash recordings (null: none to be had, or not loaded yet), and the last one played (not twice running). */
  private crashes: CrashClip[] | null = null;
  private lastCrash = -1;
  /** How fast the race's time runs (the finish's slow motion): every engine's rate by it. */
  private timeScale = 1;
  /** The police cars' sirens (setSirens), their wail's clock, the ear's motion for their Doppler shift. */
  private readonly sirens = new Map<number, { siren: Siren; heard: number }>();
  private sirenTime = 0;
  private readonly sirenEar = new EarMotion();
  private readonly sirenEarPos: [number, number, number] = [0, 0, 0];
  /**
   * The police helicopter's rotor (setRotor; made at its first flight - none without its recording), the recording
   * (null: none to be had, or not loaded yet), the ear's motion for its Doppler shift.
   */
  private rotor: Rotor | null = null;
  private rotorClip: AudioBuffer | null = null;
  private readonly rotorEar = new EarMotion();
  private readonly rotorEarPos: [number, number, number] = [0, 0, 0];
  private readonly rotorPos: [number, number, number] = [0, 0, 0];
  private readonly rotorVel: [number, number, number] = [0, 0, 0];
  muted = false;
  /** The player's volume for it all (settings: 0..1 on top of MASTER). */
  private sfx = 1;

  /**
   * Whether its clock runs. Stopped (paused: suspend), the frame's updates (the engines, the squeals, the nitro) are
   * left out: every change set at the one frozen instant stayed on its parameter, a frame's more each frame, and
   * setting one took the longer the more there were (the others' engines ~12 ms a frame half a minute in).
   */
  private get running(): boolean {
    return this.ctx?.state === 'running';
  }

  /** Must be called from a user gesture. */
  init(): void {
    if (this.ctx) {
      void this.ctx.resume();
      void this.uiCtx?.resume();
      return;
    }
    const ctx = new AudioContext();
    this.uiCtx = new AudioContext();
    this.uiOut = this.uiCtx.createGain();
    this.uiOut.gain.value = this.masterGain;
    this.uiOut.connect(this.uiCtx.destination);
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = this.masterGain;
    this.fade = ctx.createGain();
    this.scene = ctx.createGain();
    this.duck = ctx.createGain();
    this.duck.gain.value = this.duckLevel;
    this.master.connect(this.duck).connect(this.scene).connect(this.fade);
    // Straight out until the limiter's in (its module loads asynchronously, and may fail: then it stays out); out of
    // the way again if it ever fails (a failed worklet outputs silence for good - the whole mix gone).
    this.fade.connect(ctx.destination);
    void ctx.audioWorklet?.addModule(limiterUrl).then(() => {
      // Its input always stereo (a mono mix spread to both sides): with only mono sounds playing - a menu's click, the
      // countdown, the start-up - the mix came in mono and the limiter put it out on the left alone.
      const node = new AudioWorkletNode(ctx, 'ht2-limiter', { outputChannelCount: [2], channelCount: 2, channelCountMode: 'explicit', channelInterpretation: 'speakers' });
      node.onprocessorerror = () => {
        this.limiter = null;
        node.disconnect();
        this.fade.disconnect();
        this.fade.connect(ctx.destination);
      };
      this.fade.disconnect();
      this.fade.connect(node).connect(ctx.destination);
      this.limiter = node;
    }).catch(() => { this.limiter = null; });

    this.engineBus = ctx.createGain();
    this.engineBus.gain.value = ENGINE_VOLUME * this.engineLevel;
    this.engineBus.connect(this.master);
    this.othersBus = ctx.createGain();
    this.othersBus.gain.value = OTHERS_VOLUME * this.engineLevel;
    this.othersBus.connect(this.master);
    // The tyre squeal and the nitro's hiss: their loops running from the start, silent until called for.
    this.skidGain = ctx.createGain();
    this.skidGain.gain.value = 0;
    this.skidGain.connect(this.master);
    this.nitroGain = ctx.createGain();
    this.nitroGain.gain.value = 0;
    this.nitroGain.connect(this.master);
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0;
    this.windGain.connect(this.master);
    this.rollsBus = ctx.createGain();
    this.rollsBus.gain.value = ROLL_OTHERS_VOLUME;
    this.rollsBus.connect(this.master);
    this.windsBus = ctx.createGain();
    this.windsBus.gain.value = WIND_OTHERS_VOLUME;
    this.windsBus.connect(this.master);
    this.cues = ctx.createGain();
    this.cues.gain.value = this.masterGain;
    this.cues.connect(this.fade);
    this.bankLoaded = loadEngineBank(ctx).then((bank) => {
      this.bank = bank;
      if (bank) this.others = new OtherEngines(ctx, bank, this.othersBus);
      this.skidLoop = this.startLoop(bank?.get(SKID_CLIP.id), this.skidGain); // (built with the engines)
      const wind = bank?.get(WIND_LOOP.id);
      this.windLoop = this.startLoop(wind, this.windGain);
      if (wind) this.winds = new PlacedLoops(ctx, wind, this.windsBus, WINDS);
      while (bank?.has(popId(this.popCount + 1))) this.popCount++;
    });
    void loadCrashBank(ctx).then((clips) => { this.crashes = clips; });

    void loadSoundBank(ctx, EFFECTS_BUNDLE_URL).then((effects) => {
      this.effects = effects;
      this.nitroLoop = this.startLoop(effects?.get('nitro'), this.nitroGain);
      const roll = effects?.get('roll');
      if (roll) this.rolls = new PlacedLoops(ctx, roll, this.rollsBus, ROLLS);
    });
    void loadSoundBank(ctx, ROTOR_BUNDLE_URL).then((bank) => { this.rotorClip = bank?.get('rotor') ?? null; });
  }

  /** A loop played on and on into `out` (null: no clip). */
  private startLoop(buffer: AudioBuffer | undefined, out: GainNode): AudioBufferSourceNode | null {
    if (!this.ctx || !buffer) return null;
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    src.connect(out);
    src.start(0, Math.random() * buffer.duration);
    return src;
  }

  /**
   * The player's tyres' squeal (0..1 of a full one: world/tyreTrace squealOf, absSqueal), pitched with the race's
   * time. Silent without its recording.
   */
  setSkid(squeal: number): void {
    if (!this.ctx || !this.running) return;
    this.skidGain.gain.setTargetAtTime(unit(squeal) * SKID_VOLUME, this.ctx.currentTime, 0.04);
    if (this.skidLoop) this.skidLoop.playbackRate.value = this.timeScale;
  }

  /**
   * The other cars' tyres (`sources`, one voice each, kept by its place in the list): each squealing as loud as it
   * says, heard from `ear` as the engines are (panned, full within SKID_OTHERS_REF m, fading with distance;
   * none past SKID_OTHERS_RANGE), pitched with the race's time. Each its own loop of the squeal (from its own random
   * point, so two never sound as one). `active` false: all silent. Silent without the recording.
   */
  setOtherSkids(sources: readonly SkidSource[], ear: EarPose, active: boolean): void {
    const ctx = this.ctx, buffer = this.bank?.get(SKID_CLIP.id);
    if (!ctx || !buffer || !this.running) return;
    const t = ctx.currentTime;
    for (let i = 0; i < Math.max(sources.length, this.otherSkids.length); i++) {
      const s = sources[i];
      let gain = 0;
      if (active && s) {
        const d = Math.hypot(s.pos.x - ear.px, s.pos.y - ear.py, s.pos.z - ear.pz);
        if (d <= SKID_OTHERS_RANGE) gain = unit(s.squeal) * SKID_OTHERS_VOLUME * inverseDistanceGain(d, SKID_OTHERS_REF, SKID_OTHERS_ROLLOFF);
        if (gain > 0) equalPowerMono(azimuthDeg(s.pos.x, s.pos.y, s.pos.z, ear), gain, SKID_PAN);
      }
      // (none, or a NaN from a body the physics blew up on: silent - a NaN set on a gain throws)
      if (!(gain > 0) || !Number.isFinite(SKID_PAN[0]) || !Number.isFinite(SKID_PAN[1])) {
        gain = 0;
        SKID_PAN[0] = SKID_PAN[1] = 0;
      }
      let v = this.otherSkids[i];
      if (!v) {
        if (gain === 0) continue;
        const l = ctx.createGain(), r = ctx.createGain(), merge = ctx.createChannelMerger(2);
        l.gain.value = r.gain.value = 0;
        l.connect(merge, 0, 0);
        r.connect(merge, 0, 1);
        merge.connect(this.master);
        const src = ctx.createBufferSource();
        src.buffer = buffer;
        src.loop = true;
        src.connect(l);
        src.connect(r);
        src.start(t, Math.random() * buffer.duration);
        v = this.otherSkids[i] = { src, l, r };
      }
      v.l.gain.setTargetAtTime(SKID_PAN[0], t, 0.04);
      v.r.gain.setTargetAtTime(SKID_PAN[1], t, 0.04);
      v.src.playbackRate.value = this.timeScale;
    }
  }

  /**
   * The wind past the player's car at `speed` (m/s): louder and a little higher with it (wind.ts), pitched with the
   * race's time, unplaced as its engine. Silent without the clip.
   */
  setWind(speed: number): void {
    if (!this.ctx || !this.running || !this.windLoop) return;
    const g = windLevel(speed) * WIND_VOLUME, t = this.ctx.currentTime;
    this.windGain.gain.setTargetAtTime(Number.isFinite(g) ? g : 0, t, 0.1);
    this.windLoop.playbackRate.setTargetAtTime(windRate(speed) * this.timeScale, t, 0.1);
  }

  /**
   * The others' tyres rolling (the first `count` of `sources`), heard from `ear` as their engines are (rolling.ts:
   * the nearest, panned, fading with distance, Doppler-shifted). `active` false: all let go.
   */
  setOtherRolls(sources: readonly LoopSource[], count: number, ear: EarPose, dt: number, active: boolean): void {
    if (this.running) this.rolls?.update(sources, count, ear, dt, this.timeScale, active);
  }

  /**
   * The wind past the rivals (the first `count` of `sources`), heard from `ear` close by (wind.ts WINDS: panned,
   * fading with distance, Doppler-shifted). `active` false: all let go.
   */
  setOtherWinds(sources: readonly LoopSource[], count: number, ear: EarPose, dt: number, active: boolean): void {
    if (this.running) this.winds?.update(sources, count, ear, dt, this.timeScale, active);
  }

  /**
   * The police cars' sirens (made here: audio/siren.ts): one voice for each of the first `count` `sources`, kept by its
   * key (its car: never handed to another), its wail a little apart from the others'; `dt` s of the race's time on (the
   * wail and the ear's motion), `active` false: all silent. A voice whose car is no longer heard fades out and is
   * freed SIREN_GONE s later.
   */
  setSirens(sources: readonly SirenSource[], count: number, ear: EarPose, dt: number, active: boolean): void {
    const ctx = this.ctx;
    if (!ctx || !this.running) return;
    this.sirenEarPos[0] = ear.px; this.sirenEarPos[1] = ear.py; this.sirenEarPos[2] = ear.pz;
    this.sirenEar.update(this.sirenEarPos, dt);
    this.sirenTime += dt;
    const now = ctx.currentTime;
    for (let i = 0; i < count; i++) {
      const src = sources[i];
      let voice = this.sirens.get(src.key);
      if (!voice) this.sirens.set(src.key, (voice = { siren: new Siren(ctx, this.master), heard: now }));
      voice.heard = now;
      const doppler = dopplerFactor(src.pos, src.vel, this.sirenEarPos, this.sirenEar.velocity);
      voice.siren.update(this.sirenTime + src.key * 1.1, src.pos, ear, doppler, this.timeScale, active);
    }
    for (const [key, voice] of this.sirens) {
      if (voice.heard === now) continue;
      voice.siren.update(this.sirenTime, this.sirenEarPos, ear, 1, this.timeScale, false); // (fading out)
      if (now - voice.heard > SIREN_GONE) {
        voice.siren.dispose();
        this.sirens.delete(key);
      }
    }
  }

  /**
   * The police helicopter's rotor (its recording: audio/rotor.ts; silent without it), at `pos` going `vel` (world;
   * null: not flying - silent), heard from `ear`; `dt` s of the race's time on (the ear's motion), `active` false:
   * silent; `loud` times as loud.
   */
  setRotor(pos: { x: number; y: number; z: number } | null, vel: { x: number; y: number; z: number }, ear: EarPose, dt: number, active: boolean, loud = 1): void {
    const ctx = this.ctx;
    if (!ctx || !this.running || !this.rotorClip) return;
    if (!pos && !this.rotor) return;
    this.rotorEarPos[0] = ear.px; this.rotorEarPos[1] = ear.py; this.rotorEarPos[2] = ear.pz;
    this.rotorEar.update(this.rotorEarPos, dt);
    this.rotor ??= new Rotor(ctx, this.rotorClip, this.master);
    if (pos) {
      this.rotorPos[0] = pos.x; this.rotorPos[1] = pos.y; this.rotorPos[2] = pos.z;
      this.rotorVel[0] = vel.x; this.rotorVel[1] = vel.y; this.rotorVel[2] = vel.z;
    }
    const doppler = pos ? dopplerFactor(this.rotorPos, this.rotorVel, this.rotorEarPos, this.rotorEar.velocity) : 1;
    this.rotor.update(this.rotorPos, ear, doppler, this.timeScale, active && !!pos, loud);
  }

  /**
   * Whether the player's nitro burns: as it lights, its start (once); while it burns, its hiss (in over ~0.3 s, out
   * over ~0.6 s). Silent without their recordings.
   */
  setNitro(on: boolean): void {
    const ctx = this.ctx;
    if (!ctx || !this.running) return;
    if (this.nitroLoop) this.nitroLoop.playbackRate.value = this.timeScale;
    if (on === this.nitroOn) return;
    this.nitroOn = on;
    this.nitroGain.gain.setTargetAtTime(on ? NITRO_VOLUME : 0, ctx.currentTime, on ? 0.1 : 0.2);
    const start = this.effects?.get('nitro-start');
    if (!on || !start) return;
    const src = ctx.createBufferSource(), g = ctx.createGain();
    src.buffer = start;
    src.playbackRate.value = this.timeScale;
    g.gain.value = NITRO_START_VOLUME;
    src.connect(g).connect(this.master);
    src.onended = () => g.disconnect();
    src.start();
  }

  /**
   * A countdown's beat (3, 2, 1), or (`go`) its green - played IMPACT_PEAK s ahead of it (its loudest on the number);
   * `from` s into the clip (the 3, with no time ahead: from its loudest). Silent without its clip.
   */
  countdownBeat(go: boolean, from = 0): void {
    if (go) this.cue('impact', GO_VOLUME, GO_RATE, from);
    else this.cue('impact', BEAT_VOLUME, 1, from, BEAT_FADE);
  }

  /** Over the finish line: from the impact's loudest (no time ahead of it). */
  finishImpact(): void {
    this.cue('impact', FINISH_IMPACT_VOLUME, 1, IMPACT_PEAK);
  }

  /** The jump's show on (the race slowing down): the finish's impact, a little slower and deeper, from its loudest. */
  jumpImpact(): void {
    this.cue('impact', FINISH_IMPACT_VOLUME, JUMP_IMPACT_RATE, IMPACT_PEAK);
  }

  /**
   * A menu's button or key (the garage, its tuning and race setup, the settings, the pause and finish menus): on the
   * menus' own context, heard with the race's stopped (paused). Silent without its clip.
   */
  uiClick(): void {
    const ctx = this.uiCtx, clip = this.effects?.get('click');
    if (!ctx || !clip) return;
    const src = ctx.createBufferSource(), g = ctx.createGain();
    src.buffer = clip; // (a buffer plays on any context)
    g.gain.value = CLICK_VOLUME;
    src.connect(g).connect(this.uiOut);
    src.onended = () => g.disconnect();
    src.start();
  }

  /**
   * One of effects.bin's one-shots, this loud, at this rate (slower: deeper, longer), from `from` s into it, faded away
   * over `fade` s (0: played out), on the cues' bus (not the race's: the finish's fade-away leaves it).
   */
  private cue(id: string, volume: number, rate = 1, from = 0, fade = 0): void {
    const ctx = this.ctx, clip = this.effects?.get(id);
    if (!ctx || !clip || !this.running) return;
    const src = ctx.createBufferSource(), g = ctx.createGain();
    src.buffer = clip;
    src.playbackRate.value = rate;
    g.gain.value = volume;
    src.connect(g).connect(this.cues);
    this.cuesOn.add(src);
    src.onended = () => {
      g.disconnect();
      this.cuesOn.delete(src);
    };
    src.start(0, from);
    if (fade > 0) {
      // (`fade` s: evenly down to nothing, then stopped)
      const now = ctx.currentTime;
      g.gain.setValueAtTime(volume, now);
      g.gain.linearRampToValueAtTime(0, now + fade);
      src.stop(now + fade);
    }
  }

  toggleMute(): void {
    this.setMuted(!this.muted);
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    this.applyMaster();
  }

  /** The player's volume (0..1, settings) for everything but the music. */
  setVolume(v: number): void {
    this.sfx = Math.min(1, Math.max(0, v));
    this.applyMaster();
  }

  private get masterGain(): number {
    return this.muted ? 0 : MASTER * this.sfx;
  }

  private applyMaster(): void {
    if (!this.ctx) return;
    this.master.gain.setTargetAtTime(this.masterGain, this.ctx.currentTime, 0.05);
    this.cues.gain.setTargetAtTime(this.masterGain, this.ctx.currentTime, 0.05);
    if (this.uiCtx) this.uiOut.gain.setTargetAtTime(this.masterGain, this.uiCtx.currentTime, 0.05);
  }

  /**
   * The race left (the garage): the squeals, the nitro's hiss and the wind silenced at once - even with the clock
   * stopped (paused, then the garage): the frame's setters wait for it to run (`running`), so what the pause froze
   * sounded on in the garage once it ran again.
   */
  hush(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const now = ctx.currentTime;
    const zero = (p: AudioParam) => {
      p.cancelScheduledValues(now);
      p.setValueAtTime(0, now);
    };
    zero(this.skidGain.gain);
    zero(this.nitroGain.gain);
    zero(this.windGain.gain);
    this.nitroOn = false;
    for (const v of this.otherSkids) {
      zero(v.l.gain);
      zero(v.r.gain);
    }
  }

  /** Past the finish: everything (not the music: its own) faded away over FINISH_FADE s. */
  fadeAway(): void {
    if (!this.ctx) return;
    const g = this.scene.gain, now = this.ctx.currentTime;
    g.cancelScheduledValues(now);
    g.setValueAtTime(g.value, now);
    g.linearRampToValueAtTime(0, now + FINISH_FADE);
  }

  /**
   * Back to the garage: the race's sound off at once, till bringBack with the next race - turned back up there, what
   * the old race left sounding (its engine still dying away) would be heard; a cue still playing (a countdown's
   * impact, paused mid-way) stopped. Not the menus' (their own context).
   */
  quiet(): void {
    if (!this.ctx) return;
    const g = this.scene.gain, now = this.ctx.currentTime;
    g.cancelScheduledValues(now);
    g.setValueAtTime(0, now);
    for (const src of this.cuesOn) {
      try {
        src.stop();
      } catch {
        // (stopped already)
      }
    }
    this.cuesOn.clear();
  }

  /** The next race: heard again (at once - behind the black, as its intro comes in). */
  bringBack(): void {
    if (!this.ctx) return;
    const g = this.scene.gain, now = this.ctx.currentTime;
    g.cancelScheduledValues(now);
    g.setValueAtTime(1, now);
  }

  /** Paused (the whole context stopped) or going again: faded back in, the limiter's buffer cleared first. */
  suspend(on: boolean): void {
    if (!this.ctx) return;
    if (on) {
      void this.ctx.suspend();
      return;
    }
    if (this.ctx.state === 'running') return;
    // (its few ms of lookahead were scaled by the mix as it stopped: let out, they'd pop)
    this.limiter?.port.postMessage('reset');
    const g = this.fade.gain, now = this.ctx.currentTime;
    g.cancelScheduledValues(now);
    g.setValueAtTime(0, now);
    g.setTargetAtTime(1, now, RESUME_FADE / 4);
    void this.ctx.resume();
  }

  /** The race's sound (not the cues, not the music) at `level` of its loudness: a bust's slow motion turned down. */
  setDuck(level: number): void {
    const v = Number.isFinite(level) ? Math.min(1, Math.max(0, level)) : 1;
    if (v === this.duckLevel) return; // (set only on a change: each frame's, paused, piled up on the param)
    this.duckLevel = v;
    if (this.ctx) this.duck.gain.setTargetAtTime(v, this.ctx.currentTime, 0.03);
  }

  /** Every engine (the player's, the others') at `level` of its loudness (a jump's slow motion: quieter still), 1 otherwise. */
  setEngineLevel(level: number): void {
    const v = Number.isFinite(level) ? Math.min(1, Math.max(0, level)) : 1;
    if (v === this.engineLevel) return; // (set only on a change, as setDuck)
    this.engineLevel = v;
    if (!this.ctx) return;
    this.engineBus.gain.setTargetAtTime(v * ENGINE_VOLUME, this.ctx.currentTime, 0.03);
    this.othersBus.gain.setTargetAtTime(v * OTHERS_VOLUME, this.ctx.currentTime, 0.03);
  }

  /** How fast the race's time runs (1: as it is; the finish's slow motion below): every engine pitched by it. */
  setTimeScale(scale: number): void {
    if (scale > 0) this.timeScale = scale;
  }

  /**
   * A backfire flame's pop (one for each flame), one of the pops at random (not the last one again), its pitch
   * ±3 % and with the race's time: the player's (`at` null) unplaced, as its engine; another car's (`at` its place)
   * placed from `ear` as the engines are (panned, fading with distance; none past
   * BACKFIRE_RANGE). Silent without the clips.
   */
  backfire(at: { x: number; y: number; z: number } | null, ear?: EarPose): void {
    const ctx = this.ctx, bank = this.bank;
    if (!ctx || !bank || this.popCount === 0) return;
    const own = at === null;
    let gain = BACKFIRE_VOLUME;
    if (at) {
      if (!ear) return;
      const d = Math.hypot(at.x - ear.px, at.y - ear.py, at.z - ear.pz);
      if (d > BACKFIRE_RANGE) return;
      equalPowerMono(azimuthDeg(at.x, at.y, at.z, ear), inverseDistanceGain(d, BACKFIRE_REF, 1) * BACKFIRE_OTHERS_VOLUME, BACKFIRE_PAN);
      gain = 1;
    }
    const k = pickNoRepeat(this.popCount, this.lastPop);
    this.lastPop = k;
    const buffer = bank.get(popId(k + 1));
    if (!buffer) return;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = (0.97 + Math.random() * 0.06) * this.timeScale;
    const g = ctx.createGain();
    g.gain.value = gain;
    src.connect(g);
    const nodes: AudioNode[] = [g];
    if (own) g.connect(this.master);
    else {
      const l = ctx.createGain(), r = ctx.createGain(), merge = ctx.createChannelMerger(2);
      l.gain.value = BACKFIRE_PAN[0];
      r.gain.value = BACKFIRE_PAN[1];
      g.connect(l).connect(merge, 0, 0);
      g.connect(r).connect(merge, 0, 1);
      merge.connect(this.master);
      nodes.push(l, r, merge);
    }
    src.onended = () => { for (const n of nodes) n.disconnect(); };
    src.start();
  }

  /**
   * The player's engine follows its real rpm (gears, wheelspin, rev limiter): `kind` the car's engine, `idle` and
   * `redline` its range. Silent until the clips are in (and for good without them).
   */
  setEngine(kind: EngineKind, rpm: number, idle: number, redline: number, throttle: number, active: boolean): void {
    if (!this.ctx || !this.bank || !this.running) return;
    if (this.engine?.kind !== kind) {
      this.engine?.dispose();
      this.engine = new EngineVoice(this.ctx, this.bank, kind, this.engineBus);
    }
    this.engine.update(rpm, idle, redline, throttle, active ? 1 : 0, this.timeScale);
  }

  /**
   * The player's car starting up (its engine's start-up, once, unplaced): as the menus' clicks, on their own context
   * (a system sound: nothing of the race's - its scene, a pause - touches it), as loud as on the engine's bus. On the
   * race's first start the clips may still be loading: then it waits for them, if not for long (STARTUP_WAIT).
   */
  startup(kind: EngineKind): void {
    const asked = performance.now();
    void this.bankLoaded.then(() => {
      const ctx = this.uiCtx, buffer = this.bank?.get(ENGINE_SETS[kind].startup);
      if (!ctx || !buffer || performance.now() - asked > STARTUP_WAIT * 1000) return;
      const src = ctx.createBufferSource(), g = ctx.createGain();
      src.buffer = buffer; // (a buffer plays on any context)
      src.playbackRate.value = ENGINE_SETS[kind].pitch;
      g.gain.value = STARTUP_VOLUME * ENGINE_VOLUME;
      src.connect(g).connect(this.uiOut);
      src.onended = () => g.disconnect();
      const now = ctx.currentTime;
      src.start(now);
      const idle = this.bank?.get(ENGINE_SETS[kind].clips[0]);
      if (!idle) return;
      const tail = ctx.createBufferSource(), tg = ctx.createGain();
      const at = now + buffer.duration / ENGINE_SETS[kind].pitch - STARTUP_JOIN;
      const level = STARTUP_VOLUME * ENGINE_VOLUME;
      tail.buffer = idle;
      tail.loop = true;
      tail.playbackRate.value = ENGINE_SETS[kind].pitch;
      tg.gain.setValueAtTime(0, at);
      tg.gain.linearRampToValueAtTime(level, at + STARTUP_JOIN);
      tg.gain.linearRampToValueAtTime(0, at + STARTUP_TAIL);
      tail.connect(tg).connect(this.uiOut);
      tail.onended = () => tg.disconnect();
      tail.start(at);
      tail.stop(at + STARTUP_TAIL);
    });
  }

  /** The player's engine silenced (until setEngine sounds it again), and the others'. */
  silenceEngine(): void {
    this.engine?.update(0, 0, 1, 0, 0);
    this.others?.clear();
    this.rolls?.clear();
    this.winds?.clear();
    if (this.ctx) this.windGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.05);
  }

  /**
   * The engines around the player (the rivals', the traffic's: the first `count` of `sources`), each heard from
   * where it is from `ear` (the camera; `dt` the race's time since the last frame): the nearest, panned, fading with
   * distance, Doppler-shifted. The player's own isn't among them: straight into the mix, never panned.
   */
  setOtherEngines(sources: readonly EngineSource[], count: number, ear: EarPose, dt: number, active: boolean): void {
    if (this.running) this.others?.update(sources, count, ear, dt, this.timeScale, active);
  }

  /**
   * A hit, `intensity` its closing speed (m/s): as loud as it was hard (full at 30 m/s, never under 0.15). Two of
   * the recordings at random, layered: the first (not the last hit's again), and another under it - CRASH_LAYER_DB
   * down, 0-30 ms later (in step it's one hit, fuller; as loud, or further apart, it'd be two). Their pitch a little
   * off each time (±4 %) and with the race's time (the finish's slow motion). Silent without them.
   */
  crash(intensity: number): void {
    const ctx = this.ctx, clips = this.crashes;
    if (!ctx || !clips) return;
    const k = Math.min(1, Math.max(0.15, intensity / 30));
    const first = pickNoRepeat(clips.length, this.lastCrash);
    this.lastCrash = first;
    const rate = (0.96 + Math.random() * 0.08) * this.timeScale;
    this.playCrash(clips[first], k, rate, 0);
    if (clips.length > 1) {
      this.playCrash(clips[pickNoRepeat(clips.length, first)], k * 10 ** (CRASH_LAYER_DB / 20), rate, Math.random() * 0.03);
    }
  }

  private playCrash(clip: CrashClip, k: number, rate: number, delay: number): void {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource(), g = ctx.createGain();
    src.buffer = clip.buffer;
    src.playbackRate.value = rate;
    g.gain.value = k * CRASH_VOLUME * clip.gain;
    src.connect(g).connect(this.master);
    src.onended = () => g.disconnect();
    src.start(ctx.currentTime + delay);
  }

  /**
   * A near miss: a rush of air, from `at` (the car gone by) as heard from `ear` (panned; it's close: full). One of
   * the wind clips at random (not the last one again), swelling and dying away, its pitch falling, with the race's
   * time. Silent without the clips.
   */
  nearMiss(at: { x: number; y: number; z: number }, ear: EarPose): void {
    const ctx = this.ctx, bank = this.bank;
    if (!ctx || !bank) return;
    const k = pickNoRepeat(WIND_COUNT, this.lastWind);
    this.lastWind = k;
    const buffer = bank.get(windId(k + 1));
    if (!buffer) return;
    const t = ctx.currentTime, ts = this.timeScale;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.setValueAtTime(NEAR_MISS_PITCH[0] * ts, t);
    src.playbackRate.linearRampToValueAtTime(NEAR_MISS_PITCH[1] * ts, t + NEAR_MISS_SWEEP / ts);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(NEAR_MISS_VOLUME, t + NEAR_MISS_RISE / ts);
    g.gain.setTargetAtTime(0, t + NEAR_MISS_RISE / ts, NEAR_MISS_FALL / ts);
    equalPowerMono(azimuthDeg(at.x, at.y, at.z, ear), 1, NEAR_MISS_PAN);
    const l = ctx.createGain(), r = ctx.createGain(), merge = ctx.createChannelMerger(2);
    l.gain.value = NEAR_MISS_PAN[0];
    r.gain.value = NEAR_MISS_PAN[1];
    src.connect(g);
    g.connect(l).connect(merge, 0, 0);
    g.connect(r).connect(merge, 0, 1);
    merge.connect(this.master);
    src.onended = () => { for (const n of [g, l, r, merge]) n.disconnect(); };
    src.start(t);
  }
}
