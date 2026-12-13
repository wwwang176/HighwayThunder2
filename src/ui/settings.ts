import { QUALITY_LEVELS, qualityAvailable } from '../render/quality';
import { graphicsOf, LEVELS, levelLabel, PRESET_ORDER, presetLabel, readGraphics, saveGraphics, SMOOTHINGS, withItem, type Graphics, type GraphicsPick, type PresetPick } from '../render/graphics';
import { store } from '../game/storage';
import { getLang, saveSettings, setLang, t, type Key, type Lang } from './i18n';
import { loadVolumes, saveVolumes, tenths, type Volumes } from '../audio/volumes';
import type { GamepadInput } from '../input/gamepad';
import { Calibrator, LOCKS, padDrive, ROTATIONS, saveControls, type CalStep, type ControlSettings } from '../input/padMap';

const html = String.raw;
/** The languages, each named in itself. */
const LANGS: [Lang, string][] = [
  ['zh', '中文'],
  ['en', 'English'],
];
type Tab = 'general' | 'graphics' | 'controls';
const TABS: Tab[] = ['general', 'graphics', 'controls'];
/** The overall preset's choices: the presets, then Custom. */
const PRESET_PICKS: readonly PresetPick[] = [...PRESET_ORDER, 'custom'];

/** A graphics item's row: its choices (their names; any this screen can't show greyed), the one in effect. */
interface GfxItem {
  key: keyof Graphics;
  label: string;
  values: readonly Graphics[keyof Graphics][];
  names: string[];
  shown: boolean[];
  now: number;
}

/** A row of the page open: drawn, and what ← → (adjust) and Enter (enter: else OK) do on it. */
interface Row {
  html: string;
  adjust?: (d: number) => void;
  enter?: () => void;
}

const copy = (c: ControlSettings): ControlSettings => ({ ...c, maps: { ...c.maps } });

/**
 * The settings pop-up, over whatever opened it - the garage (its button, or O) or the pause (its menu) - on a veil
 * of its own, in three pages (tabs, the first row): the general (language, volumes), the graphics (render/graphics:
 * an overall preset or Custom, and the items under it - a preset sets them, any of them picked makes it Custom) and
 * the controls (the keyboard or a wheel / pad, its calibration, a wheel's turn). Nothing it sets counts till OK; it shows itself in the
 * language picked in it at once; the volumes (music, sound: Mute or 10-100 %) are heard at once, put back on cancel.
 * ↑ ↓ the row, ← → its choice (on the first, the page), Enter OK (on the calibrate row: calibrating), Esc cancel
 * (the game's keys: game.bindKeys). Calibrating (Calibrator) takes the pop-up over: Enter the step, Esc out of it.
 */
export class SettingsPopup {
  private readonly el: HTMLElement;
  private readonly box: HTMLElement;
  /** The language picked but not yet the game's (OK takes it; cancel drops it). */
  private pendingLang: Lang = 'zh';
  /** The graphics picked (OK takes them). */
  private pendingGraphics: GraphicsPick = readGraphics();
  /** The volumes picked (heard at once; OK keeps them, cancel puts the saved ones back). */
  private pendingVolumes: Volumes = loadVolumes(store);
  /** The controls picked (OK takes them: the pad's). */
  private pendingControls: ControlSettings;
  private tab: Tab = 'general';
  /** The row the keys are on (0: the tabs). */
  private row = 0;
  /** Calibrating: its steps (null: not), and whether the last step found nothing moved. */
  private cal: Calibrator | null = null;
  private calMiss = false;
  /** The pad there was at the last draw (one found or lost: drawn again). */
  private padSeen: string | null = null;
  /** The graphics taken (OK): the game draws with them. */
  onGraphics: (g: Graphics) => void = () => {};
  /** The volumes to be heard (picked, taken, or put back). */
  onVolumes: (v: Volumes) => void = () => {};

  constructor(root: HTMLElement, private readonly pad: GamepadInput) {
    this.pendingControls = copy(pad.controls);
    this.el = document.createElement('div');
    this.el.id = 'settings';
    this.el.className = 'g-back';
    this.el.innerHTML = html`
      <div class="bracketed"><span class="brk tr"></span><span class="brk bl"></span>
      <div class="g-modal g-settings panel cut" role="dialog" aria-modal="true"></div></div>`;
    root.appendChild(this.el);
    this.box = this.el.querySelector('.g-settings')!;
    this.el.onclick = (e) => e.target === e.currentTarget && this.close();
    // A click leaves no focus behind: Enter is OK's, not the clicked button's again.
    this.el.addEventListener('click', (e) => e.detail && (document.activeElement as HTMLElement | null)?.blur());
    pad.onPoll = () => this.isOpen && this.tick();
  }

