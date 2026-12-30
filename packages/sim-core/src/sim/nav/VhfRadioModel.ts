// Headless automated Great Lakes VHF marine radio model: Calling-In Points (CIP),
// bridge/lock/harbor calls, ARPA passing arrangements, weather advisories, and manual TX.
// Pure TypeScript with zero browser, timer, or rendering dependencies.

import { LAKE_LABELS } from '../../shared/constants';
import type { SimEvent } from '../../shared/events';
import type {
  HarborStateSnapshot,
  LockComplexSnapshot,
  LockPhase,
  VesselSnapshot,
  WorldSnapshot,
} from '../../shared/types';
import { FOOT, mToFt, msToKn, radToDeg } from '../../shared/units';
import { clamp } from '../core/math';
import type { Geo, LakeId } from '../world/Geo';
import { DEFAULT_BERTHS } from '../world/Ports';
import type { ArpaEvaluationResult, ArpaTargetMetrics } from './Arpa';
import { METERS_PER_NM } from './RoutePlanner';

export const VHF_CHANNELS = [16, 13, 14, 12, 10, 'WX'] as const;
export type VhfChannel = (typeof VHF_CHANNELS)[number];
export type VhfPriority = 'routine' | 'security' | 'urgent' | 'distress';
export type VhfCategory = 'security' | 'traffic' | 'lock' | 'port' | 'weather' | 'distress';

export interface VhfChannelInfo {
  channel: VhfChannel;
  label: string;
  freqMhz: string;
  desc: string;
}

export const VHF_CHANNEL_META: Record<VhfChannel, VhfChannelInfo> = {
  16: { channel: 16, label: 'CH 16', freqMhz: '156.800', desc: 'Distress / Calling' },
  13: { channel: 13, label: 'CH 13', freqMhz: '156.650', desc: 'Bridge-to-Bridge' },
  14: { channel: 14, label: 'CH 14', freqMhz: '156.700', desc: 'Locks / Seaway VTS' },
  12: { channel: 12, label: 'CH 12', freqMhz: '156.600', desc: 'Sarnia / Harbor VTS' },
  10: { channel: 10, label: 'CH 10', freqMhz: '156.500', desc: 'Lift Bridges / Commercial' },
  WX: { channel: 'WX', label: 'WX 1', freqMhz: '162.550', desc: 'NOAA Marine Weather' },
};

export interface VhfZoneSpec {
  id: string;
  lake: LakeId;
  name: string;
  station: string;
  channel: VhfChannel;
  lat: number;
  lon: number;
  radiusM: number;
  kind: 'cip' | 'bridge' | 'strait' | 'harbor';
}

