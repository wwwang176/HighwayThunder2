import { Plan, PlanEgo, PLANNER, PreviousPlan } from './planner';
import type { PlanSource } from './plannerDriver';
import type { TrafficBox } from './sensors';

export interface PlanRequest {
  stamp: number;
  ego: PlanEgo;
  traffic: TrafficBox[];
  previous: PreviousPlan | null;
  settings: typeof PLANNER;
}

export interface PlanAnswer {
  stamp: number;
  plan: Plan;
}

/**
 * Web Workers every AI car's plans are worked out in, shared: a worker each (ten of them) took the cores the game's
 * own thread runs on. With 3, on the old-PC emulation: fps 47 -> 50, 1% low 17.5 -> 21.5, the plans of a car near the
 * player every 0.30 s at worst (0.26 a worker each); on a fast PC the same as a worker each.
 */
export const PLAN_WORKERS = 3;

/** A car whose wish for a plan is older than this (ms; frames on a slow PC 50 ms apart) has stopped asking. */
const WISH_KEPT = 200;

interface Job {
  worker: Worker;
  source: WorkerPlanSource | null;
}

/**
 * The shared workers. A free one goes to the car nearest the player (`focus`) among those waiting for a plan: the
 * cars it can see first; a car that has to wait asks again with where it is then.
 */
export class PlanPool {
  /** Where along the road the player is (s): who is planned first. */
  focus = 0;
  private jobs: Job[] = [];
  /** Cars that asked for a plan and got no worker: when last, and how far from the player. */
  private readonly wishes = new Map<WorkerPlanSource, { at: number; far: number }>();

  constructor(private readonly size: number) {}

  /** A car may send its request now: a worker is free and no nearer car is waiting for one. */
  mayAsk(source: WorkerPlanSource, s: number): boolean {
    this.start();
    const now = performance.now();
    const far = Math.abs(s - this.focus);
    let free = 0;
    for (const j of this.jobs) if (!j.source) free++;
    let nearer = 0;
    for (const [o, w] of this.wishes) {
      if (now - w.at > WISH_KEPT) this.wishes.delete(o);
      else if (o !== source && w.far < far) nearer++;
    }
    if (free > nearer) return true;
    this.wishes.set(source, { at: now, far });
    return false;
  }

  send(source: WorkerPlanSource, msg: PlanRequest): void {
    this.wishes.delete(source);
    const job = this.jobs.find((j) => !j.source)!;
    job.source = source;
    job.worker.postMessage(msg);
  }

  /** A car gone: its wish dropped (a worker on its plan stays taken till the answer is in: thrown away then). */
  forget(source: WorkerPlanSource): void {
    this.wishes.delete(source);
  }

  private start(): void {
    if (this.jobs.length) return;
    for (let i = 0; i < this.size; i++) {
      const job: Job = { worker: new Worker(new URL('./planWorker.ts', import.meta.url), { type: 'module' }), source: null };
      job.worker.onmessage = (e: MessageEvent<PlanAnswer>) => {
        const s = job.source;
        job.source = null;
        s?.answered(e.data);
      };
      job.worker.onerror = (e) => {
        const s = job.source;
        job.source = null;
        s?.answered(null);
        console.error('AI 規劃 worker 出錯：', e.message);
      };
      this.jobs.push(job);
    }
  }
}

/** The game's pool (its workers started at the first request). */
export const PLAN_POOL = new PlanPool(PLAN_WORKERS);

/** A car's plans worked out in the shared workers (PLAN_POOL), so a plan (10-30 ms) never holds up a frame. */
export class WorkerPlanSource implements PlanSource {
  private waiting = false;
  private gone = false;
  private answer: PlanAnswer | null = null;
  /** Where the car was when it last asked (its place in the queue while it waits). */
  private s = 0;

  constructor(private readonly pool: PlanPool = PLAN_POOL) {}

  /** A request is out, or no worker is free for it yet. */
  get busy(): boolean {
    return this.waiting || !this.pool.mayAsk(this, this.s);
  }

  request(stamp: number, ego: PlanEgo, traffic: TrafficBox[], previous: PreviousPlan | null): void {
    this.waiting = true;
    this.s = ego.s;
    this.pool.send(this, { stamp, ego, traffic, previous, settings: { ...PLANNER } });
  }

  /** The pool's answer to this car's request (null: the worker failed). */
  answered(a: PlanAnswer | null): void {
    this.waiting = false;
    if (a && !this.gone) this.answer = a;
  }

  dispose(): void {
    this.gone = true;
    this.pool.forget(this);
  }

  take(): PlanAnswer | null {
    const a = this.answer;
    this.answer = null;
    return a;
  }
}