  get isOpen(): boolean {
    return this.el.classList.contains('open');
  }

  /** The volumes heard now: open, the ones picked in it (not yet kept); else the saved ones. */
  get heardVolumes(): Volumes {
    return this.isOpen ? { ...this.pendingVolumes, muted: loadVolumes(store).muted } : loadVolumes(store);
  }

  /** Open, in the accent of the screen under it (`over`: the garage's car's, or the race's), on its first page. */
  open(over: HTMLElement): void {
    this.el.style.setProperty('--accent', getComputedStyle(over).getPropertyValue('--accent').trim());
    this.pendingLang = getLang();
    this.pendingGraphics = readGraphics();
    this.pendingVolumes = loadVolumes(store);
    this.pendingControls = copy(this.pad.controls);
    this.tab = 'general';
    this.row = 0;
    this.endCal();
    this.draw();
    this.el.classList.add('open');
    (document.activeElement as HTMLElement | null)?.blur();
  }

  /** Cancel (Esc, its button, a click on the veil): calibrating, out of that only; else nothing of it kept. */
  close(): void {
    if (this.cal) {
      this.endCal();
      return this.draw();
    }
    this.el.classList.remove('open');
    this.onVolumes(loadVolumes(store));
  }

  /** ↑ ↓: the keys onto the other row. */
  move(d: number): void {
    if (this.cal) return;
    this.row = Math.max(0, Math.min(this.rows(this.pendingLang).length - 1, this.row + d));
    this.draw();
  }

  /** ← →: the row's next choice (the tabs: the other page). */
  adjust(d: number): void {
    if (this.cal) return;
    this.rows(this.pendingLang)[this.row]?.adjust?.(d);
    this.draw();
  }

  /**
   * Enter: calibrating, its step taken; on a row with its own Enter (calibrate), that; else OK - the settings taken
   * (the game into the language picked, the controls the pad's), and kept for the next visit.
   */
  confirm(): void {
    if (this.cal) return this.calNext();
    const enter = this.rows(this.pendingLang)[this.row]?.enter;
    if (enter) return enter();
    this.ok();
  }

  /** OK (its button): the settings taken and kept. */
  private ok(): void {
    saveVolumes(store, { ...this.pendingVolumes, muted: loadVolumes(store).muted }); // (M's mute as it is)
    this.close();
    saveSettings(store, { lang: this.pendingLang });
    if (this.pendingLang !== getLang()) setLang(this.pendingLang);
    if (JSON.stringify(this.pendingGraphics) !== JSON.stringify(readGraphics())) {
      const changed = JSON.stringify(graphicsOf(this.pendingGraphics)) !== JSON.stringify(graphicsOf(readGraphics()));
      saveGraphics(this.pendingGraphics);
      if (changed) this.onGraphics(graphicsOf(this.pendingGraphics));
    }
    this.pad.controls = copy(this.pendingControls);
    saveControls(store, this.pad.controls);
  }

  // --- the pages ------------------------------------------------------------------

  /** The rows of the page open (the first its tabs). */
  private rows(l: Lang): Row[] {
    const tabs: Row = {
      html: html`<div class="s-tabs">${TABS.map((k) => `<button class="s-btn ${k === this.tab ? 'sel' : ''}" data-tab="${k}"><span>${t(`settings.tab.${k}` as Key, {}, l)}</span></button>`).join('')}</div>`,
      adjust: (d) => (this.tab = TABS[Math.max(0, Math.min(TABS.length - 1, TABS.indexOf(this.tab) + d))]),
    };
    return [tabs, ...(this.tab === 'general' ? this.generalRows(l) : this.tab === 'graphics' ? this.graphicsRows(l) : this.controlRows(l))];
  }