export const GREAT_LAKES_VHF_ZONES: readonly VhfZoneSpec[] = [
  // Lake St. Clair & Detroit / St. Clair Rivers
  { id: 'sc-fighting-island', lake: 'stclair', name: 'Fighting Island', station: 'Sarnia Traffic', channel: 12, lat: 42.215, lon: -83.131, radiusM: 1600, kind: 'cip' },
  { id: 'sc-ambassador', lake: 'stclair', name: 'Ambassador Bridge', station: 'Sarnia Traffic', channel: 13, lat: 42.3119, lon: -83.074, radiusM: 1200, kind: 'bridge' },
  { id: 'sc-windmill-pt', lake: 'stclair', name: 'Windmill Point / Peche Island', station: 'Sarnia Traffic', channel: 12, lat: 42.3543, lon: -82.9319, radiusM: 1500, kind: 'cip' },
  { id: 'sc-cutoff', lake: 'stclair', name: 'St. Clair Cutoff', station: 'Sarnia Traffic', channel: 12, lat: 42.5251, lon: -82.6616, radiusM: 1800, kind: 'cip' },
  { id: 'sc-blue-water', lake: 'stclair', name: 'Blue Water Bridge', station: 'Sarnia Traffic', channel: 12, lat: 42.9988, lon: -82.4235, radiusM: 1500, kind: 'bridge' },
  // Soo Locks
  { id: 'soo-west', lake: 'soo', name: 'Soo Locks West Approach', station: 'Soo Control', channel: 14, lat: 46.5031, lon: -84.3572, radiusM: 1200, kind: 'cip' },
  { id: 'soo-east', lake: 'soo', name: 'Soo Locks East Approach', station: 'Soo Control', channel: 14, lat: 46.5021, lon: -84.3408, radiusM: 1200, kind: 'cip' },
  // Lake Superior
  { id: 'sup-duluth-lift', lake: 'superior', name: 'Duluth Aerial Lift Bridge', station: 'Duluth Lift Bridge', channel: 10, lat: 46.779, lon: -92.0929, radiusM: 1600, kind: 'bridge' },
  { id: 'sup-two-harbors', lake: 'superior', name: 'Two Harbors Breakwater', station: 'Two Harbors Traffic', channel: 13, lat: 47.01, lon: -91.665, radiusM: 1500, kind: 'harbor' },
  { id: 'sup-marquette', lake: 'superior', name: 'Marquette Presque Isle', station: 'Marquette Traffic', channel: 13, lat: 46.579, lon: -87.365, radiusM: 1500, kind: 'harbor' },
  { id: 'sup-whitefish', lake: 'superior', name: 'Whitefish Bay Approach', station: 'Soo Control', channel: 14, lat: 46.723, lon: -84.874, radiusM: 2200, kind: 'cip' },
  // Lake Huron
  { id: 'hur-detour', lake: 'huron', name: 'DeTour Reef Light', station: 'Soo Control', channel: 14, lat: 45.95, lon: -83.88, radiusM: 2200, kind: 'cip' },
  { id: 'hur-straits', lake: 'huron', name: 'Straits of Mackinac', station: 'Straits Security', channel: 13, lat: 45.816, lon: -84.728, radiusM: 2500, kind: 'strait' },
  { id: 'hur-fort-gratiot', lake: 'huron', name: 'Fort Gratiot / Lake Huron Cut', station: 'Sarnia Traffic', channel: 12, lat: 43.066, lon: -82.376, radiusM: 1800, kind: 'cip' },
  // Lake Michigan
  { id: 'mic-straits', lake: 'michigan', name: 'Straits of Mackinac', station: 'Straits Security', channel: 13, lat: 45.816, lon: -84.728, radiusM: 2500, kind: 'strait' },
  { id: 'mic-chicago-lock', lake: 'michigan', name: 'Chicago Harbor Lock', station: 'Chicago Lockmaster', channel: 14, lat: 41.8885, lon: -87.604, radiusM: 1300, kind: 'cip' },
  { id: 'mic-calumet', lake: 'michigan', name: 'Calumet River Entrance', station: 'Calumet Traffic', channel: 13, lat: 41.76, lon: -87.48, radiusM: 1600, kind: 'harbor' },
  { id: 'mic-ludington', lake: 'michigan', name: 'Ludington Pierheads', station: 'Ludington Harbor', channel: 13, lat: 43.949, lon: -86.452, radiusM: 1500, kind: 'harbor' },
  { id: 'mic-milwaukee', lake: 'michigan', name: 'Milwaukee Outer Harbor', station: 'Milwaukee Traffic', channel: 13, lat: 43.02, lon: -87.84, radiusM: 1600, kind: 'harbor' },
  // Lake Erie
  { id: 'eri-detroit-light', lake: 'erie', name: 'Detroit River Light', station: 'Sarnia Traffic', channel: 12, lat: 41.946, lon: -83.118, radiusM: 2000, kind: 'cip' },
  { id: 'eri-maumee', lake: 'erie', name: 'Maumee Bay Channel', station: 'Toledo Traffic', channel: 13, lat: 41.695, lon: -83.466, radiusM: 1600, kind: 'harbor' },
  { id: 'eri-cleveland', lake: 'erie', name: 'Cleveland Pierheads', station: 'Cleveland Traffic', channel: 13, lat: 41.54, lon: -81.72, radiusM: 1600, kind: 'harbor' },
  { id: 'eri-buffalo', lake: 'erie', name: 'Buffalo Breakwater', station: 'Buffalo Traffic', channel: 13, lat: 42.849, lon: -78.919, radiusM: 1600, kind: 'harbor' },
  { id: 'eri-port-colborne', lake: 'erie', name: 'Port Colborne Approach', station: 'Seaway Welland', channel: 14, lat: 42.852, lon: -79.256, radiusM: 1800, kind: 'cip' },
  // Welland Canal
  { id: 'wel-lock1', lake: 'welland', name: 'Port Weller Lock 1', station: 'Seaway Welland', channel: 14, lat: 43.222, lon: -79.214, radiusM: 1100, kind: 'cip' },
  { id: 'wel-thorold', lake: 'welland', name: 'Thorold Flight Locks 4-6', station: 'Seaway Welland', channel: 14, lat: 43.1445, lon: -79.1922, radiusM: 1100, kind: 'cip' },
  { id: 'wel-bridge11', lake: 'welland', name: 'Allanburg Bridge 11', station: 'Seaway Welland', channel: 14, lat: 43.0772, lon: -79.2102, radiusM: 1000, kind: 'bridge' },
  { id: 'wel-lock8', lake: 'welland', name: 'Port Colborne Guard Lock 8', station: 'Seaway Welland', channel: 14, lat: 42.888, lon: -79.2485, radiusM: 1100, kind: 'cip' },
  // Lake Ontario
  { id: 'ont-port-weller', lake: 'ontario', name: 'Port Weller CIP 15', station: 'Seaway Welland', channel: 14, lat: 43.27, lon: -79.22, radiusM: 2000, kind: 'cip' },
  { id: 'ont-toronto', lake: 'ontario', name: 'Toronto Harbor', station: 'Toronto Harbour', channel: 13, lat: 43.6, lon: -79.32, radiusM: 1800, kind: 'harbor' },
  { id: 'ont-kingston', lake: 'ontario', name: 'Kingston / Cape Vincent', station: 'Seaway Clayton', channel: 14, lat: 44.153, lon: -76.534, radiusM: 2000, kind: 'cip' },
];

export interface VhfMessage {
  id: number;
  simTime: number;
  channel: VhfChannel;
  sender: string;
  recipient: string;
  text: string;
  category: VhfCategory;
  priority: VhfPriority;
  fromSelf: boolean;
}

export interface VhfUpdateInput {
  lake: LakeId;
  vesselName: string;
  world: WorldSnapshot;
  player: VesselSnapshot;
  arpa: ArpaEvaluationResult;
  geo: Geo;
  realDt: number;
  tabVisible: boolean;
}

