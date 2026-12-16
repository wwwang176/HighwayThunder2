import { CARS, JDM_CAR, MUSCLE_CAR, STREET_RACER } from '../vehicles/cars';
import { DIFFICULTIES } from './difficulty';
import { TUNE_ITEMS, type Tuning } from '../vehicles/tuning';

/** Weathers there will be; only the clear night can be picked for now. */
export type Weather = 'clear' | 'rain' | 'fog';

/** Where the race is: the highway (its bends: the game's curved road), or the mountain road (road/mountain). */
export type Course = 'highway' | 'mountain';
export const COURSES: Course[] = ['highway', 'mountain'];

/** How the rivals' cars are picked: drawn at random each race, all on the player's car, or each as listed. */
export type RivalMode = 'random' | 'same' | 'custom';
const RIVAL_MODES: RivalMode[] = ['random', 'same', 'custom'];

/**
 * The race picked in the garage: the player's car, each rival's (car type ids,
 * src/vehicles/cars; 0 to the course's most, COURSE_RIVALS; their cars as listed only in the
 * custom mode, raceRivals), the difficulty (DIFFICULTIES) and the weather; and
 * the paint job picked for each car type (its file's livery name; none picked:
 * the car's own).
 */
export interface CarSelection {
  player: string;
  rivals: string[];
  rivalMode: RivalMode;
  difficulty: number;
  weather: Weather;
  /** Where (a save from before there was a choice: the highway). */
  course: Course;
  paint: Record<string, string>;
  /** Each car's tuning (src/vehicles/tuning: its knobs' levels), kept apart as its paint is; none: as built. */
  tuning: Record<string, Tuning>;
  /** The police on the highway (src/game/police.ts; a save from before there was a choice: on). */
  police: boolean;
}

export const MAX_RIVALS = 5;
/** Each course's most rivals (the mountain road's two lanes: fewer than the highway's). */
export const COURSE_RIVALS: Record<Course, number> = { highway: MAX_RIVALS, mountain: 3 };
const KEY = 'ht2.cars';
/** A first visit's difficulty (and a saved one that doesn't exist): hard. */
const DEFAULT_DIFFICULTY = 2;

/** Car types that can be picked now. */
export const PICKABLE: string[] = [STREET_RACER.id, MUSCLE_CAR.id, JDM_CAR.id];

/**
 * What the garage shows for a car: its accent colour and three measured stats (value shown, bar 0..1 relative to
 * the others). Its words (name, type, the stats' tips) the garage takes from src/ui/i18n by its id and icons.
 */
export interface CarCard {
  id: string;
  /** Accent of the garage while this car is picked. */
  accent: string;
  /** Silhouette icon (public/ui/<icon>.png). */
  icon: string;
  /** A stat: its small-caps label, the number and its unit apart (the number big; 's' in the player's language). */
  stats: { icon: string; label: string; value: string; unit: string; bar: number }[];
}

const stats = (accel: string, a: number, top: string, t: number, grip: string, g: number) => [
  { icon: 'icon-accel', label: '0–100', value: accel, unit: 's', bar: a },
  { icon: 'icon-topspeed', label: 'Top speed', value: top, unit: 'km/h', bar: t },
  { icon: 'icon-handling', label: 'Grip', value: grip, unit: 'g', bar: g },
];

// training/cornering.train.ts (launch: 0-100, top speed; cornering: full lock at 200 km/h), 2026-11-13; the bars by
// each car's rank (0-100: the muscle car's 3.30 s the quickest).
export const CAR_CARDS: CarCard[] = [
  { id: STREET_RACER.id, accent: '#ff3b30', icon: 'icon-super', stats: stats('3.73', 0.9, '300', 1, '2.03', 0.75) },
  { id: MUSCLE_CAR.id, accent: '#ff9f1a', icon: 'icon-muscle', stats: stats('3.30', 1, '259', 0.75, '1.50', 0.5) },
  { id: JDM_CAR.id, accent: '#2f9bff', icon: 'icon-jdm', stats: stats('4.28', 0.75, '245', 0.6, '2.35', 1) },
];

/** A first visit's race: the player on the supercar, five rivals on cars drawn at random, hard, a clear night. */
export function defaultSelection(): CarSelection {
  return { player: STREET_RACER.id, rivals: Array.from({ length: MAX_RIVALS }, () => STREET_RACER.id), rivalMode: 'random', difficulty: DEFAULT_DIFFICULTY, weather: 'clear', course: 'highway', paint: {}, tuning: {}, police: true };
}

const pickable = (id: unknown): string => (typeof id === 'string' && PICKABLE.includes(id) && CARS[id] ? id : STREET_RACER.id);

/**
 * A selection made safe: unknown or unpickable cars become the supercar, at
 * most its course's rivals (COURSE_RIVALS; none missing: the default five), a difficulty that
 * exists, the clear night, paint jobs only for pickable cars (by name: one the
 * car's file doesn't have is its own when built), tunings only of known knobs. Old saves (cars only) keep
 * their cars.
 */
