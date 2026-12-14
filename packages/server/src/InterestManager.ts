/**
 * 2 km spatial hash grid for Tier-1 (12 km enter / 13.5 km exit AOI + lock occupants)
 * and Tier-2 (global AIS) interest management.
 */

export const CELL_SIZE_M = 2_000;
export const TIER1_ENTER_RADIUS_M = 12_000;
export const TIER1_EXIT_RADIUS_M = 13_500;

export interface InterestEntity {
  netId: number;
  east: number;
  north: number;
  lockId?: string | null;
}

export class InterestManager {
  private readonly cellSizeM: number;
  private readonly enterRadiusSq: number;
  private readonly exitRadiusSq: number;
  private readonly grid = new Map<string, number[]>();
  private readonly entities = new Map<number, InterestEntity>();
  private readonly lockOccupants = new Map<string, Set<number>>();
  private readonly activeSets = new Map<number, Set<number>>();

  constructor(
    cellSizeM = CELL_SIZE_M,
    enterRadiusM = TIER1_ENTER_RADIUS_M,
    exitRadiusM = TIER1_EXIT_RADIUS_M,
  ) {
    this.cellSizeM = cellSizeM;
    this.enterRadiusSq = enterRadiusM * enterRadiusM;
    this.exitRadiusSq = exitRadiusM * exitRadiusM;
  }

  private cellKey(cx: number, cy: number): string {
    return `${cx},${cy}`;
  }

  /** Rebuild the spatial hash grid from the current tick's entities. */
  rebuild(entities: Iterable<InterestEntity>): void {
    this.grid.clear();
    this.entities.clear();
    this.lockOccupants.clear();

    for (const ent of entities) {
      this.entities.set(ent.netId, ent);
      const cx = Math.floor(ent.east / this.cellSizeM);
      const cy = Math.floor(ent.north / this.cellSizeM);
      const key = this.cellKey(cx, cy);
      let bucket = this.grid.get(key);
      if (!bucket) {
        bucket = [];
        this.grid.set(key, bucket);
      }
      bucket.push(ent.netId);

      if (ent.lockId) {
        let occ = this.lockOccupants.get(ent.lockId);
        if (!occ) {
          occ = new Set<number>();
          this.lockOccupants.set(ent.lockId, occ);
        }
        occ.add(ent.netId);
      }
    }
  }

  /**
   * Compute Tier-1 visible netIds for a viewer (e.g. a player's vessel).
   * Uses hysteresis: enters within 12 km, exits beyond 13.5 km, plus all
   * occupants of the viewer's current lock.
   */
  getTier1Visible(viewerNetId: number): Set<number> {
    const viewer = this.entities.get(viewerNetId);
    if (!viewer) {
      this.activeSets.delete(viewerNetId);
      return new Set();
    }

    let prev = this.activeSets.get(viewerNetId);
    if (!prev) {
      prev = new Set<number>();
      this.activeSets.set(viewerNetId, prev);
    }

    const next = new Set<number>();
    next.add(viewerNetId);

    // Keep previously visible entities that are still within exit radius (13.5 km).
    for (const id of prev) {
      if (id === viewerNetId) continue;
      const ent = this.entities.get(id);
      if (!ent) continue;
      const de = ent.east - viewer.east;
      const dn = ent.north - viewer.north;
      if (de * de + dn * dn <= this.exitRadiusSq) {
        next.add(id);
      }
    }

    // Add any entities within enter radius (12 km) using the 2 km spatial hash.
    const cellRadius = Math.ceil(Math.sqrt(this.enterRadiusSq) / this.cellSizeM);
    const vcx = Math.floor(viewer.east / this.cellSizeM);
    const vcy = Math.floor(viewer.north / this.cellSizeM);

    for (let dx = -cellRadius; dx <= cellRadius; dx++) {
      for (let dy = -cellRadius; dy <= cellRadius; dy++) {
        const bucket = this.grid.get(this.cellKey(vcx + dx, vcy + dy));
        if (!bucket) continue;
        for (const id of bucket) {
          if (next.has(id)) continue;
          const ent = this.entities.get(id)!;
          const de = ent.east - viewer.east;
          const dn = ent.north - viewer.north;
          if (de * de + dn * dn <= this.enterRadiusSq) {
            next.add(id);
          }
        }
      }
    }

    // Always include all occupants of the same lock.
    if (viewer.lockId) {
      const occ = this.lockOccupants.get(viewer.lockId);
      if (occ) {
        for (const id of occ) {
          next.add(id);
        }
      }
    }

    this.activeSets.set(viewerNetId, next);
    return next;
  }

  /** Remove tracked hysteresis state when a viewer disconnects/despawns. */
  removeViewer(viewerNetId: number): void {
    this.activeSets.delete(viewerNetId);
  }
}
