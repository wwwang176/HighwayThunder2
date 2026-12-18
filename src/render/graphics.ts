/**
 * The graphics settings (the settings pop-up's Graphics page): an overall preset - Ultra .. Fast, or Custom - and
 * the items under it, each its own level: the resolution (render/quality's pixel ratio), the cars' reflections,
 * the headlights' shadows, the edges' smoothing, the lights' glow, the speed blur. A preset sets them all; any of
 * them picked makes it Custom (the user's design). Plain data and functions, the setting's reading and keeping,
 * and what of it lives in render's own settings (POST, REFLECTION: applyGraphics); the game does the rest
 * (game.setGraphics: the pixel ratio, the shadows).
 */
import type { Key } from '../ui/i18n';
import { retuneReflections, REFLECTION } from './carReflections';
import { POST } from './postFx';
import { DEFAULT_QUALITY, QUALITY_LEVELS } from './quality';
import { store } from '../game/storage';

export type Level = 'high' | 'mid' | 'low' | 'off';
export type Smoothing = 'smaa' | 'fxaa' | 'none';

export interface Graphics {
  /** The renderer's pixel ratio (one of QUALITY_LEVELS'). */
  resolution: number;
  reflections: Level;
  shadows: Level;
  antialias: Smoothing;
  bloom: Level;
  speedBlur: boolean;
}

export type Preset = 'ultra' | 'sharp' | 'balanced' | 'smooth' | 'fast';
export type PresetPick = Preset | 'custom';

/** Finest first (the page's order); Balanced: the game as it was before there were these. */
export const PRESETS: Record<Preset, Graphics> = {
  ultra: { resolution: 2, reflections: 'high', shadows: 'high', antialias: 'smaa', bloom: 'high', speedBlur: true },
  sharp: { resolution: 1.5, reflections: 'mid', shadows: 'mid', antialias: 'smaa', bloom: 'mid', speedBlur: true },
  balanced: { resolution: 1, reflections: 'mid', shadows: 'mid', antialias: 'fxaa', bloom: 'mid', speedBlur: true },
  smooth: { resolution: 0.75, reflections: 'low', shadows: 'low', antialias: 'fxaa', bloom: 'low', speedBlur: true },
  fast: { resolution: 0.5, reflections: 'off', shadows: 'off', antialias: 'none', bloom: 'off', speedBlur: false },
};
export const PRESET_ORDER: readonly Preset[] = ['ultra', 'sharp', 'balanced', 'smooth', 'fast'];
export const LEVELS: readonly Level[] = ['high', 'mid', 'low', 'off'];
export const SMOOTHINGS: readonly Smoothing[] = ['smaa', 'fxaa', 'none'];

/** The words of a preset (shared with the resolution's old names) and of a level. */
export const presetLabel = (p: PresetPick): Key => `quality.${p}` as Key;
export const levelLabel = (l: Level): Key => `level.${l}` as Key;

/** The setting kept: the preset picked, and the custom items (as last set: picking Custom again brings them back). */
export interface GraphicsPick {
  preset: PresetPick;
  custom: Graphics;
}

/** The items in effect. */
export function graphicsOf(pick: GraphicsPick): Graphics {
  return pick.preset === 'custom' ? pick.custom : PRESETS[pick.preset];
}

/** Picking an item: Custom, the others as they were in effect. */
export function withItem<K extends keyof Graphics>(pick: GraphicsPick, key: K, value: Graphics[K]): GraphicsPick {
  return { preset: 'custom', custom: { ...graphicsOf(pick), [key]: value } };
}

const KEY = 'ht2.graphics';
/** Before these settings: only the resolution, kept as its pixel ratio under this (named as the presets are now). */
const OLD_KEY = 'ht2.pixelRatio';