export interface VhfSnapshot {
  activeChannel: VhfChannel;
  dualWatch: boolean;
  squelchMuted: boolean;
  messages: readonly VhfMessage[];
  unreadCount: number;
  hasUrgentUnread: boolean;
  rxActive: boolean;
  txActive: boolean;
  activeRxLabel: string;
  nearestZoneName: string | null;
  nearestZoneDistNm: number | null;
  lastMessageId: number;
}

export const EMPTY_VHF_SNAPSHOT: VhfSnapshot = {
  activeChannel: 13,
  dualWatch: true,
  squelchMuted: false,
  messages: [],
  unreadCount: 0,
  hasUrgentUnread: false,
  rxActive: false,
  txActive: false,
  activeRxLabel: '',
  nearestZoneName: null,
  nearestZoneDistNm: null,
  lastMessageId: 0,
};

interface PendingReply {
  delayRealS: number;
  channel: VhfChannel;
  sender: string;
  recipient: string;
  text: string;
  category: VhfCategory;
  priority: VhfPriority;
  fromSelf?: boolean;
}

interface CachedContext {
  lake: LakeId;
  vesselName: string;
  simTime: number;
  headingDeg: number;
  speedKn: number;
  windKn: number;
  windFromDeg: number;
  hsM: number;
  waterLevelM: number;
  visibilityM: number | null;
  nearestZone: VhfZoneSpec | null;
  nearestZoneDistNm: number | null;
  arpaTargets: readonly ArpaTargetMetrics[];
  locks?: LockComplexSnapshot;
  harbor?: HarborStateSnapshot;
}

const CARDINAL_BOUND = [
  'northbound',
  'northeastbound',
  'eastbound',
  'southeastbound',
  'southbound',
  'southwestbound',
  'westbound',
  'northwestbound',
] as const;

export function defaultVhfChannelForLake(lake: LakeId): VhfChannel {
  if (lake === 'stclair') return 12;
  if (lake === 'soo' || lake === 'welland') return 14;
  return 13;
}

export function formatBoundDirection(lake: LakeId, headingDeg: number): string {
  const h = ((headingDeg % 360) + 360) % 360;
  if (lake === 'stclair') return h >= 315 || h <= 135 ? 'upbound' : 'downbound';
  if (lake === 'soo') return h >= 180 ? 'upbound' : 'downbound';
  if (lake === 'welland') return h >= 90 && h <= 270 ? 'upbound' : 'downbound';
  const idx = Math.round(h / 45) % 8;
  return CARDINAL_BOUND[idx]!;
}

function lockStationName(locks: LockComplexSnapshot): string {
  if (locks.complexId === 'soo') return 'Soo Control';
  if (locks.complexId === 'welland') return 'Seaway Welland';
  return 'Chicago Lockmaster';
}

function padHdg(deg: number): string {
  return String(Math.round(((deg % 360) + 360) % 360) % 360).padStart(3, '0');
}

export class VhfRadioModel {
  readonly maxMessages = 40;

  private activeChannel: VhfChannel = 13;
  private dualWatch = true;
  private squelchMuted = false;
  private messages: VhfMessage[] = [];
  private unreadCount = 0;
  private hasUrgentUnread = false;
  private nextMsgId = 1;
  private lastMessageId = 0;
  private rxTimerS = 0;
  private txTimerS = 0;
  private activeRxLabel = '';
  private tabVisible = false;
  private pendingReplies: PendingReply[] = [];

  private zoneCooldownSim = new Map<string, number>();
  private insideZones = new Set<string>();
  private trafficCooldownSim = new Map<string, number>();
  private berthApproachCooldownSim = new Map<string, number>();
  private lockApproachAnnounced = false;
  private lockFitWarnedId: string | null = null;
  private prevLockId: string | null = null;
  private prevLockPhase: LockPhase | null = null;
  private prevLockMoored = false;
  private prevGrounded = false;
  private lastFogAdvisorySim = -Infinity;
  private lastGaleAdvisorySim = -Infinity;
  private lastWxBroadcastSim = -Infinity;
  private evalAccumS = 0.5;
  private lastContext: CachedContext | null = null;
  private nearestZoneName: string | null = null;
  private nearestZoneDistNm: number | null = null;

  setChannel(ch: VhfChannel): void {
    this.activeChannel = ch;
    if (
      ch === 'WX' &&
      this.lastContext &&
      this.lastContext.simTime - this.lastWxBroadcastSim >= 30
    ) {
      this.requestWeatherBroadcast();
    }
  }

  getActiveChannel(): VhfChannel {
    return this.activeChannel;
  }

  toggleDualWatch(): boolean {
    this.dualWatch = !this.dualWatch;
    return this.dualWatch;
  }

  toggleSquelchMute(): boolean {
    this.squelchMuted = !this.squelchMuted;
    return this.squelchMuted;
  }

  isSquelchMuted(): boolean {
    return this.squelchMuted;
  }

  markRead(): void {
    this.unreadCount = 0;
    this.hasUrgentUnread = false;
  }

  clearLog(): void {
    this.messages = [];
    this.unreadCount = 0;
    this.hasUrgentUnread = false;
    this.rxTimerS = 0;
    this.txTimerS = 0;
    this.activeRxLabel = '';
  }

