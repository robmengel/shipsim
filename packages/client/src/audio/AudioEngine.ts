// Procedural Web Audio engine: zero external audio assets, lazy gesture unlock,
// pre-allocated 2s noise buffers, bridge interior LPF, pause mute, and maritime acoustics.

import type { WorldSnapshot } from '@shipsim/sim-core/shared/types';
import { clamp } from '@shipsim/sim-core/sim/core/math';
import { KNOT } from '@shipsim/sim-core/shared/units';
import type { CameraMode } from '../render/camera/CameraRig';
import { HornSynthesizer, type SaluteId } from './HornSynthesizer';

const PREFS_STORAGE_KEY = 'shipsim.audio.v1';

interface AudioPrefs {
  muted: boolean;
  masterVolume: number;
}

export interface AudioUpdateInput {
  snap: WorldSnapshot | null;
  playerDefId: string;
  maxRpm: number;
  cameraMode: CameraMode;
  listenerEast: number;
  listenerNorth: number;
  listenerRightEast: number;
  listenerRightNorth: number;
  playerHornOverride: boolean;
  paused: boolean;
  nowMs: number;
  realDt: number;
}

function loadPrefs(): AudioPrefs {
  try {
    if (typeof localStorage === 'undefined') return { muted: false, masterVolume: 0.75 };
    const raw = localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) return { muted: false, masterVolume: 0.75 };
    const parsed = JSON.parse(raw) as Partial<AudioPrefs>;
    return {
      muted: Boolean(parsed.muted),
      masterVolume:
        typeof parsed.masterVolume === 'number' && Number.isFinite(parsed.masterVolume)
          ? clamp(parsed.masterVolume, 0, 1)
          : 0.75,
    };
  } catch {
    return { muted: false, masterVolume: 0.75 };
  }
}

function savePrefs(prefs: AudioPrefs): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(prefs));
    }
  } catch {
    // Ignore storage quota / private browsing errors.
  }
}

function buildNoiseBuffer(ctx: AudioContext, durationS: number, pink: boolean): AudioBuffer {
  const length = Math.max(1024, Math.floor(ctx.sampleRate * durationS));
  const buf = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buf.getChannelData(0);
  if (!pink) {
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buf;
  }
  // Paul Kellet's pink noise filter normalized safely into [-1, 1].
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  let b3 = 0;
  let b4 = 0;
  let b5 = 0;
  let b6 = 0;
  for (let i = 0; i < length; i++) {
    const w = Math.random() * 2 - 1;
    b0 = 0.99886 * b0 + w * 0.0555179;
    b1 = 0.99332 * b1 + w * 0.0750759;
    b2 = 0.96900 * b2 + w * 0.1538520;
    b3 = 0.86650 * b3 + w * 0.3104856;
    b4 = 0.55000 * b4 + w * 0.5329522;
    b5 = -0.7616 * b5 - w * 0.0168980;
    const sample = b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362;
    b6 = w * 0.115926;
    data[i] = clamp(sample * 0.14, -1, 1);
  }
  return buf;
}

export class AudioEngine {
  private prefs: AudioPrefs = loadPrefs();
  private ctx: AudioContext | null = null;
  private simMasterGain: GainNode | null = null;
  private userMasterGain: GainNode | null = null;
  private bridgeLpf: BiquadFilterNode | null = null;
  private whiteNoiseBuf: AudioBuffer | null = null;
  private pinkNoiseBuf: AudioBuffer | null = null;
  private horns: HornSynthesizer | null = null;

  // Continuous acoustic layers
  private propOsc1: OscillatorNode | null = null;
  private propOsc2: OscillatorNode | null = null;
  private propGain: GainNode | null = null;
  private bowGain: GainNode | null = null;
  private bowFilter: BiquadFilterNode | null = null;
  private windGain: GainNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private thrusterGain: GainNode | null = null;
  private lockGain: GainNode | null = null;
  private lockPanner: StereoPannerNode | null = null;
  private groanOsc: OscillatorNode | null = null;
  private groanGain: GainNode | null = null;
  private cargoGain: GainNode | null = null;
  private bridgeAmbGain: GainNode | null = null;