  /** The graphics: the overall preset (or Custom), then each item (picking one: Custom). */
  private graphicsRows(l: Lang): Row[] {
    const p = this.pendingGraphics;
    const preset: Row = {
      html: this.sub(
        t('settings.preset', {}, l),
        `<div class="s-quality">${PRESET_PICKS.map((k) => `<button class="s-btn ${k === p.preset ? 'sel' : ''}" data-preset="${k}"><span>${t(presetLabel(k), {}, l)}</span></button>`).join('')}</div>`,
      ),
      adjust: (d) => (p.preset = PRESET_PICKS[Math.max(0, Math.min(PRESET_PICKS.length - 1, PRESET_PICKS.indexOf(p.preset) + d))]),
    };
    return [
      preset,
      ...this.gfxItems(l).map((it) => ({
        html: this.sub(
          it.label,
          `<div class="s-quality">${it.names.map((name, i) => (it.shown[i] ? `<button class="s-btn ${i === it.now ? 'sel' : ''}" data-gfx="${it.key}" data-val="${i}"><span>${name}</span></button>` : `<button class="s-btn soon" disabled><span>${name}</span></button>`)).join('')}</div>`,
        ),
        adjust: (d: number) => {
          // (the next one this screen shows)
          for (let i = it.now + d; i >= 0 && i < it.values.length; i += d) {
            if (!it.shown[i]) continue;
            this.pickGfx(it.key, i);
            break;
          }
        },
      })),
    ];
  }

  /** The graphics' items as picked: each its choices, the one in effect. */
  private gfxItems(l: Lang): GfxItem[] {
    const g = graphicsOf(this.pendingGraphics);
    const off = t('level.off', {}, l);
    const levels = (key: 'reflections' | 'shadows' | 'bloom', label: Key): GfxItem => ({
      key,
      label: t(label, {}, l),
      values: LEVELS,
      names: LEVELS.map((v) => t(levelLabel(v), {}, l)),
      shown: LEVELS.map(() => true),
      now: LEVELS.indexOf(g[key]),
    });
    const res = QUALITY_LEVELS.map((q) => q.pixelRatio);
    const resShown = res.map((r) => qualityAvailable(r, devicePixelRatio));
    return [
      // (finer than this screen shows: greyed - the finest it does lit, as it is drawn then)
      { key: 'resolution', label: t('settings.resolution', {}, l), values: res, names: res.map((r) => `${r * 100}%`), shown: resShown, now: res.findIndex((r, i) => resShown[i] && r <= g.resolution) },
      levels('reflections', 'settings.reflections'),
      levels('shadows', 'settings.shadows'),
      { key: 'antialias', label: t('settings.antialias', {}, l), values: SMOOTHINGS, names: ['SMAA', 'FXAA', off], shown: [true, true, true], now: SMOOTHINGS.indexOf(g.antialias) },
      levels('bloom', 'settings.bloom'),
      { key: 'speedBlur', label: t('settings.speedBlur', {}, l), values: [true, false], names: [t('level.on', {}, l), off], shown: [true, true], now: g.speedBlur ? 0 : 1 },
    ];
  }

  /** An item's choice `i` picked: Custom, with it (the same as in effect: nothing changes). */
  private pickGfx(key: keyof Graphics, i: number): void {
    const it = this.gfxItems(this.pendingLang).find((x) => x.key === key)!;
    if (i === it.now) return;
    this.pendingGraphics = withItem(this.pendingGraphics, key, it.values[i]);
  }

  private generalRows(l: Lang): Row[] {
    return [
      {
        html: this.sub(t('settings.lang', {}, l), `<div class="s-langs">${LANGS.map(([k, name]) => `<button class="s-btn ${k === this.pendingLang ? 'sel' : ''}" data-lang="${k}"><span>${name}</span></button>`).join('')}</div>`),
        adjust: (d) => {
          const i = LANGS.findIndex(([k]) => k === this.pendingLang);
          this.pendingLang = LANGS[Math.max(0, Math.min(LANGS.length - 1, i + d))][0];
        },
      },
      { html: this.volumeRow('music', t('settings.music', {}, l), l), adjust: (d) => this.setVolume('music', this.pendingVolumes.music + d / 10) },
      { html: this.volumeRow('sfx', t('settings.sfx', {}, l), l), adjust: (d) => this.setVolume('sfx', this.pendingVolumes.sfx + d / 10) },
    ];
  }

