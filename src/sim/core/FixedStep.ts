// Accumulator-based fixed timestep with time compression.

export class FixedStep {
  private acc = 0;

  constructor(
    readonly dt: number,
    /** Safety cap so a stalled tab doesn't trigger a spiral of death. */
    readonly maxStepsPerAdvance = 2000,
  ) {}

  /** Advance by real elapsed seconds × timeScale, calling `step(dt)` zero or more times. */
  advance(realDt: number, timeScale: number, step: (dt: number) => void): number {
    this.acc += realDt * timeScale;
    let n = 0;
    while (this.acc >= this.dt && n < this.maxStepsPerAdvance) {
      step(this.dt);
      this.acc -= this.dt;
      n++;
    }
    if (n >= this.maxStepsPerAdvance) this.acc = 0; // drop backlog
    return n;
  }

  reset(): void {
    this.acc = 0;
  }
}
