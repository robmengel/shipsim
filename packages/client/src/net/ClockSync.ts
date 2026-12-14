// 8-sample min-RTT NTP clock synchronization filter for 0x03/0x14 ping/pong frames.
// Smoothly slews estimated server simulation time to avoid discontinuities.

export interface ClockSample {
  rttMs: number;
  offsetS: number;
  receivedAtMs: number;
}

const MAX_SAMPLES = 8;
// Maximum slew rate in seconds of offset adjustment per second of wall-clock time.
const MAX_SLEW_RATE_S_PER_S = 0.05;
// If offset error exceeds this threshold (e.g. initial connect or server reset), snap immediately.
const SNAP_THRESHOLD_S = 2.0;

export class ClockSync {
  private readonly samples: ClockSample[] = [];
  private targetOffsetS = 0;
  private currentOffsetS = 0;
  private lastSlewMs = 0;
  private synced = false;

  /**
   * Record a 0x14 S2C_CLOCK_PONG response.
   * @param clientSendMs Timestamp passed in 0x03 C2S_CLOCK_PING (e.g. performance.now()).
   * @param serverSimTimeS Server simulation time in seconds from the pong frame.
   * @param clientRecvMs Local timestamp when pong was received (defaults to performance.now()).
   */
  recordPong(
    clientSendMs: number,
    serverSimTimeS: number,
    clientRecvMs: number = performance.now(),
  ): void {
    const rttMs = Math.max(0, clientRecvMs - clientSendMs);
    const oneWayS = rttMs / 2000;
    const offsetS = serverSimTimeS + oneWayS - clientRecvMs / 1000;

    this.samples.push({ rttMs, offsetS, receivedAtMs: clientRecvMs });
    if (this.samples.length > MAX_SAMPLES) {
      this.samples.shift();
    }

    // Min-RTT NTP filter: select the sample with the lowest round-trip time.
    let best = this.samples[0]!;
    for (let i = 1; i < this.samples.length; i++) {
      if (this.samples[i]!.rttMs < best.rttMs) {
        best = this.samples[i]!;
      }
    }
    this.targetOffsetS = best.offsetS;

    if (!this.synced) {
      this.currentOffsetS = this.targetOffsetS;
      this.lastSlewMs = clientRecvMs;
      this.synced = true;
    } else if (Math.abs(this.targetOffsetS - this.currentOffsetS) > SNAP_THRESHOLD_S) {
      this.currentOffsetS = this.targetOffsetS;
      this.lastSlewMs = clientRecvMs;
    }
  }

  /**
   * Returns the smoothly slewed estimated server simulation time in seconds.
   */
  getEstServerSimTime(nowMs: number = performance.now()): number {
    if (!this.synced) return 0;

    const dtS = Math.max(0, (nowMs - this.lastSlewMs) / 1000);
    this.lastSlewMs = nowMs;

    const diff = this.targetOffsetS - this.currentOffsetS;
    if (diff !== 0 && dtS > 0) {
      const maxStep = MAX_SLEW_RATE_S_PER_S * dtS;
      if (Math.abs(diff) <= maxStep) {
        this.currentOffsetS = this.targetOffsetS;
      } else {
        this.currentOffsetS += Math.sign(diff) * maxStep;
      }
    }

    return nowMs / 1000 + this.currentOffsetS;
  }

  /**
   * Returns the minimum RTT (ms) across the current sample window, or 0 if unsynced.
   */
  getMinRttMs(): number {
    if (this.samples.length === 0) return 0;
    let min = this.samples[0]!.rttMs;
    for (let i = 1; i < this.samples.length; i++) {
      if (this.samples[i]!.rttMs < min) min = this.samples[i]!.rttMs;
    }
    return min;
  }

  isSynced(): boolean {
    return this.synced;
  }

  getSampleCount(): number {
    return this.samples.length;
  }

  reset(): void {
    this.samples.length = 0;
    this.targetOffsetS = 0;
    this.currentOffsetS = 0;
    this.lastSlewMs = 0;
    this.synced = false;
  }
}
