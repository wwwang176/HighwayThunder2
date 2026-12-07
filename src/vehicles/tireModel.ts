/**
 * Tyre + wheel model for the player car.
 *
 * Each step the wheel first tries to stay in grip: we compute the longitudinal
 * force that keeps the tyre rolling at ground speed (given drive/brake torque) and
 * the cornering force from the slip-angle curve. If their combination fits inside
 * the friction circle (muPeak * Fz) the tyre grips. Otherwise it slides: the
 * requested force is scaled down to the smaller sliding friction circle
 * (muSlide * Fz) and the wheel spins up or locks according to the torque balance.
 * That gives wheelspin on launch, lock-up under hard braking, and the loss of
 * cornering grip that turns either into a slide or a tail-out oversteer.
 */

export interface TireParams {
  muPeak: number; // static / peak friction coefficient
  muSlide: number; // kinetic friction once sliding
  slipAnglePeak: number; // rad, cornering force peaks here
  rollingResistance: number; // fraction of Fz
  regripSpeed: number; // m/s of slip below which a sliding tyre grips again
  slipFalloff?: number; // m/s: how fast sliding friction drops from peak towards muSlide
  /**
   * Camber (the player's tuning): grip times `latGrip` cornering and `longGrip` driving / braking straight, in
   * between by how the tyre is loaded (unset: 1, as it was).
   */
  latGrip?: number;
  longGrip?: number;
}

/**
 * Camber's grip for a tyre pushed (fx, fy): longGrip (times the wheel's own `longScale`) straight on, latGrip
 * sideways, between by their shares.
 */
export function camberGrip(fx: number, fy: number, t: TireParams, longScale = 1): number {
  const lat = t.latGrip ?? 1, lon = (t.longGrip ?? 1) * longScale;
  if (lat === 1 && lon === 1) return 1;
  const ax = Math.abs(fx), ay = Math.abs(fy);
  return ax + ay > 0 ? (lon * ax + lat * ay) / (ax + ay) : 1;
}

export const DEFAULT_TIRE: TireParams = {
  muPeak: 1.15,
  muSlide: 0.85,
  slipAnglePeak: 0.12,
  rollingResistance: 0.012,
  regripSpeed: 0.6,
};

export interface WheelIn {
  vx: number; // contact patch velocity along the wheel's heading (m/s)
  vy: number; // contact patch velocity sideways, + = to the wheel's right
  omega: number; // wheel angular velocity (rad/s), + = rolling forward
  Fz: number; // normal load (N)
  driveTorque: number; // N·m, + = forward
  brakeTorque: number; // N·m magnitude (always opposes rotation)
  R: number;
  I: number; // wheel + driveline inertia (kg·m²)
  dt: number;
  mEff: number; // mass this wheel carries (for the lateral no-overshoot cap)
  tire: TireParams;
  muScale?: number; // surface grip multiplier (grass < 1)
  /**
   * Braking and cornering each get the whole grip, not one friction circle (an arcade front tyre: under a
   * hard brake it still steers, even locked and skidding).
   */
  brakeApart?: boolean;
  /** This wheel's grip driving / braking straight, times (the brakes' balance shifting it front to rear). */
  longScale?: number;
  /**
   * Sliding, the tyre's friction straight against its slide (the tread's speed over the road), as a dragged tyre's:
   * a locked one (the handbrake's) holds sideways by sin(its slip angle) - little while it runs nearly straight, more
   * the further the tail swings out. Unset: the sliding force shared out as the gripping one would be.
   */
  dragged?: boolean;
  /**
   * In the air only (no load): the driveline dragging the wheel, off the throttle - an automatic's torque converter,
   * the engine let back to idle - its spin wound down by `torque` (N·m) to `floor` (rad/s, either way round), never
   * below it, never spun up to it. On the ground the tyre holds the wheel, and this does nothing.
   */
  freeDrag?: { torque: number; floor: number };
  /**
   * ABS (every racer's service brakes; not the handbrake's): the brake let off as far as the tyre needs to keep rolling
   * - braking at ABS.grip of what the tyre has left over its cornering force, never locked (one locked already: let
   * off till it rolls). Off at a crawl (ABS.from): there the brake holds the car as ever.
   */
  abs?: boolean;
}