  reset(lake: LakeId): void {
    this.clearLog();
    this.pendingReplies = [];
    this.zoneCooldownSim.clear();
    this.insideZones.clear();
    this.trafficCooldownSim.clear();
    this.berthApproachCooldownSim.clear();
    this.lockApproachAnnounced = false;
    this.lockFitWarnedId = null;
    this.prevLockId = null;
    this.prevLockPhase = null;
    this.prevLockMoored = false;
    this.prevGrounded = false;
    this.lastFogAdvisorySim = -Infinity;
    this.lastGaleAdvisorySim = -Infinity;
    this.lastWxBroadcastSim = -Infinity;
    this.evalAccumS = 0.5;
    this.lastContext = null;
    this.nearestZoneName = null;
    this.nearestZoneDistNm = null;
    this.activeChannel = defaultVhfChannelForLake(lake);
  }

  onLakeTransition(lake: LakeId): void {
    if (this.dualWatch) {
      this.activeChannel = defaultVhfChannelForLake(lake);
    }
    this.zoneCooldownSim.clear();
    this.insideZones.clear();
    this.trafficCooldownSim.clear();
    this.berthApproachCooldownSim.clear();
    this.lockApproachAnnounced = false;
    this.lockFitWarnedId = null;
    this.prevLockId = null;
    this.prevLockPhase = null;
    this.prevLockMoored = false;
    this.evalAccumS = 0.5;
    this.nearestZoneName = null;
    this.nearestZoneDistNm = null;
  }

  onSimEvent(ev: SimEvent, simTime: number, vesselName: string): VhfMessage | null {
    if (ev.type === 'berth_moored') {
      return this.pushMessage({
        simTime,
        channel: 13,
        sender: `${ev.berthName} Dockmaster`,
        recipient: vesselName,
        text: `Lines fast noted at ${ev.berthName}. Touchdown ${ev.touchSpeedKn.toFixed(2)} kn, heading error ${Math.abs(ev.headingErrDeg).toFixed(1)} deg. Welcome ashore.`,
        category: 'port',
        priority: 'routine',
        fromSelf: false,
      });
    }
    if (ev.type === 'berth_lines_parted') {
      const berthName = DEFAULT_BERTHS.find((b) => b.id === ev.berthId)?.berthName ?? ev.berthId;
      return this.pushMessage({
        simTime,
        channel: 13,
        sender: `${berthName} Dockmaster`,
        recipient: vesselName,
        text: `Warning — mooring lines parted at ${berthName} (${Math.round(ev.peakLoadRatio * 100)}% load). All stations stand clear.`,
        category: 'port',
        priority: 'urgent',
        fromSelf: false,
      });
    }
    if (ev.type === 'cargo_transfer_completed') {
      const verb = ev.direction === 'load' ? 'Loading' : 'Discharge';
      return this.pushMessage({
        simTime,
        channel: 13,
        sender: 'Dockmaster',
        recipient: vesselName,
        text: `${verb} complete: ${Math.round(ev.tonnes).toLocaleString()} t ${ev.commodityId}. Final draft ${mToFt(ev.finalDraftM).toFixed(1)} ft.`,
        category: 'port',
        priority: 'routine',
        fromSelf: false,
      });
    }
    return null;
  }

  transmitSecurityCall(): VhfMessage | null {
    const ctx = this.lastContext;
    if (!ctx) return null;
    const bound = formatBoundDirection(ctx.lake, ctx.headingDeg);
    const place =
      ctx.nearestZone && ctx.nearestZoneDistNm !== null && ctx.nearestZoneDistNm <= 5
        ? ctx.nearestZone.name
        : LAKE_LABELS[ctx.lake];
    const msg = this.pushMessage({
      simTime: ctx.simTime,
      channel: 13,
      sender: ctx.vesselName,
      recipient: 'All Stations',
      text: `SÉCURITÉ, SÉCURITÉ. ${ctx.vesselName} ${bound} approaching ${place}, course ${padHdg(ctx.headingDeg)}°, ${ctx.speedKn.toFixed(1)} kn. Any concerned traffic please come back on 13.`,
      category: 'security',
      priority: 'security',
      fromSelf: true,
    });
    if (ctx.nearestZone && ctx.nearestZoneDistNm !== null && ctx.nearestZoneDistNm <= 5) {
      const nearby = ctx.arpaTargets.filter((t) => t.rangeNm <= 3).length;
      const trafficNote =
        nearby > 0
          ? `${nearby} tracked target${nearby === 1 ? '' : 's'} within 3 NM.`
          : 'No opposing traffic reported.';
      this.pendingReplies.push({
        delayRealS: 2.0,
        channel: 13,
        sender: ctx.nearestZone.station,
        recipient: ctx.vesselName,
        text: `Roger ${ctx.vesselName}, copies your ${bound} call at ${place}. ${trafficNote}`,
        category: 'security',
        priority: 'routine',
      });
    }
    return msg;
  }