  private prevGrounded = false;
  private prevBroken = false;
  private hiddenMuted = typeof document !== 'undefined' ? document.hidden : false;
  private pendingSalute: SaluteId | null = null;

  constructor() {
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        this.hiddenMuted = document.hidden;
      });
    }
  }

  get muted(): boolean {
    return this.prefs.muted;
  }

  get masterVolume(): number {
    return this.prefs.masterVolume;
  }

  get saluteHornActive(): boolean {
    return this.horns?.saluteHornActive ?? false;
  }

  unlock(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }
    const Ctor =
      typeof window !== 'undefined'
        ? (window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext)
        : undefined;
    if (!Ctor) return;

    const ctx = new Ctor();
    this.ctx = ctx;

    const white = buildNoiseBuffer(ctx, 2.0, false);
    const pink = buildNoiseBuffer(ctx, 2.0, true);
    this.whiteNoiseBuf = white;
    this.pinkNoiseBuf = pink;

    const simMaster = ctx.createGain();
    simMaster.gain.value = 1;
    const bridgeLpf = ctx.createBiquadFilter();
    bridgeLpf.type = 'lowpass';
    bridgeLpf.frequency.value = 18000;
    bridgeLpf.Q.value = 0.7;

    const userMaster = ctx.createGain();
    userMaster.gain.value = this.prefs.muted ? 0 : this.prefs.masterVolume;

    simMaster.connect(bridgeLpf);
    bridgeLpf.connect(userMaster);
    userMaster.connect(ctx.destination);

    this.simMasterGain = simMaster;
    this.bridgeLpf = bridgeLpf;
    this.userMasterGain = userMaster;

    this.horns = new HornSynthesizer(ctx, simMaster, white);
    if (this.pendingSalute) {
      this.horns.triggerSalute(this.pendingSalute);
      this.pendingSalute = null;
    }

    // 1. Propulsion engine/shaft drone
    const propLpf = ctx.createBiquadFilter();
    propLpf.type = 'lowpass';
    propLpf.frequency.value = 260;
    const propGain = ctx.createGain();
    propGain.gain.value = 0;
    propLpf.connect(propGain);
    propGain.connect(simMaster);

    const pOsc1 = ctx.createOscillator();
    pOsc1.type = 'sawtooth';
    pOsc1.frequency.value = 36;
    const pOsc2 = ctx.createOscillator();
    pOsc2.type = 'triangle';
    pOsc2.frequency.value = 54;
    pOsc1.connect(propLpf);
    pOsc2.connect(propLpf);
    pOsc1.start();
    pOsc2.start();
    this.propOsc1 = pOsc1;
    this.propOsc2 = pOsc2;
    this.propGain = propGain;

    // 2. Bow wave & hull spray (pink noise)
    const bowFilter = ctx.createBiquadFilter();
    bowFilter.type = 'bandpass';
    bowFilter.frequency.value = 420;
    bowFilter.Q.value = 0.65;
    const bowGain = ctx.createGain();
    bowGain.gain.value = 0;
    const bowSrc = ctx.createBufferSource();
    bowSrc.buffer = pink;
    bowSrc.loop = true;
    bowSrc.connect(bowFilter);
    bowFilter.connect(bowGain);
    bowGain.connect(simMaster);
    bowSrc.start();
    this.bowFilter = bowFilter;
    this.bowGain = bowGain;

    // 3. Wind / rigging whistle
    const windFilter = ctx.createBiquadFilter();
    windFilter.type = 'bandpass';
    windFilter.frequency.value = 620;
    windFilter.Q.value = 1.6;
    const windGain = ctx.createGain();
    windGain.gain.value = 0;
    const windSrc = ctx.createBufferSource();
    windSrc.buffer = white;
    windSrc.loop = true;
    windSrc.connect(windFilter);
    windFilter.connect(windGain);
    windGain.connect(simMaster);
    windSrc.start();
    this.windFilter = windFilter;
    this.windGain = windGain;

    // 4. Bow thruster cavitation rumble
    const thrFilter = ctx.createBiquadFilter();
    thrFilter.type = 'bandpass';
    thrFilter.frequency.value = 180;
    thrFilter.Q.value = 1.2;
    const thrGain = ctx.createGain();
    thrGain.gain.value = 0;
    const thrSrc = ctx.createBufferSource();
    thrSrc.buffer = white;
    thrSrc.loop = true;
    thrSrc.connect(thrFilter);
    thrFilter.connect(thrGain);
    thrGain.connect(simMaster);
    thrSrc.start();
    this.thrusterGain = thrGain;

    // 5. 3D Lock filling/emptying culvert boil
    const lockFilter = ctx.createBiquadFilter();
    lockFilter.type = 'bandpass';
    lockFilter.frequency.value = 260;
    lockFilter.Q.value = 0.8;
    const lockGain = ctx.createGain();
    lockGain.gain.value = 0;
    const lockPanner = ctx.createStereoPanner();
    const lockSrc = ctx.createBufferSource();
    lockSrc.buffer = pink;
    lockSrc.loop = true;
    lockSrc.connect(lockFilter);
    lockFilter.connect(lockGain);
    lockGain.connect(lockPanner);
    lockPanner.connect(simMaster);
    lockSrc.start();
    this.lockGain = lockGain;
    this.lockPanner = lockPanner;

    // 6. Hull girder stress groan
    const groanOsc = ctx.createOscillator();
    groanOsc.type = 'sawtooth';
    groanOsc.frequency.value = 58;
    const groanLpf = ctx.createBiquadFilter();
    groanLpf.type = 'lowpass';
    groanLpf.frequency.value = 190;
    const groanGain = ctx.createGain();
    groanGain.gain.value = 0;
    groanOsc.connect(groanLpf);
    groanLpf.connect(groanGain);
    groanGain.connect(simMaster);
    groanOsc.start();
    this.groanOsc = groanOsc;
    this.groanGain = groanGain;

    // 7. Cargo chute/conveyor rumble
    const cargoLpf = ctx.createBiquadFilter();
    cargoLpf.type = 'bandpass';
    cargoLpf.frequency.value = 210;
    cargoLpf.Q.value = 1.1;
    const cargoGain = ctx.createGain();
    cargoGain.gain.value = 0;
    const cargoSrc = ctx.createBufferSource();
    cargoSrc.buffer = pink;
    cargoSrc.loop = true;
    cargoSrc.connect(cargoLpf);
    cargoLpf.connect(cargoGain);
    cargoGain.connect(simMaster);
    cargoSrc.start();
    this.cargoGain = cargoGain;

    // 8. Soft pilothouse cabin ambient hum (active in bridge camera)
    const ambFilter = ctx.createBiquadFilter();
    ambFilter.type = 'bandpass';
    ambFilter.frequency.value = 165;
    ambFilter.Q.value = 1.4;
    const ambGain = ctx.createGain();
    ambGain.gain.value = 0;
    const ambSrc = ctx.createBufferSource();
    ambSrc.buffer = pink;
    ambSrc.loop = true;
    ambSrc.connect(ambFilter);
    ambFilter.connect(ambGain);
    ambGain.connect(simMaster);
    ambSrc.start();
    this.bridgeAmbGain = ambGain;

    if (ctx.state === 'suspended') {
      void ctx.resume();
    }
  }

  setMuted(muted: boolean): void {
    this.prefs.muted = muted;
    savePrefs(this.prefs);
    if (this.ctx && this.userMasterGain) {
      this.userMasterGain.gain.setTargetAtTime(muted ? 0 : this.prefs.masterVolume, this.ctx.currentTime, 0.04);
    }
  }

  setMasterVolume(vol: number): void {
    this.prefs.masterVolume = clamp(vol, 0, 1);
    savePrefs(this.prefs);
    if (this.ctx && this.userMasterGain && !this.prefs.muted) {
      this.userMasterGain.gain.setTargetAtTime(this.prefs.masterVolume, this.ctx.currentTime, 0.04);
    }
  }

  triggerSalute(id: SaluteId): void {
    this.unlock();
    if (this.horns) {
      this.horns.triggerSalute(id);
    } else {
      this.pendingSalute = id;
    }
  }

  cancelSalute(): void {
    this.pendingSalute = null;
    this.horns?.cancelSalute();
  }

  triggerGroundingScrape(intensity = 0.8): void {
    if (!this.ctx || !this.simMasterGain || !this.pinkNoiseBuf) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.pinkNoiseBuf;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(420, now);
    filter.frequency.exponentialRampToValueAtTime(110, now + 0.9);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(clamp(intensity * 0.28, 0.08, 0.35), now + 0.04);
    g.gain.exponentialRampToValueAtTime(0.001, now + 1.05);
    src.connect(filter);
    filter.connect(g);
    g.connect(this.simMasterGain);
    src.start(now);
    src.stop(now + 1.1);
  }

  triggerBreakupSnap(): void {
    if (!this.ctx || !this.simMasterGain || !this.whiteNoiseBuf) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(135, now);
    osc.frequency.exponentialRampToValueAtTime(28, now + 0.65);
    const oscG = this.ctx.createGain();
    oscG.gain.setValueAtTime(0.4, now);
    oscG.gain.exponentialRampToValueAtTime(0.001, now + 0.75);
    osc.connect(oscG);
    oscG.connect(this.simMasterGain);
    osc.start(now);
    osc.stop(now + 0.8);

    const src = this.ctx.createBufferSource();
    src.buffer = this.whiteNoiseBuf;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 920;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.32, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.45);
    src.connect(bp);
    bp.connect(g);
    g.connect(this.simMasterGain);
    src.start(now);
    src.stop(now + 0.5);
  }

  triggerBerthTouch(touchSpeedMs = 0.2): void {
    if (!this.ctx || !this.simMasterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(92, now);
    osc.frequency.exponentialRampToValueAtTime(38, now + 0.22);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(clamp(0.1 + touchSpeedMs * 0.16, 0.08, 0.28), now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.25);
    osc.connect(g);
    g.connect(this.simMasterGain);
    osc.start(now);
    osc.stop(now + 0.28);
  }

  triggerMooringSnap(): void {
    if (!this.ctx || !this.simMasterGain || !this.whiteNoiseBuf) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.whiteNoiseBuf;
    const hp = this.ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 1100;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.3, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    src.connect(hp);
    hp.connect(g);
    g.connect(this.simMasterGain);
    src.start(now);
    src.stop(now + 0.25);
  }

  triggerTorpedoLaunch(isStern = false): void {
    if (!this.ctx || !this.simMasterGain) return;
    const now = this.ctx.currentTime;

    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(isStern ? 102 : 115, now);
    osc.frequency.exponentialRampToValueAtTime(40, now + 0.3);
    const oscG = this.ctx.createGain();
    oscG.gain.setValueAtTime(0.32, now);
    oscG.gain.exponentialRampToValueAtTime(0.001, now + 0.34);
    osc.connect(oscG);
    oscG.connect(this.simMasterGain);
    osc.start(now);
    osc.stop(now + 0.36);

    if (this.pinkNoiseBuf) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.pinkNoiseBuf;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(650, now);
      bp.frequency.exponentialRampToValueAtTime(310, now + 0.42);
      bp.Q.value = 1.0;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.24, now + 0.03);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.46);
      src.connect(bp);
      bp.connect(g);
      g.connect(this.simMasterGain);
      src.start(now);
      src.stop(now + 0.5);
    }
  }

  triggerTorpedoExplosion(distM: number, pan = 0, intensity = 1): void {
    if (!this.ctx || !this.simMasterGain) return;
    const now = this.ctx.currentTime;
    const att = clamp(240 / (Math.max(distM, 0) + 240), 0.04, 1) * clamp(intensity, 0.4, 1.2);
    const panner = this.ctx.createStereoPanner();
    panner.pan.value = clamp(pan, -0.92, 0.92);
    panner.connect(this.simMasterGain);

    // Layer 1: sharp transient crack
    if (this.whiteNoiseBuf) {
      const crack = this.ctx.createBufferSource();
      crack.buffer = this.whiteNoiseBuf;
      const hp = this.ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 950;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.42 * att, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
      crack.connect(hp);
      hp.connect(g);
      g.connect(panner);
      crack.start(now);
      crack.stop(now + 0.12);
    }

    // Layer 2: underwater pressure boom
    const boom = this.ctx.createOscillator();
    boom.type = 'sine';
    boom.frequency.setValueAtTime(62, now);
    boom.frequency.exponentialRampToValueAtTime(21, now + 1.32);
    const boomG = this.ctx.createGain();
    boomG.gain.setValueAtTime(0.62 * att, now);
    boomG.gain.exponentialRampToValueAtTime(0.001, now + 1.4);
    boom.connect(boomG);
    boomG.connect(panner);
    boom.start(now);
    boom.stop(now + 1.45);

    // Layer 3: tumbling water-column cascade roar
    if (this.pinkNoiseBuf) {
      const roar = this.ctx.createBufferSource();
      roar.buffer = this.pinkNoiseBuf;
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(420, now);
      lp.frequency.exponentialRampToValueAtTime(140, now + 2.4);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.38 * att, now + 0.08);
      g.gain.exponentialRampToValueAtTime(0.001, now + 2.55);
      roar.connect(lp);
      lp.connect(g);
      g.connect(panner);
      roar.start(now);
      roar.stop(now + 2.65);
    }
  }

  /** Maritime bridge ARPA CPA warning double-pip. */
  triggerRadarAlarm(): void {
    if (!this.ctx || !this.simMasterGain || this.hiddenMuted) return;
    const now = this.ctx.currentTime;
    for (const offset of [0, 0.145]) {
      const t0 = now + offset;
      const osc = this.ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(1380, t0);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(0.09, t0 + 0.012);
      g.gain.setValueAtTime(0.09, t0 + 0.068);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.09);
      osc.connect(g);
      g.connect(this.simMasterGain);
      osc.start(t0);
      osc.stop(t0 + 0.098);
    }
  }

  /** Bridge depth-sounder shoal/UKC alarm descending two-tone chime. */
  triggerShoalAlarm(): void {
    if (!this.ctx || !this.simMasterGain || this.hiddenMuted) return;
    const now = this.ctx.currentTime;
    const tones: readonly [number, number, number][] = [
      [0, 980, 0.11],
      [0.125, 740, 0.15],
    ];
    for (const [offset, freq, dur] of tones) {
      const t0 = now + offset;
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, t0);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(0.085, t0 + 0.014);
      g.gain.setValueAtTime(0.085, t0 + dur - 0.035);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      osc.connect(g);
      g.connect(this.simMasterGain);
      osc.start(t0);
      osc.stop(t0 + dur + 0.01);
    }
  }

  /** Procedural marine VHF radio squelch burst and DSC/roger cue. */
  triggerVhfSquelch(
    priority: 'routine' | 'security' | 'urgent' | 'distress',
    fromSelf: boolean,
  ): void {
    if (!this.ctx || !this.simMasterGain || !this.whiteNoiseBuf || this.hiddenMuted) return;
    const now = this.ctx.currentTime;

    const src = this.ctx.createBufferSource();
    src.buffer = this.whiteNoiseBuf;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1450;
    bp.Q.value = 2.6;
    const ng = this.ctx.createGain();
    ng.gain.setValueAtTime(0.0001, now);
    ng.gain.linearRampToValueAtTime(0.042, now + 0.008);
    ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.065);
    src.connect(bp);
    bp.connect(ng);
    ng.connect(this.simMasterGain);
    src.start(now);
    src.stop(now + 0.072);

    const scheduleTone = (offset: number, freq: number, dur: number, peak: number) => {
      const t0 = now + offset;
      const osc = this.ctx!.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, t0);
      const g = this.ctx!.createGain();
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(peak, t0 + 0.008);
      g.gain.setValueAtTime(peak, Math.max(t0 + 0.012, t0 + dur - 0.014));
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      osc.connect(g);
      g.connect(this.simMasterGain!);
      osc.start(t0);
      osc.stop(t0 + dur + 0.008);
    };

    if (fromSelf) {
      scheduleTone(0.055, 1050, 0.045, 0.045);
    } else if (priority === 'security' || priority === 'urgent') {
      scheduleTone(0.05, 1300, 0.065, 0.055);
      scheduleTone(0.125, 1700, 0.065, 0.055);
    } else if (priority === 'distress') {
      scheduleTone(0.05, 1300, 0.08, 0.075);
      scheduleTone(0.14, 2100, 0.08, 0.075);
      scheduleTone(0.23, 1300, 0.08, 0.075);
      scheduleTone(0.32, 2100, 0.08, 0.075);
    }
  }

  /** Soft pilothouse windshield wiper blade swish across wet glass. */
  triggerWiperSwish(wetness: number): void {
    if (!this.ctx || !this.simMasterGain || !this.whiteNoiseBuf || this.hiddenMuted) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.whiteNoiseBuf;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(920, now);
    bp.frequency.exponentialRampToValueAtTime(520, now + 0.13);
    bp.Q.value = 1.8;
    const g = this.ctx.createGain();
    const peak = 0.028 * clamp(wetness, 0.25, 1);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(peak, now + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.14);
    src.connect(bp);
    bp.connect(g);
    g.connect(this.simMasterGain);
    src.start(now);
    src.stop(now + 0.15);
  }

  /** Tactile mechanical click for 3D telegraph detents and pilothouse toggle switches. */
  triggerBridgeDetentClick(kind: 'telegraph' | 'switch'): void {
    if (!this.ctx || !this.simMasterGain || this.hiddenMuted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = kind === 'telegraph' ? 'triangle' : 'square';
    const f0 = kind === 'telegraph' ? 440 : 1280;
    const f1 = kind === 'telegraph' ? 160 : 480;
    osc.frequency.setValueAtTime(f0, now);
    osc.frequency.exponentialRampToValueAtTime(f1, now + 0.016);
    const g = this.ctx.createGain();
    const peak = kind === 'telegraph' ? 0.06 : 0.032;
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(peak, now + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.018);
    osc.connect(g);
    g.connect(this.simMasterGain);
    osc.start(now);
    osc.stop(now + 0.022);
  }

  update(u: AudioUpdateInput): void {
    this.horns?.stepSalute(u.realDt);

    if (!this.ctx || !this.simMasterGain || !this.bridgeLpf) return;
    const now = this.ctx.currentTime;
    const muteSim = u.paused || this.hiddenMuted || !u.snap;
    this.simMasterGain.gain.setTargetAtTime(muteSim ? 0 : 1, now, 0.06);
    this.bridgeLpf.frequency.setTargetAtTime(u.cameraMode === 'bridge' ? 1400 : 18000, now, 0.08);

    if (!u.snap) return;

    const player = u.snap.vessels.find((v) => v.id === 'player') ?? u.snap.vessels[0];
    if (!player) return;

    // Propulsion harmonics calibrated by vessel class
    const rpmAbs = player.rpm.reduce((acc, r) => acc + Math.abs(r), 0) / Math.max(1, player.rpm.length);
    const rpmFrac = clamp(rpmAbs / Math.max(40, u.maxRpm), 0, 1.15);
    const isPlaning = u.playerDefId.includes('mark-v');
    const isTug = u.playerDefId.includes('tug');
    const baseHz = isPlaning ? 74 : isTug ? 46 : 33;
    const pitchHz = baseHz * (0.85 + rpmFrac * 0.95);
    this.propOsc1?.frequency.setTargetAtTime(pitchHz, now, 0.1);
    this.propOsc2?.frequency.setTargetAtTime(pitchHz * 1.5, now, 0.1);
    this.propGain?.gain.setTargetAtTime(player.damage.isSunk ? 0 : 0.015 + rpmFrac * 0.095, now, 0.12);

    // Bow wave / spray / hull slap
    const sogKn = player.sog / KNOT;
    const waveMod = clamp(u.snap.hsM / 2.2, 0, 1);
    const bowLevel = player.damage.isSunk ? 0 : clamp((sogKn / 12) ** 1.35 * 0.11 + waveMod * 0.04, 0, 0.16);
    this.bowFilter?.frequency.setTargetAtTime(320 + sogKn * 32 + waveMod * 260, now, 0.12);
    this.bowGain?.gain.setTargetAtTime(bowLevel, now, 0.12);

    // Wind & rigging whistle
    const windLevel = clamp((u.snap.windKn / 50) ** 1.4 * 0.085, 0, 0.11);
    this.windFilter?.frequency.setTargetAtTime(420 + u.snap.windKn * 12, now, 0.15);
    this.windGain?.gain.setTargetAtTime(windLevel, now, 0.15);

    // Bow thruster cavitation
    const thr = Math.abs(player.thruster);
    this.thrusterGain?.gain.setTargetAtTime(thr > 0.04 && !player.damage.isSunk ? thr * 0.12 : 0, now, 0.06);

    // 3D Lock filling/emptying culvert boil
    const locks = u.snap.locks;
    let lockLevel = 0;
    let lockPan = 0;
    if (locks && locks.locks.some((l) => l.phase === 'equalizing_entry' || l.phase === 'transferring')) {
      const dE = locks.originEast - u.listenerEast;
      const dN = locks.originNorth - u.listenerNorth;
      const dist = Math.hypot(dE, dN);
      lockLevel = clamp(120 / (dist + 120), 0, 1) * 0.14;
      lockPan = dist > 1 ? clamp((dE * u.listenerRightEast + dN * u.listenerRightNorth) / dist, -0.9, 0.9) : 0;
    }
    this.lockGain?.gain.setTargetAtTime(lockLevel, now, 0.12);
    this.lockPanner?.pan.setTargetAtTime(lockPan, now, 0.1);

    // Structural girder stress groan
    const stress = player.damage.girderStress;
    const groanLevel = stress > 0.65 && !player.damage.isBroken ? clamp((stress - 0.65) * 0.24, 0, 0.12) : 0;
    this.groanOsc?.frequency.setTargetAtTime(52 + stress * 16 + Math.sin(u.nowMs * 0.004) * 3, now, 0.1);
    this.groanGain?.gain.setTargetAtTime(groanLevel, now, 0.12);

    // Cargo transfer conveyor/chute rumble
    const cargoActive =
      u.snap.cargo !== undefined && u.snap.cargo.transferMode !== 'idle' && !u.snap.cargo.pausedReason;
    this.cargoGain?.gain.setTargetAtTime(cargoActive ? 0.065 : 0, now, 0.15);

    // Soft pilothouse cabin ambient hum
    this.bridgeAmbGain?.gain.setTargetAtTime(
      u.cameraMode === 'bridge' && !player.damage.isSunk ? 0.022 : 0,
      now,
      0.1,
    );

    // Grounding & breakup state-edge transients
    if (player.damage.isGrounded && !this.prevGrounded) {
      this.triggerGroundingScrape(clamp(0.4 + player.sog * 0.2, 0.4, 1.0));
    }
    if (player.damage.isBroken && !this.prevBroken) {
      this.triggerBreakupSnap();
    }
    this.prevGrounded = player.damage.isGrounded;
    this.prevBroken = player.damage.isBroken;

    // All horns (player manual/salute + remote players + NPC passing whistles)
    this.horns?.updateVessels(
      u.snap.vessels,
      u.playerHornOverride,
      u.listenerEast,
      u.listenerNorth,
      u.listenerRightEast,
      u.listenerRightNorth,
      u.nowMs,
    );
  }

  dispose(): void {
    this.horns?.dispose();
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }
}
