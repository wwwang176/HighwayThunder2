/**
 * A truck's cabin rocking on its own springs over its chassis (drawn only: the physics is the whole tractor, its
 * springs as stiff as ever): braking, it dips its nose and dives past where it settles; once it stops (the brakes
 * let go) it rocks back past level and swings to rest; pulling away, it leans back. A damped spring about its front
 * mounts, driven by how hard the tractor slows (its acceleration along its nose).
 */
export const CABIN_SWAY = {
  /** Its swing (Hz): a cab's mounts', about 1 to 1.5. */
  hz: 1.3,
  /** Its damping (of critical): low, a cab rocks a time or two before it rests. */
  damping: 0.3,
  /** How far it settles nose down braking (degrees per m/s² of braking). */
  perDecel: 0.6, // (2026-12-01, user's call: twice the 0.3 first tried)
  /** Its most either way (degrees): a crash's jolt tips it to its stops, no further. */
  most: 10,
  /** The most of a jolt it feels (m/s²): far past any brakes. */
  jolt: 15,
};

export class CabinSway {
  /** Its pitch (rad), nose down +. */
  pitch = 0;
  private rate = 0;

  /** One step of `dt` s, the tractor accelerating `along` m/s² toward its nose (braking: negative). */
  update(dt: number, along: number): void {
    const c = CABIN_SWAY;
    const w = 2 * Math.PI * c.hz;
    const a = Math.max(-c.jolt, Math.min(c.jolt, along));
    const push = -a * ((c.perDecel * Math.PI) / 180) * w * w; // (settles at perDecel° a m/s²)
    this.rate += (push - w * w * this.pitch - 2 * c.damping * w * this.rate) * dt;
    this.pitch += this.rate * dt;
    const most = (c.most * Math.PI) / 180;
    if (Math.abs(this.pitch) > most) {
      this.pitch = Math.sign(this.pitch) * most;
      this.rate = 0; // (on its stops)
    }
  }

  /** Back level and still (put down afresh). */
  reset(): void {
    this.pitch = 0;
    this.rate = 0;
  }
}