export interface WheelOut {
  Fx: number; // + = forward
  Fy: number; // + = to the wheel's right
  omega: number;
  sliding: boolean;
  slip: number; // slip speed at the contact patch (m/s), for sound / marks
  /** The ABS let the brake off this step (WheelIn.abs): the tyre at its limit braking (its marks and smoke, faint). */
  abs?: boolean;
  /** The share of its grip it uses (0..1; sliding all of it, off the ground none): heard nearing its limit. */
  grip?: number;
}

/**
 * The ABS (WheelIn.abs): the share of the tyre's grip it brakes at (a real one cycles round the peak, a little short
 * of it - and kept off the edge, the tyre never tipped into a slide by the brake), and the rolling speed (m/s) it
 * works from.
 */
export const ABS = { grip: 0.95, from: 1.5 };

const DEFAULT_SLIP_FALLOFF = 8;

/**
 * Sliding friction vs. slip speed: a tyre sliding slowly keeps nearly peak grip,
 * a tyre spinning or skidding fast drops to muSlide. That is what keeps a burnout
 * going until the car catches up with its wheels.
 */
export function kineticMu(slipSpeed: number, t: TireParams): number {
  const v0 = t.slipFalloff ?? DEFAULT_SLIP_FALLOFF;
  return t.muSlide + (t.muPeak - t.muSlide) * Math.exp(-Math.abs(slipSpeed) / v0);
}

/**
 * Cornering friction coefficient vs |slip angle|: linear up to the peak, then a
 * gentle fall (real tyres keep ~90% of peak grip well past the peak slip angle)
 * down to the sliding level only at large angles.
 */
export function lateralCurve(alpha: number, t: TireParams): number {
  const a = Math.abs(alpha);
  if (a <= t.slipAnglePeak) return (t.muPeak * a) / t.slipAnglePeak;
  const plateau = Math.max(t.muSlide, t.muPeak * 0.9);
  const k = (a - t.slipAnglePeak) / t.slipAnglePeak;
  if (k <= 2) return t.muPeak + (plateau - t.muPeak) * (k / 2);
  return plateau + (t.muSlide - plateau) * Math.min(1, (k - 2) / 4);
}

/** Apply brake torque to a spinning wheel: it slows towards zero but never reverses. */
function applyBrake(omega: number, brakeTorque: number, I: number, dt: number): number {
  const d = (brakeTorque / I) * dt;
  if (Math.abs(omega) <= d) return 0;
  return omega - Math.sign(omega) * d;
}

