// Procedural ship whistle & air horn synthesizer with 5 Great Lakes vessel timbres,
// COLREGs salute sequencer, and pooled 8-voice 3D speed-of-sound propagation.

import type { VesselSnapshot } from '@shipsim/sim-core/shared/types';
import { clamp } from '@shipsim/sim-core/sim/core/math';

type HornClass = 'laker_1000ft' | 'laker_steam' | 'laker_mid' | 'tug_workboat' | 'patrol_craft' | 'small_airhorn';
export type SaluteId = 'master_1l_2s' | 'bridge_3l_2s' | 'danger_5s';

interface HornProfile {
  freqsHz: readonly number[];
  waveform: OscillatorType;
  subWaveform: OscillatorType;
  lpfHz: number;
  steamMix: number;
  attackS: number;
  releaseS: number;
  baseGain: number;
}

const HORN_PROFILES: Record<HornClass, HornProfile> = {
  laker_1000ft: {
    freqsHz: [65.4, 82.4, 98.0],
    waveform: 'sawtooth',
    subWaveform: 'triangle',
    lpfHz: 680,
    steamMix: 0.08,
    attackS: 0.09,
    releaseS: 0.24,
    baseGain: 0.42,
  },
  laker_steam: {
    freqsHz: [110.0, 138.6, 164.8],
    waveform: 'sawtooth',
    subWaveform: 'sine',
    lpfHz: 1120,
    steamMix: 0.34,
    attackS: 0.11,
    releaseS: 0.28,
    baseGain: 0.4,
  },
  laker_mid: {
    freqsHz: [92.5, 116.5, 138.6],
    waveform: 'sawtooth',
    subWaveform: 'triangle',
    lpfHz: 880,
    steamMix: 0.14,
    attackS: 0.08,
    releaseS: 0.2,
    baseGain: 0.38,
  },
  tug_workboat: {
    freqsHz: [146.8, 185.0, 220.0],
    waveform: 'sawtooth',
    subWaveform: 'square',
    lpfHz: 1450,
    steamMix: 0.06,
    attackS: 0.04,
    releaseS: 0.12,
    baseGain: 0.34,
  },
  patrol_craft: {
    freqsHz: [246.9, 311.1],
    waveform: 'sawtooth',
    subWaveform: 'triangle',
    lpfHz: 2100,
    steamMix: 0.02,
    attackS: 0.025,
    releaseS: 0.09,
    baseGain: 0.26,
  },
  small_airhorn: {
    freqsHz: [440.0, 554.4],
    waveform: 'sawtooth',
    subWaveform: 'triangle',
    lpfHz: 2800,
    steamMix: 0.01,
    attackS: 0.015,
    releaseS: 0.06,
    baseGain: 0.24,
  },
};

const SALUTE_PATTERNS: Record<SaluteId, readonly (readonly [durS: number, on: boolean])[]> = {
  master_1l_2s: [
    [4.0, true],
    [0.75, false],
    [1.0, true],
    [0.65, false],
    [1.0, true],
  ],
  bridge_3l_2s: [
    [3.5, true],
    [0.7, false],
    [3.5, true],
    [0.7, false],
    [3.5, true],
    [0.85, false],
    [1.0, true],
    [0.6, false],
    [1.0, true],
  ],
  danger_5s: [
    [0.75, true],
    [0.45, false],
    [0.75, true],
    [0.45, false],
    [0.75, true],
    [0.45, false],
    [0.75, true],
    [0.45, false],
    [0.75, true],
  ],
};

function resolveHornClass(defId: string): HornClass {
  const id = defId.toLowerCase();
  if (id.includes('tregurtha') || id.includes('stclair')) return 'laker_1000ft';
  if (id.includes('fitzgerald') || id.includes('sykes') || id.includes('badger')) return 'laker_steam';
  if (id.includes('tug') || id.includes('silversides')) return 'tug_workboat';
  if (id.includes('ss-chad')) return 'small_airhorn';
  if (id.includes('mark-v') || id.includes('patrol')) return 'patrol_craft';
  return 'laker_mid';
}

interface HornVoice {
  vesselId: string | null;
  hornClass: HornClass;
  oscs: OscillatorNode[];
  subOsc: OscillatorNode;
  steamSrc: AudioBufferSourceNode | null;
  steamGain: GainNode;
  toneFilter: BiquadFilterNode;
  envGain: GainNode;
  panner: StereoPannerNode;
  active: boolean;
  lastDelayS: number;
  lastUsedMs: number;
}

