// Deterministic seeded Great Lakes cargo contract generator & origin-berth ballast dispatch solver.

import type { SpawnSpec } from '../../shared/messages';
import { DEG } from '../../shared/units';
import { clamp } from '../core/math';
import { getVesselCargoSpec } from '../cargo/Commodities';
import { Geo, LAKE_ORIGINS, type LakeId } from '../world/Geo';
import {
  DEFAULT_BERTHS,
  type CommodityId,
  type PortBerthSpec,
} from '../world/Ports';
import {
  computeContractRatePerTonUsd,
  type CargoContractSpec,
  type ContractDraftTier,
} from './ContractTypes';

interface ContractTemplate {
  id: string;
  title: string;
  category: 'short' | 'long';
  commodityId: CommodityId;
  originBerthId: string;
  destBerthId: string;
  routeLakes: LakeId[];
  requiresLockage: ('soo' | 'chicago')[];
  distanceNm: number;
  draftTier: ContractDraftTier;
  targetDraftFactor: number;
  advisoryMinWaterFt: number;
}

const CONTRACT_TEMPLATES: readonly ContractTemplate[] = [
  // Short / Intra-Lake & Adjacent-River Shuttles
  {
    id: 'erie-salt-shuttle',
    title: 'Lake Erie Rock Salt Shuttle: Cleveland → Toledo',
    category: 'short',
    commodityId: 'salt',
    originBerthId: 'cleveland-cuyahoga-bulk',
    destBerthId: 'toledo-csx-coal',
    routeLakes: ['erie'],
    requiresLockage: [],
    distanceNm: 86,
    draftTier: 'standard',
    targetDraftFactor: 1.0,
    advisoryMinWaterFt: 0,
  },
  {
    id: 'toledo-zug-coal',
    title: 'Detroit River Steam Coal Run: Toledo → Zug Island',
    category: 'short',
    commodityId: 'coal',
    originBerthId: 'toledo-csx-coal',
    destBerthId: 'detroit-zug-island',
    routeLakes: ['erie', 'stclair'],
    requiresLockage: [],
    distanceNm: 48,
    draftTier: 'standard',
    targetDraftFactor: 0.98,
    advisoryMinWaterFt: 0,
  },
  {
    id: 'zug-toledo-salt',
    title: 'Downriver Salt Backhaul: Zug Island → Toledo',
    category: 'short',
    commodityId: 'salt',
    originBerthId: 'detroit-zug-island',
    destBerthId: 'toledo-csx-coal',
    routeLakes: ['stclair', 'erie'],
    requiresLockage: [],
    distanceNm: 48,
    draftTier: 'standard',
    targetDraftFactor: 1.0,
    advisoryMinWaterFt: 0,
  },
  {
    id: 'lakehead-coal-marquette',
    title: 'Superior Power Plant Coal: Superior → Marquette',
    category: 'short',
    commodityId: 'coal',
    originBerthId: 'duluth-chs-grain',
    destBerthId: 'marquette-presque-isle',
    routeLakes: ['superior'],
    requiresLockage: [],
    distanceNm: 235,
    draftTier: 'standard',
    targetDraftFactor: 0.98,
    advisoryMinWaterFt: 0,
  },
  {
    id: 'erie-grain-buffalo',
    title: 'Lake Erie Milling Grain: Toledo → Buffalo',
    category: 'short',
    commodityId: 'grain',
    originBerthId: 'toledo-csx-coal',
    destBerthId: 'buffalo-outer-grain',
    routeLakes: ['erie'],
    requiresLockage: [],
    distanceNm: 215,
    draftTier: 'standard',
    targetDraftFactor: 0.95,
    advisoryMinWaterFt: 0,
  },
  {
    id: 'chicago-harbor-feeder',
    title: 'Chicago Breakwall Grain Feeder: Calumet → Inner Harbor',
    category: 'short',
    commodityId: 'grain',
    originBerthId: 'chicago-calumet-terminal',
    destBerthId: 'chicago-navy-pier-south',
    routeLakes: ['michigan'],
    requiresLockage: ['chicago'],
    distanceNm: 14,
    draftTier: 'standard',
    targetDraftFactor: 0.95,
    advisoryMinWaterFt: 0,
  },

  // Multi-Lake & Heavy-Draft Voyages
  {
    id: 'rouge-steel-duluth',
    title: 'River Rouge Steel Run: Duluth → Zug Island',
    category: 'long',
    commodityId: 'taconite',
    originBerthId: 'duluth-cn-ore-dock',
    destBerthId: 'detroit-zug-island',
    routeLakes: ['superior', 'soo', 'huron', 'stclair'],
    requiresLockage: ['soo'],
    distanceNm: 630,
    draftTier: 'heavy_draft',
    targetDraftFactor: 1.08,
    advisoryMinWaterFt: 1.0,
  },
  {
    id: 'cuyahoga-ore-marquette',
    title: 'Lake Erie Blast Furnace Run: Marquette → Cleveland',
    category: 'long',
    commodityId: 'taconite',
    originBerthId: 'marquette-presque-isle',
    destBerthId: 'cleveland-cuyahoga-bulk',
    routeLakes: ['superior', 'soo', 'huron', 'stclair', 'erie'],
    requiresLockage: ['soo'],
    distanceNm: 535,
    draftTier: 'heavy_draft',
    targetDraftFactor: 1.08,
    advisoryMinWaterFt: 1.0,
  },
  {
    id: 'calcite-fluxstone-calumet',
    title: 'Mackinac Fluxstone Run: Calcite → Calumet',
    category: 'long',
    commodityId: 'limestone',
    originBerthId: 'huron-calcite-stone',
    destBerthId: 'chicago-calumet-terminal',
    routeLakes: ['huron', 'michigan'],
    requiresLockage: [],
    distanceNm: 285,
    draftTier: 'heavy_draft',
    targetDraftFactor: 1.04,
    advisoryMinWaterFt: 0,
  },
  {
    id: 'two-harbors-calumet-ore',
    title: 'South Works Taconite Run: Two Harbors → Calumet',
    category: 'long',
    commodityId: 'taconite',
    originBerthId: 'two-harbors-ore-2',
    destBerthId: 'chicago-calumet-terminal',
    routeLakes: ['superior', 'soo', 'huron', 'michigan'],
    requiresLockage: ['soo'],
    distanceNm: 685,
    draftTier: 'standard',
    targetDraftFactor: 1.0,
    advisoryMinWaterFt: 0,
  },
  {
    id: 'toledo-calcite-coal',
    title: 'Upbound Kiln Coal Voyage: Toledo → Calcite',
    category: 'long',
    commodityId: 'coal',
    originBerthId: 'toledo-csx-coal',
    destBerthId: 'huron-calcite-stone',
    routeLakes: ['erie', 'stclair', 'huron'],
    requiresLockage: [],
    distanceNm: 260,
    draftTier: 'standard',
    targetDraftFactor: 0.98,
    advisoryMinWaterFt: 0,
  },
  {
    id: 'prairie-grain-buffalo',
    title: 'Prairie Grain Export Flagship: Duluth → Buffalo',
    category: 'long',
    commodityId: 'grain',
    originBerthId: 'duluth-chs-grain',
    destBerthId: 'buffalo-outer-grain',
    routeLakes: ['superior', 'soo', 'huron', 'stclair', 'erie'],
    requiresLockage: ['soo'],
    distanceNm: 855,
    draftTier: 'standard',
    targetDraftFactor: 0.95,
    advisoryMinWaterFt: 0,
  },
];