  transmitPassingArrangement(): VhfMessage | null {
    const ctx = this.lastContext;
    if (!ctx) return null;
    const closing = ctx.arpaTargets.find((t) => t.closing && t.rangeNm <= 4);
    const target = closing ?? ctx.arpaTargets.find((t) => t.rangeNm <= 4);
    if (target) {
      const whistle = target.relBearingDeg < 0 ? 'two whistles (starboard-to-starboard)' : 'one whistle (port-to-port)';
      const msg = this.pushMessage({
        simTime: ctx.simTime,
        channel: 13,
        sender: ctx.vesselName,
        recipient: target.label,
        text: `${target.label}, this is ${ctx.vesselName} at ${target.rangeNm.toFixed(1)} NM. Propose passing ${whistle}, CPA ${target.cpaNm.toFixed(2)} NM.`,
        category: 'traffic',
        priority: 'routine',
        fromSelf: true,
      });
      this.pendingReplies.push({
        delayRealS: 2.0,
        channel: 13,
        sender: target.label,
        recipient: ctx.vesselName,
        text: `${ctx.vesselName}, copy ${target.label}. Agreed on ${whistle}. See you shortly.`,
        category: 'traffic',
        priority: 'routine',
      });
      return msg;
    }
    return this.pushMessage({
      simTime: ctx.simTime,
      channel: 13,
      sender: ctx.vesselName,
      recipient: 'All Ships',
      text: `All traffic on Channel 13, ${ctx.vesselName} checking for any passing traffic near ${ctx.nearestZone?.name ?? LAKE_LABELS[ctx.lake]}.`,
      category: 'traffic',
      priority: 'routine',
      fromSelf: true,
    });
  }

  transmitLockOrPortHail(): VhfMessage | null {
    const ctx = this.lastContext;
    if (!ctx) return null;
    const locks = ctx.locks;
    if (locks?.clearance && locks.clearance.distToLockM <= 3000) {
      const station = lockStationName(locks);
      const active = locks.locks.find((l) => l.id === locks.activeLockId);
      const msg = this.pushMessage({
        simTime: ctx.simTime,
        channel: 14,
        sender: ctx.vesselName,
        recipient: station,
        text: `${station}, ${ctx.vesselName} requesting lockage status for ${active?.name ?? 'chamber'}, ${Math.round(locks.clearance.distToLockM)} m off.`,
        category: 'lock',
        priority: 'routine',
        fromSelf: true,
      });
      const replyText = !locks.clearance.fits
        ? `${ctx.vesselName}, negative clearance for ${active?.name ?? 'chamber'}: ${locks.clearance.fitReason ?? 'exceeds chamber limits'}.`
        : `${ctx.vesselName}, ${active?.name ?? 'chamber'} is ${active?.phase.replace('_', ' ') ?? 'standing by'}. Signals W:${active?.westSignal.toUpperCase() ?? '-'} / E:${active?.eastSignal.toUpperCase() ?? '-'}.`;
      this.pendingReplies.push({
        delayRealS: 1.8,
        channel: 14,
        sender: station,
        recipient: ctx.vesselName,
        text: replyText,
        category: 'lock',
        priority: locks.clearance.fits ? 'routine' : 'urgent',
      });
      return msg;
    }
    const harbor = ctx.harbor?.clearance;
    if (harbor && harbor.distToBerthM <= 3000) {
      const dock = `${harbor.berthName} Dockmaster`;
      const msg = this.pushMessage({
        simTime: ctx.simTime,
        channel: 13,
        sender: ctx.vesselName,
        recipient: dock,
        text: `${dock}, ${ctx.vesselName} checking berth status, ${Math.round(harbor.distToBerthM)} m out.`,
        category: 'port',
        priority: 'routine',
        fromSelf: true,
      });
      const replyText = harbor.isMoored
        ? `Confirming ${ctx.vesselName} moored fast at ${harbor.berthName}.`
        : harbor.occupiedByName
          ? `${harbor.berthName} is occupied by ${harbor.occupiedByName}. Stand off and await clearance.`
          : !harbor.fits
            ? `Unable to berth at ${harbor.berthName}: ${harbor.fitReason ?? 'vessel exceeds berth spec'}.`
            : `${harbor.berthName} slip is clear and ready for lines. Approach at dead slow.`;
      this.pendingReplies.push({
        delayRealS: 1.8,
        channel: 13,
        sender: dock,
        recipient: ctx.vesselName,
        text: replyText,
        category: 'port',
        priority: harbor.fits && !harbor.occupiedByName ? 'routine' : 'security',
      });
      return msg;
    }
    const station = ctx.nearestZone?.station ?? 'Coast Guard Traffic';
    const ch = defaultVhfChannelForLake(ctx.lake);
    const msg = this.pushMessage({
      simTime: ctx.simTime,
      channel: ch,
      sender: ctx.vesselName,
      recipient: station,
      text: `${station}, ${ctx.vesselName} radio check on ${VHF_CHANNEL_META[ch].label}.`,
      category: 'security',
      priority: 'routine',
      fromSelf: true,
    });
    this.pendingReplies.push({
      delayRealS: 1.8,
      channel: ch,
      sender: station,
      recipient: ctx.vesselName,
      text: `${ctx.vesselName}, reading you loud and clear on ${VHF_CHANNEL_META[ch].label}. Standing by.`,
      category: 'security',
      priority: 'routine',
    });
    return msg;
  }