const MAX_HORN_VOICES = 8;

export class HornSynthesizer {
  private readonly voices: HornVoice[] = [];
  private activeSalute: {
    steps: readonly (readonly [number, boolean])[];
    idx: number;
    remS: number;
  } | null = null;

  constructor(
    private readonly ctx: AudioContext,
    private readonly destination: AudioNode,
    private readonly whiteNoiseBuf: AudioBuffer,
  ) {
    for (let i = 0; i < MAX_HORN_VOICES; i++) {
      this.voices.push(this.createVoice());
    }
  }

  private createVoice(): HornVoice {
    const toneFilter = this.ctx.createBiquadFilter();
    toneFilter.type = 'lowpass';
    toneFilter.frequency.value = 900;
    toneFilter.Q.value = 1.4;

    const envGain = this.ctx.createGain();
    envGain.gain.value = 0;

    const panner = this.ctx.createStereoPanner();
    panner.pan.value = 0;

    toneFilter.connect(envGain);
    envGain.connect(panner);
    panner.connect(this.destination);

    const oscs: OscillatorNode[] = [];
    for (let k = 0; k < 3; k++) {
      const osc = this.ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.value = 110;
      const g = this.ctx.createGain();
      g.gain.value = k === 0 ? 0.45 : k === 1 ? 0.32 : 0.23;
      osc.connect(g);
      g.connect(toneFilter);
      osc.start();
      oscs.push(osc);
    }

    const subOsc = this.ctx.createOscillator();
    subOsc.type = 'triangle';
    subOsc.frequency.value = 55;
    const subG = this.ctx.createGain();
    subG.gain.value = 0.25;
    subOsc.connect(subG);
    subG.connect(toneFilter);
    subOsc.start();

    const steamGain = this.ctx.createGain();
    steamGain.gain.value = 0;
    const steamFilter = this.ctx.createBiquadFilter();
    steamFilter.type = 'bandpass';
    steamFilter.frequency.value = 1350;
    steamFilter.Q.value = 0.7;

    const steamSrc = this.ctx.createBufferSource();
    steamSrc.buffer = this.whiteNoiseBuf;
    steamSrc.loop = true;
    steamSrc.connect(steamFilter);
    steamFilter.connect(steamGain);
    steamGain.connect(envGain);
    steamSrc.start();

    return {
      vesselId: null,
      hornClass: 'laker_mid',
      oscs,
      subOsc,
      steamSrc,
      steamGain,
      toneFilter,
      envGain,
      panner,
      active: false,
      lastDelayS: 0,
      lastUsedMs: 0,
    };
  }

  triggerSalute(id: SaluteId): void {
    const steps = SALUTE_PATTERNS[id];
    if (!steps || steps.length === 0) return;
    this.activeSalute = {
      steps,
      idx: 0,
      remS: steps[0]![0],
    };
  }

  cancelSalute(): void {
    this.activeSalute = null;
  }

  get saluteHornActive(): boolean {
    if (!this.activeSalute) return false;
    return this.activeSalute.steps[this.activeSalute.idx]?.[1] ?? false;
  }

  stepSalute(dt: number): void {
    if (!this.activeSalute || dt <= 0) return;
    this.activeSalute.remS -= dt;
    while (this.activeSalute && this.activeSalute.remS <= 0) {
      this.activeSalute.idx += 1;
      if (this.activeSalute.idx >= this.activeSalute.steps.length) {
        this.activeSalute = null;
        break;
      }
      this.activeSalute.remS += this.activeSalute.steps[this.activeSalute.idx]![0];
    }
  }

  private configureVoiceProfile(voice: HornVoice, hornClass: HornClass): void {
    const p = HORN_PROFILES[hornClass];
    voice.hornClass = hornClass;
    const now = this.ctx.currentTime;
    for (let i = 0; i < voice.oscs.length; i++) {
      const f = p.freqsHz[i] ?? p.freqsHz[0]!;
      voice.oscs[i]!.type = p.waveform;
      voice.oscs[i]!.frequency.setValueAtTime(f * (1 + (i - 1) * 0.0025), now);
    }
    voice.subOsc.type = p.subWaveform;
    voice.subOsc.frequency.setValueAtTime(p.freqsHz[0]! * 0.5, now);
    voice.steamGain.gain.setTargetAtTime(p.steamMix, now, 0.04);
  }

