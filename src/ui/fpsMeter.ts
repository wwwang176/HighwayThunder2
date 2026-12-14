import Stats from 'stats.js';

/**
 * The FPS meter: stats.js's FPS panel alone, drawn once a second. (stats.js itself drew its MS panel every
 * frame, hidden or not: ~0.7 ms a frame on a slow PC.)
 */
export class FpsMeter {
  readonly dom = document.createElement('div');
  private readonly panel = new Stats.Panel('FPS', '#0ff', '#002');
  private frames = 0;
  private since = performance.now();
  private hiddenNow = false;

  constructor() {
    this.dom.appendChild(this.panel.dom);
  }

  /** Call once a frame. */
  tick(): void {
    this.frames++;
    const now = performance.now();
    if (now > this.since + 1000) {
      this.panel.update((this.frames * 1000) / (now - this.since), 100);
      this.since = now;
      this.frames = 0;
    }
  }

  /** Hidden (the garage open) or shown: the page's style touched only when it changes. */
  set hidden(on: boolean) {
    if (on === this.hiddenNow) return;
    this.hiddenNow = on;
    this.dom.style.visibility = on ? 'hidden' : '';
  }
}