  /** The controls: keyboard or wheel / pad; with a pad, it (found? calibrated? - Enter calibrates it), a wheel's turn. */
  private controlRows(l: Lang): Row[] {
    const c = this.pendingControls;
    const devices: ControlSettings['device'][] = ['keyboard', 'pad'];
    const rows: Row[] = [
      {
        html: this.sub(t('settings.device', {}, l), `<div class="s-langs">${devices.map((k) => `<button class="s-btn ${k === c.device ? 'sel' : ''}" data-device="${k}"><span>${t(`settings.device.${k}` as Key, {}, l)}</span></button>`).join('')}</div>`),
        adjust: (d) => (c.device = devices[Math.max(0, Math.min(1, devices.indexOf(c.device) + d))]),
      },
    ];
    if (c.device !== 'pad') return rows;
    const now = this.pad.now;
    const state = !now ? t('settings.pad.none', {}, l) : c.maps[now.id] ? t('settings.pad.ready', {}, l) : now.standard ? t('settings.pad.standard', {}, l) : t('settings.pad.uncal', {}, l);
    rows.push({
      html: this.sub(
        t('settings.pad', {}, l),
        `<div class="s-pad"><span class="s-pad-name">${now ? escape(now.id) : ''}</span><span class="s-pad-state ${now && !this.pad.mapOf(now, c) ? 'warn' : ''}">${state}</span></div>${now ? `<button class="s-btn" data-act="cal"><span>${t('settings.calibrate', {}, l)}</span></button>` : ''}`,
        'Enter',
      ),
      enter: now ? () => this.startCal() : undefined,
    });
    // (a wheel's steering and turn: not a stick's, read as it is)
    if (!now || this.pad.isWheel(now, c)) {
      const modes: ControlSettings['steerMode'][] = ['assist', 'direct'];
      rows.push(
        {
          html: this.sub(t('settings.steerMode', {}, l), `<div class="s-langs">${modes.map((k) => `<button class="s-btn ${k === c.steerMode ? 'sel' : ''}" data-mode="${k}"><span>${t(`settings.steerMode.${k}` as Key, {}, l)}</span></button>`).join('')}</div>`),
          adjust: (d) => (c.steerMode = modes[Math.max(0, Math.min(1, modes.indexOf(c.steerMode) + d))]),
        },
        {
          html: this.sub(t('settings.rotation', {}, l), `<div class="s-quality">${ROTATIONS.map((r) => `<button class="s-btn ${r === c.rotation ? 'sel' : ''}" data-rotation="${r}"><span>${r}°</span></button>`).join('')}</div>`),
          adjust: (d) => (c.rotation = ROTATIONS[Math.max(0, Math.min(ROTATIONS.length - 1, ROTATIONS.indexOf(c.rotation) + d))]),
        },
        {
          html: this.sub(t('settings.lock', {}, l), `<div class="s-quality">${LOCKS.map((r) => `<button class="s-btn ${r === c.lock ? 'sel' : ''}" data-lock="${r}"><span>±${r}°</span></button>`).join('')}</div>`),
          adjust: (d) => (c.lock = LOCKS[Math.max(0, Math.min(LOCKS.length - 1, LOCKS.indexOf(c.lock) + d))]),
        },
      );
    }
    return rows;
  }

  /** A row: its label, what is on it, and its keys' hint (shown on the row the keys are on). */
  private sub(label: string, body: string, keys = ''): string {
    return html`<span class="lbl">${label}</span>${body}<span class="keys">${keys ? `<kbd>${keys}</kbd>` : '<kbd>←</kbd><kbd>→</kbd>'}</span>`;
  }