  private acquireVoice(vesselId: string, hornClass: HornClass, nowMs: number): HornVoice {
    for (const v of this.voices) {
      if (v.vesselId === vesselId) {
        if (v.hornClass !== hornClass) this.configureVoiceProfile(v, hornClass);
        return v;
      }
    }
    let best = this.voices[0]!;
    for (const v of this.voices) {
      if (!v.vesselId) {
        best = v;
        break;
      }
      if (!v.active && (best.active || v.lastUsedMs < best.lastUsedMs)) {
        best = v;
      } else if (best.active && v.lastUsedMs < best.lastUsedMs) {
        best = v;
      }
    }
    best.vesselId = vesselId;
    best.active = false;
    best.lastDelayS = 0;
    this.configureVoiceProfile(best, hornClass);
    best.lastUsedMs = nowMs;
    return best;
  }

  updateVessels(
    vessels: readonly VesselSnapshot[],
    playerHornOverride: boolean,
    listenerEast: number,
    listenerNorth: number,
    listenerRightEast: number,
    listenerRightNorth: number,
    nowMs: number,
  ): void {
    const now = this.ctx.currentTime;
    const seenIds = new Set<string>();

    for (const v of vessels) {
      const isPlayer = v.id === 'player';
      const sounding = isPlayer ? Boolean(v.hornActive || playerHornOverride) : Boolean(v.hornActive);
      const dE = v.east - listenerEast;
      const dN = v.north - listenerNorth;
      const distM = isPlayer ? 0 : Math.hypot(dE, dN);

      if (!sounding || distM > 6500) {
        const existing = this.voices.find((vo) => vo.vesselId === v.id);
        if (existing && existing.active) {
          const p = HORN_PROFILES[existing.hornClass];
          existing.envGain.gain.setTargetAtTime(0, now + existing.lastDelayS, p.releaseS);
          existing.active = false;
        }
        continue;
      }

      seenIds.add(v.id);
      const hornClass = resolveHornClass(v.defId);
      const voice = this.acquireVoice(v.id, hornClass, nowMs);
      const p = HORN_PROFILES[hornClass];
      const delayS = isPlayer ? 0 : clamp(distM / 343, 0, 4.8);
      const atten = isPlayer
        ? p.baseGain
        : clamp(190 / (distM + 190), 0.012, 1.0) * Math.exp(-distM / 4200) * p.baseGain;
      const lpfDistHz = isPlayer ? p.lpfHz : Math.min(p.lpfHz, 320 + 7680 * Math.exp(-distM / 2100));
      const pan =
        distM > 1
          ? clamp((dE * listenerRightEast + dN * listenerRightNorth) / distM, -0.92, 0.92)
          : 0;

      if (!voice.active) {
        voice.active = true;
        voice.lastDelayS = delayS;
        voice.toneFilter.frequency.setValueAtTime(lpfDistHz, now);
        voice.panner.pan.setValueAtTime(pan, now);
        voice.envGain.gain.setTargetAtTime(atten, now + delayS, p.attackS);
      } else {
        voice.toneFilter.frequency.setTargetAtTime(lpfDistHz, now, 0.08);
        voice.panner.pan.setTargetAtTime(pan, now, 0.08);
        voice.envGain.gain.setTargetAtTime(atten, now, 0.08);
      }
      voice.lastUsedMs = nowMs;
    }

    for (const v of this.voices) {
      if (v.vesselId && !seenIds.has(v.vesselId) && v.active) {
        const p = HORN_PROFILES[v.hornClass];
        v.envGain.gain.setTargetAtTime(0, now + v.lastDelayS, p.releaseS);
        v.active = false;
      }
    }
  }

  dispose(): void {
    for (const v of this.voices) {
      for (const osc of v.oscs) {
        try {
          osc.stop();
        } catch {
          // Ignore already stopped oscillator during teardown.
        }
      }
      try {
        v.subOsc.stop();
        v.steamSrc?.stop();
      } catch {
        // Ignore already stopped source during teardown.
      }
    }
  }
}