  requestWeatherBroadcast(): VhfMessage | null {
    const ctx = this.lastContext;
    if (!ctx) return null;
    this.lastWxBroadcastSim = ctx.simTime;
    const visText =
      ctx.visibilityM === null
        ? 'good'
        : ctx.visibilityM < 1000
          ? `${Math.round(ctx.visibilityM)} m (dense fog)`
          : `${(ctx.visibilityM / METERS_PER_NM).toFixed(1)} NM`;
    const wlFt = ctx.waterLevelM / FOOT;
    const wlText =
      Math.abs(wlFt) < 0.05 ? 'datum (LWD)' : `${wlFt >= 0 ? '+' : ''}${wlFt.toFixed(1)} ft LWD`;
    return this.pushMessage(
      {
        simTime: ctx.simTime,
        channel: 'WX',
        sender: 'NOAA Weather Radio',
        recipient: 'All Mariners',
        text: `${LAKE_LABELS[ctx.lake]} marine forecast: winds ${padHdg(ctx.windFromDeg)}° at ${Math.round(ctx.windKn)} kn, seas ${mToFt(ctx.hsM).toFixed(1)} ft, visibility ${visText}, water level ${wlText}.`,
        category: 'weather',
        priority: ctx.windKn >= 34 || ctx.hsM >= 3.2 || (ctx.visibilityM !== null && ctx.visibilityM < 1000) ? 'security' : 'routine',
        fromSelf: false,
      },
      true,
    );
  }

  update(input: VhfUpdateInput): VhfSnapshot {
    const dt = clamp(Number.isFinite(input.realDt) ? input.realDt : 0, 0, 0.5);
    this.tabVisible = input.tabVisible;
    if (this.tabVisible) {
      this.markRead();
    }

    this.rxTimerS = Math.max(0, this.rxTimerS - dt);
    this.txTimerS = Math.max(0, this.txTimerS - dt);
    if (this.rxTimerS <= 0) this.activeRxLabel = '';

    const simTime = input.world.simTime;
    if (!input.world.paused && this.pendingReplies.length > 0) {
      const remaining: PendingReply[] = [];
      for (const r of this.pendingReplies) {
        r.delayRealS -= dt;
        if (r.delayRealS <= 0) {
          this.pushMessage({
            simTime,
            channel: r.channel,
            sender: r.sender,
            recipient: r.recipient,
            text: r.text,
            category: r.category,
            priority: r.priority,
            fromSelf: Boolean(r.fromSelf),
          });
        } else {
          remaining.push(r);
        }
      }
      this.pendingReplies = remaining;
    }

    // Track nearest Great Lakes VHF zone on current lake
    let nearestZone: VhfZoneSpec | null = null;
    let nearestDistM = Infinity;
    for (const z of GREAT_LAKES_VHF_ZONES) {
      if (z.lake !== input.lake) continue;
      const [ze, zn] = input.geo.toLocal({ lat: z.lat, lon: z.lon });
      const d = Math.hypot(ze - input.player.east, zn - input.player.north);
      if (d < nearestDistM) {
        nearestDistM = d;
        nearestZone = z;
      }
    }
    this.nearestZoneName = nearestZone?.name ?? null;
    this.nearestZoneDistNm = nearestZone ? nearestDistM / METERS_PER_NM : null;

    const headingDeg = ((radToDeg(input.player.heading) % 360) + 360) % 360;
    const speedKn = msToKn(input.player.sog);
    this.lastContext = {
      lake: input.lake,
      vesselName: input.vesselName,
      simTime,
      headingDeg,
      speedKn,
      windKn: input.world.windKn,
      windFromDeg: input.world.windFromDeg,
      hsM: input.world.hsM,
      waterLevelM: input.world.waterLevelM,
      visibilityM: input.world.atmosphere?.visibilityM ?? null,
      nearestZone,
      nearestZoneDistNm: this.nearestZoneDistNm,
      arpaTargets: input.arpa.targets,
      locks: input.world.locks,
      harbor: input.world.harbor,
    };

    this.evalAccumS += dt;
    if (this.evalAccumS >= 0.5) {
      this.evalAccumS = 0;
      this.evaluateAutomatedCalls(input, simTime, headingDeg, speedKn);
    }

    return {
      activeChannel: this.activeChannel,
      dualWatch: this.dualWatch,
      squelchMuted: this.squelchMuted,
      messages: this.messages.slice(),
      unreadCount: this.unreadCount,
      hasUrgentUnread: this.hasUrgentUnread,
      rxActive: this.rxTimerS > 0,
      txActive: this.txTimerS > 0,
      activeRxLabel: this.activeRxLabel,
      nearestZoneName: this.nearestZoneName,
      nearestZoneDistNm: this.nearestZoneDistNm,
      lastMessageId: this.lastMessageId,
    };
  }