function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffleWithRng<T>(items: readonly T[], rng: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = out[i]!;
    out[i] = out[j]!;
    out[j] = tmp;
  }
  return out;
}

/** Generates a deterministic contract board (3 short shuttles + 4 multi-lake runs, >= 2 heavy_draft). */
export function generateContractBoard(
  seed: number,
  vesselDefId: string,
  vesselLoaM: number,
  berths: readonly PortBerthSpec[] = DEFAULT_BERTHS,
): CargoContractSpec[] {
  if (!getVesselCargoSpec(vesselDefId).eligible) return [];

  const berthById = new Map(berths.map((b) => [b.id, b]));
  const compatible: { tpl: ContractTemplate; spec: CargoContractSpec }[] = [];

  for (const tpl of CONTRACT_TEMPLATES) {
    const origin = berthById.get(tpl.originBerthId);
    const dest = berthById.get(tpl.destBerthId);
    if (!origin || !dest) continue;
    if (!origin.loads.includes(tpl.commodityId) || !dest.unloads.includes(tpl.commodityId)) continue;
    if (vesselLoaM > Math.min(origin.maxLoaM, dest.maxLoaM)) continue;

    compatible.push({
      tpl,
      spec: {
        id: tpl.id,
        title: tpl.title,
        commodityId: tpl.commodityId,
        originBerthId: origin.id,
        originLake: origin.lake,
        destBerthId: dest.id,
        destLake: dest.lake,
        routeLakes: [...tpl.routeLakes],
        requiresLockage: [...tpl.requiresLockage],
        distanceNm: tpl.distanceNm,
        draftTier: tpl.draftTier,
        targetDraftFactor: tpl.targetDraftFactor,
        ratePerTonUsd: computeContractRatePerTonUsd(tpl.distanceNm, tpl.draftTier),
        advisoryMinWaterFt: tpl.advisoryMinWaterFt,
      },
    });
  }

  const rng = mulberry32((seed ^ hashString(vesselDefId)) >>> 0);
  const shorts = shuffleWithRng(
    compatible.filter((c) => c.tpl.category === 'short'),
    rng,
  );
  const longs = shuffleWithRng(
    compatible.filter((c) => c.tpl.category === 'long'),
    rng,
  );

  // Prioritize including at least 2 heavy_draft runs when picking up to 4 long voyages.
  const heavyLongs = longs.filter((c) => c.spec.draftTier === 'heavy_draft');
  const stdLongs = longs.filter((c) => c.spec.draftTier === 'standard');
  const pickedLongs: CargoContractSpec[] = [];
  for (const c of heavyLongs.slice(0, 2)) pickedLongs.push(c.spec);
  for (const c of [...stdLongs, ...heavyLongs.slice(2)]) {
    if (pickedLongs.length >= 4) break;
    pickedLongs.push(c.spec);
  }

  const pickedShorts = shorts.slice(0, 3).map((c) => c.spec);
  return [...pickedShorts, ...pickedLongs];
}