/** The setting kept (none: the old resolution's preset of the same name, else Balanced; anything broken mended). */
export function readGraphics(): GraphicsPick {
  const fallback: GraphicsPick = { preset: 'balanced', custom: { ...PRESETS.balanced } };
  try {
    const raw = store.getItem(KEY);
    if (!raw) {
      const old = store.getItem(OLD_KEY);
      const level = QUALITY_LEVELS.find((q) => String(q.pixelRatio) === old);
      const preset = PRESET_ORDER.find((p) => PRESETS[p].resolution === level?.pixelRatio);
      return preset ? { preset, custom: { ...PRESETS[preset] } } : fallback;
    }
    const v = JSON.parse(raw) as Partial<GraphicsPick>;
    const preset = v.preset === 'custom' || PRESET_ORDER.includes(v.preset as Preset) ? (v.preset as PresetPick) : 'balanced';
    return { preset, custom: mend(v.custom) };
  } catch {
    return fallback;
  }
}

/** Keep it for the next visit (game/storage: storage full or off, kept for this visit - the page shows what is in effect). */
export function saveGraphics(pick: GraphicsPick): void {
  store.setItem(KEY, JSON.stringify(pick));
}

/** Kept custom items, each one of its own (else Balanced's). */
function mend(g: Partial<Graphics> | undefined): Graphics {
  const b = PRESETS.balanced;
  const of = <T>(v: unknown, all: readonly T[], d: T): T => (all.includes(v as T) ? (v as T) : d);
  return {
    resolution: of(g?.resolution, QUALITY_LEVELS.map((q) => q.pixelRatio), DEFAULT_QUALITY),
    reflections: of(g?.reflections, LEVELS, b.reflections),
    shadows: of(g?.shadows, LEVELS, b.shadows),
    antialias: of(g?.antialias, SMOOTHINGS, b.antialias),
    bloom: of(g?.bloom, LEVELS, b.bloom),
    speedBlur: typeof g?.speedBlur === 'boolean' ? g.speedBlur : b.speedBlur,
  };
}

/**
 * The cars' reflections by level (the user's): how big each map, how often drawn (frames), the other racers' too -
 * their own maps only within 20 m (high) / 10 m (mid) of the player, low none; the rest, and off every car, the
 * road's probes where each is. Each live map faded in over the one before (CarReflections): the slower ones sliding,
 * not stepping.
 */
const REFLECTIONS: Record<Exclude<Level, 'off'>, Pick<typeof REFLECTION, 'size' | 'ownEvery' | 'nearestEvery' | 'secondEvery' | 'restEvery' | 'othersWithin'>> = {
  high: { size: 256, ownEvery: 3, nearestEvery: 12, secondEvery: 24, restEvery: 48, othersWithin: 20 },
  mid: { size: 256, ownEvery: 4, nearestEvery: 24, secondEvery: 48, restEvery: 96, othersWithin: 10 },
  low: { size: 256, ownEvery: 6, nearestEvery: 24, secondEvery: 48, restEvery: 96, othersWithin: 0 },
};

/** The glow's pictures by level, times the screen's (POST.bloomScale; mid: as tuned). */
const BLOOM_SCALE: Record<Exclude<Level, 'off'>, number> = { high: 1, mid: 0.5, low: 0.25 };

/** The headlights' shadow maps' size by level (mid: as they were); high and mid the rivals' near lamps' too. */
export const SHADOW_MAP: Record<Level, number> = { high: 2048, mid: 1024, low: 512, off: 1024 };

/** The items render keeps itself put in place (POST: read each frame; REFLECTION: retuned). */
export function applyGraphics(g: Graphics): void {
  POST.antialias = g.antialias;
  POST.bloom = g.bloom !== 'off';
  if (g.bloom !== 'off') POST.bloomScale = BLOOM_SCALE[g.bloom];
  POST.speedBlur = g.speedBlur;
  REFLECTION.on = g.reflections !== 'off';
  if (g.reflections !== 'off') Object.assign(REFLECTION, REFLECTIONS[g.reflections]);
  retuneReflections();
}