export function sanitize(x: unknown): CarSelection {
  if (!x || typeof x !== 'object') return defaultSelection();
  const o = x as { player?: unknown; rivals?: unknown; rivalMode?: unknown; difficulty?: unknown; course?: unknown; paint?: unknown; tuning?: unknown; police?: unknown };
  const course = COURSES.find((c) => c === o.course) ?? 'highway';
  const rivalMode = RIVAL_MODES.find((m) => m === o.rivalMode) ?? 'custom';
  const rivals = (Array.isArray(o.rivals) ? o.rivals.map(pickable) : defaultSelection().rivals).slice(0, COURSE_RIVALS[course]);
  const difficulty = typeof o.difficulty === 'number' && Number.isInteger(o.difficulty) && DIFFICULTIES[o.difficulty] ? o.difficulty : DEFAULT_DIFFICULTY;
  const paint: Record<string, string> = {};
  if (o.paint && typeof o.paint === 'object') {
    for (const [id, name] of Object.entries(o.paint)) if (PICKABLE.includes(id) && typeof name === 'string') paint[id] = name;
  }
  // Each pickable car's knobs: known ones only, whole levels -2..2 (0: left out).
  const tuning: Record<string, Tuning> = {};
  if (o.tuning && typeof o.tuning === 'object') {
    for (const [id, t] of Object.entries(o.tuning)) {
      if (!PICKABLE.includes(id) || !t || typeof t !== 'object') continue;
      const knobs: Tuning = {};
      for (const item of TUNE_ITEMS) {
        const v = (t as Record<string, unknown>)[item.key];
        if (typeof v === 'number' && Number.isInteger(v) && v !== 0) knobs[item.key] = Math.max(-2, Math.min(2, v));
      }
      tuning[id] = knobs;
    }
  }
  return { player: pickable(o.player), rivals, rivalMode, difficulty, weather: 'clear', course, paint, tuning, police: o.police !== false };
}

export function loadSelection(storage: Pick<Storage, 'getItem'>): CarSelection {
  try {
    return sanitize(JSON.parse(storage.getItem(KEY) ?? 'null'));
  } catch {
    return defaultSelection();
  }
}

/** Remember it for the next visit (storage full or turned off: not remembered, the race goes on). */
export function saveSelection(storage: Pick<Storage, 'setItem'>, s: CarSelection): void {
  try {
    storage.setItem(KEY, JSON.stringify(s));
  } catch {
    // Nothing to do: the next visit starts from the default.
  }
}

/** One more rival at the end, on the player's car (none past the course's most, COURSE_RIVALS). */
export function addRival(s: CarSelection): CarSelection {
  return s.rivals.length >= COURSE_RIVALS[s.course] ? s : { ...s, rivals: [...s.rivals, s.player] };
}

/** On `course`: the rivals past its most (COURSE_RIVALS) gone, the first ones kept as they are. */
export function setCourse(s: CarSelection, course: Course): CarSelection {
  return { ...s, course, rivals: s.rivals.slice(0, COURSE_RIVALS[course]) };
}

/** Rival `i` gone; the ones after it move up. */
export function removeRival(s: CarSelection, i: number): CarSelection {
  return { ...s, rivals: s.rivals.filter((_, k) => k !== i) };
}

/** `n` rivals (0..the course's most, COURSE_RIVALS): the first ones kept as they are, any new ones on the player's car. */
export function setRivalCount(s: CarSelection, n: number): CarSelection {
  const k = Math.max(0, Math.min(COURSE_RIVALS[s.course], Math.round(n)));
  return { ...s, rivals: Array.from({ length: k }, (_, i) => s.rivals[i] ?? s.player) };
}

/** Rival `i` on car `id` (an unknown rival or car: unchanged). */
export function setRival(s: CarSelection, i: number, id: string): CarSelection {
  if (i < 0 || i >= s.rivals.length || !PICKABLE.includes(id)) return s;
  return { ...s, rivals: s.rivals.map((r, k) => (k === i ? id : r)) };
}

/** The cars the rivals race in, by the mode: drawn afresh (each race), all on the player's car (whichever it is now), or as listed. */
export function raceRivals(s: CarSelection, rng: () => number): string[] {
  if (s.rivalMode === 'random') return allRandom(s, rng).rivals;
  if (s.rivalMode === 'same') return allSameAsPlayer(s).rivals;
  return [...s.rivals];
}

/**
 * Every rival on a car drawn at random from the pickable ones (as many rivals as before), one at a time: a car already
 * drawn `n` times as likely as one not yet drawn over (n + 1)^2 - the field spread over the cars.
 */
export function allRandom(s: CarSelection, rng: () => number): CarSelection {
  const drawn = new Map<string, number>();
  const rivals = s.rivals.map(() => {
    const weights = PICKABLE.map((id) => 1 / ((drawn.get(id) ?? 0) + 1) ** 2);
    let r = rng() * weights.reduce((a, b) => a + b, 0);
    let k = 0;
    while (k < PICKABLE.length - 1 && r >= weights[k]) r -= weights[k++];
    drawn.set(PICKABLE[k], (drawn.get(PICKABLE[k]) ?? 0) + 1);
    return PICKABLE[k];
  });
  return { ...s, rivals };
}

/**
 * A rival's paint job from `names` (its car's): never `avoid` (the player's, on the same car) while another is left,
 * the least worn of them by the rivals before it (`worn`), at random among those.
 */
export function pickPaint(names: readonly string[], avoid: string | undefined, worn: readonly string[], rng: () => number): string | undefined {
  const free = names.filter((n) => n !== avoid);
  const from = free.length ? free : [...names];
  if (!from.length) return undefined;
  const count = (n: string) => worn.filter((w) => w === n).length;
  const least = Math.min(...from.map(count));
  const pick = from.filter((n) => count(n) === least);
  return pick[Math.floor(rng() * pick.length) % pick.length];
}

/** Every rival on the player's car (as many rivals as before). */
export function allSameAsPlayer(s: CarSelection): CarSelection {
  return { ...s, rivals: s.rivals.map(() => s.player) };
}