  /** The page open (its rows, the keys' one lit), the pad's live meters on the controls page, OK and cancel. */
  private draw(): void {
    const l = this.pendingLang;
    const box = this.box;
    this.padSeen = this.pad.now?.id ?? null;
    box.setAttribute('aria-label', t('settings.title', {}, l));
    if (this.cal) return this.drawCal(l);
    const rows = this.rows(l);
    this.row = Math.min(this.row, rows.length - 1);
    const live = this.tab === 'controls' && this.pendingControls.device === 'pad' && this.pad.now;
    box.innerHTML = html`
      <div class="lbl dash">${t('settings.kicker', {}, l)}</div><h2>${t('settings.title', {}, l)}</h2>
      ${rows.map((r, i) => `<div class="s-sub ${i === 0 ? 's-tabrow' : ''} ${this.row === i ? 'focus' : ''}" data-row="${i}">${r.html}</div>`).join('')}
      ${this.tab === 'controls' ? this.hint(l) : ''}
      ${live ? `<div class="s-live">${this.liveMeters(l)}</div>` : ''}
      <div class="btns"><button class="opt sel" data-act="ok"><span>${t('settings.ok', {}, l)}</span><kbd>Enter</kbd></button><button class="opt" data-act="cancel"><span>${t('settings.cancel', {}, l)}</span><kbd>Esc</kbd></button></div>`;
    const pick = (sel: string, fn: (b: HTMLElement) => void) =>
      box.querySelectorAll<HTMLElement>(sel).forEach((b) => (b.onclick = () => ((this.row = Number(b.closest<HTMLElement>('[data-row]')?.dataset.row ?? this.row)), fn(b), this.draw())));
    pick('[data-tab]', (b) => ((this.tab = b.dataset.tab as Tab), (this.row = 0)));
    pick('[data-lang]', (b) => (this.pendingLang = b.dataset.lang as Lang));
    pick('[data-preset]', (b) => (this.pendingGraphics.preset = b.dataset.preset as PresetPick));
    pick('[data-gfx]', (b) => this.pickGfx(b.dataset.gfx as keyof Graphics, Number(b.dataset.val)));
    pick('[data-device]', (b) => (this.pendingControls.device = b.dataset.device as ControlSettings['device']));
    pick('[data-mode]', (b) => (this.pendingControls.steerMode = b.dataset.mode as ControlSettings['steerMode']));
    pick('[data-rotation]',(b) => (this.pendingControls.rotation = Number(b.dataset.rotation)));
    pick('[data-lock]', (b) => (this.pendingControls.lock = Number(b.dataset.lock)));
    box.querySelectorAll<HTMLElement>('[data-vol]').forEach((b) => (b.onclick = () => {
      this.row = Number(b.closest<HTMLElement>('[data-row]')?.dataset.row ?? this.row);
      this.setVolume(b.dataset.vol as 'music' | 'sfx', Number(b.dataset.level));
    }));
    const cal = box.querySelector<HTMLElement>('[data-act="cal"]');
    if (cal) cal.onclick = () => this.startCal();
    box.querySelector<HTMLElement>('[data-act="ok"]')!.onclick = () => this.ok();
    box.querySelector<HTMLElement>('[data-act="cancel"]')!.onclick = () => this.close();
  }

  /** The controls page's note: the keys always work; a wheel's steering mode, what it does. */
  private hint(l: Lang): string {
    const c = this.pendingControls;
    const now = this.pad.now;
    if (c.device === 'keyboard') return `<p class="s-hint">${t('settings.kbHint', {}, l)}</p>`;
    if (now && !this.pad.isWheel(now, c)) return '';
    return `<p class="s-hint">${t(c.steerMode === 'direct' ? 'settings.steerMode.directHint' : 'settings.steerMode.assistHint', { lock: c.lock }, l)}</p>`;
  }

  /** The pad's steering, throttle and brake as the controls picked read them (none: not calibrated). */
  private liveMeters(l: Lang): string {
    const now = this.pad.now;
    const map = this.pad.mapOf(now, this.pendingControls);
    if (!now || !map) return `<span class="lbl">${t('settings.live', {}, l)}</span><span class="s-pad-state warn">${t('settings.pad.uncal', {}, l)}</span>`;
    const d = padDrive(now.state, map, this.pad.readOf(now, this.pendingControls));
    const steer = `<div class="s-meter steer"><i style="left:${50 + Math.min(0, d.steer) * 50}%;width:${Math.abs(d.steer) * 50}%"></i><b></b></div>`;
    const bar = (v: number) => `<div class="s-meter"><i style="width:${v * 100}%"></i></div>`;
    return html`<span class="lbl">${t('settings.live.steer', {}, l)}</span>${steer}<span class="lbl">${t('settings.live.throttle', {}, l)}</span>${bar(d.throttle)}<span class="lbl">${t('settings.live.brake', {}, l)}</span>${bar(d.brake)}`;
  }

  // --- calibrating ------------------------------------------------------------------

  private startCal(): void {
    if (!this.pad.now) return;
    this.cal = new Calibrator();
    this.calMiss = false;
    this.pad.quiet = true; // (its buttons being given their jobs: none pressed as keys)
    this.cal.feed(this.pad.now.state);
    this.draw();
  }

  private endCal(): void {
    this.cal = null;
    this.pad.quiet = false;
  }

