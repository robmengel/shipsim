// Deterministic seeded Great Lakes cargo contract generator & origin-berth ballast dispatch solver.

import type { LockComplexId } from '../../shared/types';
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
  requiresLockage: LockComplexId[];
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
  // Welland Canal & Lake Ontario Seawaymax Voyages (<= 225.55 m LOA)
  {
    id: 'port-colborne-toronto-grain',
    title: 'Seaway Grain Shuttle: Port Colborne → Toronto',
    category: 'short',
    commodityId: 'grain',
    originBerthId: 'port-colborne-grain',
    destBerthId: 'toronto-redpath-bulk',
    routeLakes: ['erie', 'welland', 'ontario'],
    requiresLockage: ['welland'],
    distanceNm: 54,
    draftTier: 'standard',
    targetDraftFactor: 0.98,
    advisoryMinWaterFt: 0,
  },
  {
    id: 'toledo-toronto-seaway-coal',
    title: 'Welland Seaway Coal Run: Toledo → Toronto',
    category: 'long',
    commodityId: 'coal',
    originBerthId: 'toledo-csx-coal',
    destBerthId: 'toronto-redpath-bulk',
    routeLakes: ['erie', 'welland', 'ontario'],
    requiresLockage: ['welland'],
    distanceNm: 265,
    draftTier: 'standard',
    targetDraftFactor: 0.98,
    advisoryMinWaterFt: 0,
  },
  {
    id: 'calcite-thorold-stone',
    title: 'Escarpment Fluxstone: Calcite → Thorold Wharf 10',
    category: 'long',
    commodityId: 'limestone',
    originBerthId: 'huron-calcite-stone',
    destBerthId: 'welland-wharf-10-thorold',
    routeLakes: ['huron', 'stclair', 'erie', 'welland'],
    requiresLockage: ['welland'],
    distanceNm: 385,
    draftTier: 'heavy_draft',
    targetDraftFactor: 1.04,
    advisoryMinWaterFt: 0.5,
  },
  {
    id: 'duluth-toronto-seaway-grain',
    title: 'Full-Seaway Grain Run: Duluth → Toronto',
    category: 'long',
    commodityId: 'grain',
    originBerthId: 'duluth-chs-grain',
    destBerthId: 'toronto-redpath-bulk',
    routeLakes: ['superior', 'soo', 'huron', 'stclair', 'erie', 'welland', 'ontario'],
    requiresLockage: ['soo', 'welland'],
    distanceNm: 910,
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

/** Generates a deterministic contract board covering compatible short shuttles and multi-lake runs (>= 2 heavy_draft prioritized). */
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
    // Seawaymax LOA limit (740 ft / 225.55 m) excludes 1,000-footers from Welland Canal contracts.
    if (tpl.requiresLockage.includes('welland') && vesselLoaM > 225.55) continue;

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

  // Prioritize including at least 2 heavy_draft runs at the top of the long-voyage section.
  const heavyLongs = longs.filter((c) => c.spec.draftTier === 'heavy_draft');
  const stdLongs = longs.filter((c) => c.spec.draftTier === 'standard');
  const pickedLongs: CargoContractSpec[] = [
    ...heavyLongs.slice(0, 2).map((c) => c.spec),
    ...stdLongs.map((c) => c.spec),
    ...heavyLongs.slice(2).map((c) => c.spec),
  ];

  const pickedShorts = shorts.map((c) => c.spec);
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