export function solveWheel(w: WheelIn): WheelOut {
  const { R, I, dt, tire: t } = w;
  const mu = w.muScale ?? 1;

  if (w.Fz <= 0) {
    let free = applyBrake(w.omega + (w.driveTorque / I) * dt, w.brakeTorque, I, dt);
    const fd = w.freeDrag;
    if (fd && Math.abs(free) > fd.floor) free = Math.sign(free) * Math.max(fd.floor, Math.abs(free) - (fd.torque / I) * dt);
    return { Fx: 0, Fy: 0, omega: free, sliding: false, slip: 0, abs: false, grip: 0 };
  }

  // --- grip attempt -------------------------------------------------------
  const omegaRoll = w.vx / R;
  // Torque the ground must supply to hold the wheel at rolling speed this step.
  const inertial = (I * (omegaRoll - w.omega)) / dt;
  const reacted = w.driveTorque - inertial; // torque to be reacted by the tyre and brake
  const crawling = Math.abs(omegaRoll) < 0.5;
  // The force straight on the tyre must give to hold the wheel rolling, under `brake` N·m.
  const fxAt = (brake: number): number => {
    let x = reacted;
    if (crawling) {
      // Nearly stopped: the brake can hold either way.
      x = Math.sign(x) * Math.max(0, Math.abs(x) - brake);
    } else {
      x -= Math.sign(omegaRoll) * brake;
    }
    return x / R - Math.sign(w.vx) * t.rollingResistance * w.Fz;
  };

  const alpha = Math.atan2(w.vy, Math.max(Math.abs(w.vx), 0.5));
  const FyCurve = -Math.sign(w.vy) * lateralCurve(alpha, t) * mu * (t.latGrip ?? 1) * w.Fz;
  const FyStop = (-w.mEff * w.vy) / dt; // what would cancel the side motion this step
  const FyReq = Math.abs(FyCurve) < Math.abs(FyStop) ? FyCurve : FyStop;

  // Friction falls with LONGITUDINAL slip speed (wheelspin / lock-up). Sideways
  // overload is handled by the slip-angle curve, which falls off gently; using the
  // sideways speed here would make grip collapse the moment a fast corner hits
  // the limit, and the car would fishtail.
  const longSlip = Math.abs(w.omega * R - w.vx);
  const wasSliding = longSlip > t.regripSpeed;
  const camberAt = (fx: number): number => (w.brakeApart ? (t.longGrip ?? 1) * (w.longScale ?? 1) : camberGrip(fx, FyReq, t, w.longScale ?? 1));
  const limitAt = (fx: number): number => (wasSliding ? kineticMu(longSlip, t) : t.muPeak) * mu * camberAt(fx) * w.Fz;

  // The ABS: a wheel locked (slower than the road under it) let off till it rolls; a brake more than the tyre takes
  // straight on let off to ABS.grip of it (the most it may brake, found by halving) - and braking turning, the tyre
  // rolling on at ABS.grip of its friction circle, its grip shared between the two as they were asked for (a real
  // one's slip held at the peak: its cornering force goes with it - the more braked, the more its tail steps out).
  let brake = w.brakeTorque;
  let abs = false;
  if (w.abs && brake > 0 && Math.abs(w.vx) >= ABS.from) {
    if (wasSliding && Math.sign(w.vx) * (w.omega * R - w.vx) < 0) {
      brake = 0;
      abs = true;
    } else {
      const over = (b: number) => Math.abs(fxAt(b)) > ABS.grip * limitAt(fxAt(b));
      const capped = over(brake);
      if (capped) {
        abs = true;
        let lo = 0, hi = brake;
        for (let i = 0; i < 24; i++) {
          const mid = (lo + hi) / 2;
          if (over(mid)) hi = mid;
          else lo = mid;
        }
        brake = lo;
      }
      if (!w.brakeApart) {
        const fx = fxAt(brake);
        // (ABS.grip of it braking hard; a lighter brake the whole circle - a touch of it at the cornering limit costs
        // the cornering force only what it takes)
        const circle = (capped ? ABS.grip : 1) * limitAt(fx);
        const asked = Math.hypot(fx, FyReq);
        if (Math.hypot(fxAt(0), FyReq) > limitAt(fxAt(0))) {
          // (past its grip unbraked: the brake let off - it goes as it would)
          brake = 0;
          abs = true;
        } else if (asked > circle) {
          const k = circle / asked;
          return { Fx: fx * k, Fy: FyReq * k, omega: omegaRoll, sliding: false, slip: Math.abs(w.vy), abs: true, grip: circle / limitAt(fx) };
        }
      }
    }
  }

  const FxReq = fxAt(brake);
  const limit = limitAt(FxReq);
  // Braking apart: only the braking (or drive) force against the limit; the cornering force stays as the
  // slip-angle curve gives it (never above the peak grip).
  const req = w.brakeApart ? Math.abs(FxReq) : Math.hypot(FxReq, FyReq);

  if (req <= limit) {
    // (braking apart, its cornering force too: the larger of the two)
    const grip = limit > 0 ? Math.min(1, Math.max(req, Math.abs(FyReq)) / limit) : 0;
    return { Fx: FxReq, Fy: FyReq, omega: omegaRoll, sliding: false, slip: Math.abs(w.vy), abs, grip };
  }

  // --- sliding --------------------------------------------------------------
  const kinetic = kineticMu(longSlip, t) * mu * camberAt(FxReq) * w.Fz;
  let Fx: number, Fy: number;
  const slideX = w.vx - w.omega * R; // (the road under the tread, forward)
  const slide = Math.hypot(slideX, w.vy);
  if (w.dragged && slide > 1e-6) {
    Fx = (-kinetic * slideX) / slide;
    Fy = (-kinetic * w.vy) / slide;
    if (Math.abs(Fy) > Math.abs(FyStop)) Fy = FyStop; // (no more than stops its side motion)
  } else {
    const scale = Math.min(1, kinetic / req);
    Fx = FxReq * scale;
    Fy = w.brakeApart ? FyReq : FyReq * scale;
  }
  let omega = w.omega + ((w.driveTorque - Fx * R) / I) * dt;
  omega = applyBrake(omega, brake, I, dt);
  // A spinning or locked wheel that comes back to rolling speed must not
  // overshoot past it in one step; grip returns next step.
  const before = w.omega - omegaRoll;
  const after = omega - omegaRoll;
  if (Math.abs(before) * R > t.regripSpeed && Math.sign(before) !== Math.sign(after)) omega = omegaRoll;
  return { Fx, Fy, omega, sliding: true, slip: Math.hypot(omega * R - w.vx, w.vy), abs, grip: 1 };
}