/** Computes a safe, dredged-slip-aligned spawn just off the contract origin berth for solo Dispatch. */
export function computeContractDispatchSpawn(
  berthId: string,
  vesselBeamM = 24,
  berths: readonly PortBerthSpec[] = DEFAULT_BERTHS,
): { lake: LakeId; spawn: SpawnSpec } | null {
  const spec = berths.find((b) => b.id === berthId);
  if (!spec) return null;

  const geo = new Geo(LAKE_ORIGINS[spec.lake]);
  const [originEast, originNorth] = geo.toLocal({ lat: spec.lat, lon: spec.lon });
  const rad = spec.headingDeg * DEG;
  const stbdE = Math.cos(rad);
  const stbdN = -Math.sin(rad);
  // Spawn parallel inside the dredged slip apron, with comfortable maneuvering room beside the fender wall.
  const tOffset = spec.waterNormalSide * clamp(vesselBeamM * 0.5 + spec.boxWidthM + 4, 16, spec.boxWidthM + 18);
  const spawnEast = originEast + tOffset * stbdE;
  const spawnNorth = originNorth + tOffset * stbdN;
  const { lat, lon } = geo.toLatLon(spawnEast, spawnNorth);
  return {
    lake: spec.lake,
    spawn: {
      lat,
      lon,
      headingDeg: spec.headingDeg,
      speedKn: 0,
    },
  };
}