  /** Enter: the step taken (done: the map the pad's, on OK; back to the controls page). */
  private calNext(): void {
    const cal = this.cal!;
    if (cal.step === 'done') return this.calDone();
    this.calMiss = !cal.next();
    this.draw();
  }

  private calDone(): void {
    const now = this.pad.now;
    if (now && this.cal) {
      this.pendingControls.maps[now.id] = this.cal.map;
      this.pendingControls.device = 'pad';
    }
    this.endCal();
    this.draw();
  }

  /** Calibrating: the step's instruction, the pad's raw axes, next / cancel. */
  private drawCal(l: Lang): void {
    const cal = this.cal!;
    const step: CalStep = cal.step;
    const n = cal.index + 1;
    const total = 9;
    this.box.innerHTML = html`
      <div class="lbl dash">${t('settings.kicker', {}, l)}</div><h2>${t('cal.title', {}, l)} <span class="num s-step">${n} / ${total}</span></h2>
      <p class="s-cal">${t(`cal.${step}` as Key, {}, l)}</p>
      <p class="s-cal warn">${this.calMiss ? t('cal.miss', {}, l) : ''}</p>
      <div class="s-axes">${this.rawAxes()}</div>
      <div class="btns"><button class="opt sel" data-act="next"><span>${t(step === 'done' ? 'cal.finish' : ['handbrake', 'nitro', 'pause', 'reset'].includes(step) ? 'cal.skip' : 'cal.next', {}, l)}</span><kbd>Enter</kbd></button><button class="opt" data-act="cancel"><span>${t('settings.cancel', {}, l)}</span><kbd>Esc</kbd></button></div>`;
    this.box.querySelector<HTMLElement>('[data-act="next"]')!.onclick = () => this.calNext();
    this.box.querySelector<HTMLElement>('[data-act="cancel"]')!.onclick = () => this.close();
  }

  /** Each axis of the pad now, -1..1 about its middle; each button down, lit. */
  private rawAxes(): string {
    const s = this.pad.now?.state;
    if (!s) return '';
    const axes = s.axes.map((v, i) => `<span class="num">${i}</span><div class="s-meter steer"><i style="left:${50 + Math.min(0, v) * 50}%;width:${Math.abs(v) * 50}%"></i><b></b></div>`).join('');
    const buttons = s.buttons.map((v, i) => `<i class="${v > 0.5 ? 'on' : ''}">${i}</i>`).join('');
    return `${axes}<div class="s-btns num">${buttons}</div>`;
  }

  /** Every frame open: the pad's reading - calibrating, fed to its step; else the live meters (a pad found or lost: all again). */
  private tick(): void {
    const now = this.pad.now;
    if ((now?.id ?? null) !== this.padSeen) return this.draw();
    if (this.cal && now) {
      const before = this.cal.step;
      this.cal.feed(now.state);
      if (this.cal.step !== before) this.calMiss = false;
      if (this.cal.step !== before) return this.draw();
      const axes = this.box.querySelector('.s-axes');
      if (axes) axes.innerHTML = this.rawAxes();
      return;
    }
    const live = this.box.querySelector('.s-live');
    if (live) live.innerHTML = this.liveMeters(this.pendingLang);
  }

  // --- the volumes ------------------------------------------------------------------

  /** A volume picked: heard at once, the pop-up redrawn. */
  private setVolume(k: 'music' | 'sfx', v: number): void {
    this.pendingVolumes = { ...this.pendingVolumes, [k]: tenths(v) };
    this.onVolumes({ ...this.pendingVolumes, muted: loadVolumes(store).muted });
    this.draw();
  }

  /** A volume's row: Mute, then ten bars (10-100 %), the level as a number. */
  private volumeRow(k: 'music' | 'sfx', label: string, l: Lang): string {
    const v = this.pendingVolumes[k];
    const bars = Array.from({ length: 10 }, (_, i) => `<i class="${i < Math.round(v * 10) ? 'on' : ''}" data-vol="${k}" data-level="${(i + 1) / 10}"></i>`).join('');
    return this.sub(label, `<div class="s-vol"><button class="s-btn ${v === 0 ? 'sel' : ''}" data-vol="${k}" data-level="0"><span>${t('settings.mute', {}, l)}</span></button><div class="seg s-bars">${bars}</div><span class="s-pct num">${v === 0 ? '' : `${Math.round(v * 100)}%`}</span></div>`);
  }
}

/** A pad's name as text (it is the device's own). */
function escape(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
}