  private evaluateAutomatedCalls(
    input: VhfUpdateInput,
    simTime: number,
    headingDeg: number,
    speedKn: number,
  ): void {
    const { lake, vesselName, world, player, arpa, geo } = input;
    const bound = formatBoundDirection(lake, headingDeg);

    // 1. CIP / Bridge Security Calls
    for (const z of GREAT_LAKES_VHF_ZONES) {
      if (z.lake !== lake) continue;
      const [ze, zn] = geo.toLocal({ lat: z.lat, lon: z.lon });
      const distM = Math.hypot(ze - player.east, zn - player.north);
      if (distM > z.radiusM * 1.45) {
        this.insideZones.delete(z.id);
        continue;
      }
      if (distM <= z.radiusM && !this.insideZones.has(z.id) && player.sog >= 0.8) {
        const lastSim = this.zoneCooldownSim.get(z.id) ?? -Infinity;
        if (simTime - lastSim >= 360) {
          this.insideZones.add(z.id);
          this.zoneCooldownSim.set(z.id, simTime);
          this.pushMessage({
            simTime,
            channel: z.channel,
            sender: vesselName,
            recipient: `${z.station} / All`,
            text: `SÉCURITÉ. ${vesselName} ${bound} approaching ${z.name}, heading ${padHdg(headingDeg)}°, ${speedKn.toFixed(1)} kn.`,
            category: 'security',
            priority: 'security',
            fromSelf: true,
          });
          const nearCount = arpa.targets.filter((t) => t.rangeNm <= 3).length;
          const trafficTxt =
            nearCount > 0
              ? `Advisory: ${nearCount} vessel${nearCount === 1 ? '' : 's'} tracked within 3 NM.`
              : 'Channel clear of reported opposing traffic.';
          this.pendingReplies.push({
            delayRealS: 2.2,
            channel: z.channel,
            sender: z.station,
            recipient: vesselName,
            text: `${vesselName}, copy ${bound} at ${z.name}. ${trafficTxt}`,
            category: 'security',
            priority: 'routine',
          });
        }
      }
    }

    // 2. Lock Control Transitions
    const locks = world.locks;
    if (locks) {
      const station = lockStationName(locks);
      const clr = locks.clearance;
      const active = locks.locks.find((l) => l.id === locks.activeLockId);
      if (clr && clr.distToLockM > 1400) {
        this.lockApproachAnnounced = false;
      }
      if (clr && active && clr.distToLockM <= 950 && player.sog >= 0.5 && !this.lockApproachAnnounced) {
        this.lockApproachAnnounced = true;
        this.pushMessage({
          simTime,
          channel: 14,
          sender: vesselName,
          recipient: station,
          text: `${station}, ${vesselName} ${bound} approaching ${active.name}, ${Math.round(clr.distToLockM)} m off.`,
          category: 'lock',
          priority: 'routine',
          fromSelf: true,
        });
        this.pendingReplies.push({
          delayRealS: 2.0,
          channel: 14,
          sender: station,
          recipient: vesselName,
          text: `${vesselName}, proceed with caution for ${active.name}. Monitor chamber signal lights on Channel 14.`,
          category: 'lock',
          priority: 'routine',
        });
      }
      if (clr && active && !clr.fits && clr.distToLockM <= 700 && this.lockFitWarnedId !== active.id) {
        this.lockFitWarnedId = active.id;
        this.pushMessage({
          simTime,
          channel: 14,
          sender: station,
          recipient: vesselName,
          text: `HOLD ${vesselName} — unable to lock ${active.name}: ${clr.fitReason ?? 'vessel exceeds chamber limits'}.`,
          category: 'lock',
          priority: 'urgent',
          fromSelf: false,
        });
      }
      if (active) {
        if (this.prevLockId !== active.id) {
          this.prevLockId = active.id;
          this.prevLockPhase = active.phase;
          this.prevLockMoored = active.moored;
        } else {
          if (active.phase !== this.prevLockPhase) {
            if (active.phase === 'equalizing_entry') {
              this.pushMessage({
                simTime,
                channel: 14,
                sender: station,
                recipient: vesselName,
                text: `${active.name} equalizing for your entry. Hold outside approach wall.`,
                category: 'lock',
                priority: 'routine',
                fromSelf: false,
              });
            } else if (active.phase === 'ready_enter') {
              this.pushMessage({
                simTime,
                channel: 14,
                sender: station,
                recipient: vesselName,
                text: `${active.name} gates open, green signal. You are cleared to enter slowly.`,
                category: 'lock',
                priority: 'routine',
                fromSelf: false,
              });
            } else if (active.phase === 'ready_exit') {
              this.pushMessage({
                simTime,
                channel: 14,
                sender: station,
                recipient: vesselName,
                text: `${active.name} exit gates open, green signal. Cast off when ready.`,
                category: 'lock',
                priority: 'routine',
                fromSelf: false,
              });
            }
            this.prevLockPhase = active.phase;
          }
          if (active.moored && !this.prevLockMoored) {
            this.pushMessage({
              simTime,
              channel: 14,
              sender: station,
              recipient: vesselName,
              text: `${vesselName} lines fast inside ${active.name}. Closing gates and beginning transfer.`,
              category: 'lock',
              priority: 'routine',
              fromSelf: false,
            });
          }
          this.prevLockMoored = active.moored;
        }
      }
    }

    // 3. ARPA Traffic Passing Arrangements
    for (const t of arpa.targets) {
      const qualifies =
        t.closing &&
        t.rangeNm <= 2.5 &&
        (t.threat === 'danger' || (t.threat === 'caution' && t.rangeNm <= 1.8));
      if (!qualifies) continue;
      const last = this.trafficCooldownSim.get(t.id) ?? -Infinity;
      if (simTime - last < 300) continue;
      this.trafficCooldownSim.set(t.id, simTime);
      const whistle = t.relBearingDeg < 0 ? 'two whistles, starboard-to-starboard' : 'one whistle, port-to-port';
      this.pushMessage({
        simTime,
        channel: 13,
        sender: t.label,
        recipient: vesselName,
        text: `${vesselName}, this is ${t.label} at ${t.rangeNm.toFixed(1)} NM. How about ${whistle}? CPA ${t.cpaNm.toFixed(2)} NM.`,
        category: 'traffic',
        priority: t.threat === 'danger' ? 'security' : 'routine',
        fromSelf: false,
      });
      this.pendingReplies.push({
        delayRealS: 2.0,
        channel: 13,
        sender: vesselName,
        recipient: t.label,
        text: `${t.label}, copy ${vesselName}. Agreed ${whistle}.`,
        category: 'traffic',
        priority: 'routine',
        fromSelf: true,
      });
      break;
    }

    // 4. Harbor Berth Approach
    const hClr = world.harbor?.clearance;
    if (hClr && !hClr.isMoored && hClr.distToBerthM <= 650 && player.sog >= 0.4) {
      const last = this.berthApproachCooldownSim.get(hClr.berthId) ?? -Infinity;
      if (simTime - last >= 360) {
        this.berthApproachCooldownSim.set(hClr.berthId, simTime);
        this.pushMessage({
          simTime,
          channel: 13,
          sender: `${hClr.berthName} Dockmaster`,
          recipient: vesselName,
          text: `${vesselName}, slip at ${hClr.berthName} is ${hClr.occupiedByName ? `occupied by ${hClr.occupiedByName}` : 'clear for approach'}. Standing by on Channel 13.`,
          category: 'port',
          priority: hClr.occupiedByName ? 'security' : 'routine',
          fromSelf: false,
        });
      }
    }

    // 5. Grounding Pan-Pan & Weather Advisories
    if (player.damage.isGrounded && !this.prevGrounded) {
      this.pushMessage({
        simTime,
        channel: 16,
        sender: vesselName,
        recipient: 'USCG / All Stations',
        text: `PAN-PAN, PAN-PAN. ${vesselName} reports grounding in ${LAKE_LABELS[lake]}. Position ${player.lat.toFixed(4)}°N ${Math.abs(player.lon).toFixed(4)}°W. Requesting standby.`,
        category: 'distress',
        priority: 'distress',
        fromSelf: true,
      });
      this.pendingReplies.push({
        delayRealS: 2.4,
        channel: 16,
        sender: 'USCG Sector',
        recipient: vesselName,
        text: `${vesselName}, this is USCG Sector. Copy your Pan-Pan grounding report. Monitor Channel 16 and advise hull status.`,
        category: 'distress',
        priority: 'urgent',
      });
    }
    this.prevGrounded = player.damage.isGrounded;

    const visM = world.atmosphere?.visibilityM ?? Infinity;
    if (visM < 1000 && simTime >= 3.0 && simTime - this.lastFogAdvisorySim >= 900) {
      this.lastFogAdvisorySim = simTime;
      this.pushMessage({
        simTime,
        channel: 16,
        sender: 'USCG Sector',
        recipient: 'All Mariners',
        text: `SÉCURITÉ. Dense fog advisory on ${LAKE_LABELS[lake]}: visibility ${Math.round(visM)} m. Sound fog signals and maintain radar watch per Rule 19.`,
        category: 'weather',
        priority: 'security',
        fromSelf: false,
      });
    }

    if ((world.windKn >= 34 || world.hsM >= 3.2) && simTime >= 3.0 && simTime - this.lastGaleAdvisorySim >= 900) {
      this.lastGaleAdvisorySim = simTime;
      this.pushMessage({
        simTime,
        channel: 16,
        sender: 'USCG Marine Weather',
        recipient: 'All Mariners',
        text: `GALE WARNING for ${LAKE_LABELS[lake]}: winds ${padHdg(world.windFromDeg)}° at ${Math.round(world.windKn)} kn, seas building ${mToFt(world.hsM).toFixed(1)} ft. Mariners seek shelter.`,
        category: 'weather',
        priority: 'urgent',
        fromSelf: false,
      });
    }
  }

  private canReceive(
    channel: VhfChannel,
    fromSelf: boolean,
    forceReceive: boolean,
  ): boolean {
    if (fromSelf || forceReceive) return true;
    if (this.dualWatch) {
      return channel !== 'WX' || this.activeChannel === 'WX';
    }
    return channel === this.activeChannel;
  }

  private pushMessage(
    entry: Omit<VhfMessage, 'id'>,
    forceReceive = false,
  ): VhfMessage | null {
    if (!this.canReceive(entry.channel, entry.fromSelf, forceReceive)) {
      return null;
    }
    const msg: VhfMessage = {
      id: this.nextMsgId++,
      ...entry,
    };
    this.messages.push(msg);
    if (this.messages.length > this.maxMessages) {
      this.messages.splice(0, this.messages.length - this.maxMessages);
    }
    this.lastMessageId = msg.id;

    if (msg.fromSelf) {
      this.txTimerS = 1.6;
    } else {
      this.rxTimerS = 2.0;
      this.activeRxLabel = msg.sender;
      if (!this.tabVisible) {
        this.unreadCount++;
        if (msg.priority === 'urgent' || msg.priority === 'distress') {
          this.hasUrgentUnread = true;
        }
      }
    }
    return msg;
  }
}
