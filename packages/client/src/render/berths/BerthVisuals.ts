// 3D harbor berth quay coping, rubber D-fenders, cast-iron bollards, target water zone, and 3D mooring lines.
// Coordinate mapping: sim ENU (east, north, up) -> Three (x = east, y = up, z = -north).

import * as THREE from 'three';
import { getCommoditySpec } from '@shipsim/sim-core';
import type { HarborStateSnapshot, VesselSnapshot } from '@shipsim/sim-core/shared/types';
import { DEG } from '@shipsim/sim-core/shared/units';
import { getBerthsForLake, type PortBerthSpec } from '@shipsim/sim-core/sim/world/Ports';
import type { Geo, LakeId } from '@shipsim/sim-core/sim/world/Geo';

interface BerthMeshEntry {
  spec: PortBerthSpec;
  originE: number;
  originN: number;
  axE: number;
  axN: number;
  stE: number;
  stN: number;
  spoutHeightM: number;
  spoutReachT: number;
  boxBorderLine: THREE.LineLoop;
  boxBorderMat: THREE.LineBasicMaterial;
  boxFillMesh: THREE.Mesh;
  boxFillMat: THREE.MeshBasicMaterial;
  streamMesh: THREE.Mesh;
  streamMat: THREE.MeshStandardMaterial;
}

const MAX_MOORING_LINES = 24;
const COLOR_OPEN = new THREE.Color('#3fa7e0');
const COLOR_APPROACHING = new THREE.Color('#ffd257');
const COLOR_READY = new THREE.Color('#4be38a');
const COLOR_BLOCKED = new THREE.Color('#ff5b52');

export class BerthVisuals {
  setNightFactor(nightFactor: number): void {
    this.lampMat.opacity = 0.12 + 0.88 * Math.min(1, Math.max(0, nightFactor));
  }
  readonly group = new THREE.Group();
  private readonly entries: BerthMeshEntry[] = [];
  private readonly staticMeshes: { geo: THREE.BufferGeometry; mat: THREE.Material }[] = [];
  private readonly mooringPos = new Float32Array(MAX_MOORING_LINES * 2 * 3);
  private readonly mooringCol = new Float32Array(MAX_MOORING_LINES * 2 * 3);
  private readonly mooringGeo: THREE.BufferGeometry;
  private readonly mooringMat: THREE.LineBasicMaterial;
  private readonly mooringLinesMesh: THREE.LineSegments;
  private readonly tmpStreamDir = new THREE.Vector3();
  private readonly downAxis = new THREE.Vector3(0, -1, 0);
  private readonly lampMat = new THREE.MeshBasicMaterial({ color: '#ffbe5c', transparent: true, opacity: 0.2 });
  private waterLevelM = 0;

  constructor(lake: LakeId, geo: Geo, berthsCatalog?: readonly PortBerthSpec[]) {
    const berths = getBerthsForLake(lake, berthsCatalog);

    const concreteMat = new THREE.MeshStandardMaterial({ color: '#7b8287', roughness: 0.88, metalness: 0.04 });
    const fenderMat = new THREE.MeshStandardMaterial({ color: '#1e2226', roughness: 0.72, metalness: 0.08 });
    const bollardMat = new THREE.MeshStandardMaterial({ color: '#c48f29', roughness: 0.45, metalness: 0.55 });
    const steelMat = new THREE.MeshStandardMaterial({ color: '#505c68', roughness: 0.55, metalness: 0.45 });
    const oreRustMat = new THREE.MeshStandardMaterial({ color: '#6b473a', roughness: 0.78, metalness: 0.25 });
    const siloMat = new THREE.MeshStandardMaterial({ color: '#cfd3d4', roughness: 0.86, metalness: 0.05 });
    const hopperMat = new THREE.MeshStandardMaterial({ color: '#c28b2c', roughness: 0.55, metalness: 0.35 });
    const streamGeo = new THREE.CylinderGeometry(0.55, 1.45, 1, 10, 1, true);
    const bollardGeo = new THREE.CylinderGeometry(0.28, 0.34, 0.9, 8);
    const poleGeo = new THREE.CylinderGeometry(0.09, 0.12, 6.2, 6);
    const lampGeo = new THREE.SphereGeometry(0.32, 8, 6);
    this.staticMeshes.push(
      { geo: bollardGeo, mat: concreteMat },
      { geo: bollardGeo, mat: fenderMat },
      { geo: bollardGeo, mat: bollardMat },
      { geo: poleGeo, mat: steelMat },
      { geo: lampGeo, mat: this.lampMat },
      { geo: streamGeo, mat: steelMat },
      { geo: streamGeo, mat: oreRustMat },
      { geo: streamGeo, mat: siloMat },
      { geo: streamGeo, mat: hopperMat },
    );

    for (const spec of berths) {
      const [originE, originN] = geo.toLocal({ lat: spec.lat, lon: spec.lon });
      const rad = spec.headingDeg * DEG;
      const axE = Math.sin(rad);
      const axN = Math.cos(rad);
      const stE = Math.cos(rad);
      const stN = -Math.sin(rad);
      const baseSurfY = spec.surfaceYM ?? 0;
      const deckH = spec.deckHeightM ?? 2.6;

      // Static concrete quay apron, fenders, and cast-iron bollards (unless lock walls already exist).
      if (!spec.omitQuayWallCollider) {
        const apronW = 7.5;
        const deckDepth = deckH + 3.0;
        const copingGeo = new THREE.BoxGeometry(apronW, deckDepth, spec.lengthM + 4);
        const coping = new THREE.Mesh(copingGeo, concreteMat);
        const quayCenterT = -spec.waterNormalSide * (apronW * 0.5);
        coping.position.set(
          originE + quayCenterT * stE,
          baseSurfY + deckH - deckDepth * 0.5,
          -(originN + quayCenterT * stN),
        );
        coping.rotation.y = -rad;
        this.group.add(coping);
        this.staticMeshes.push({ geo: copingGeo, mat: concreteMat });

        // Continuous rubber fender timber strip along quay face (t = 0)
        const fenderGeo = new THREE.BoxGeometry(0.55, 1.3, spec.lengthM);
        const fender = new THREE.Mesh(fenderGeo, fenderMat);
        const fendT = spec.waterNormalSide * 0.25;
        fender.position.set(
          originE + fendT * stE,
          baseSurfY + 1.05,
          -(originN + fendT * stN),
        );
        fender.rotation.y = -rad;
        this.group.add(fender);
        this.staticMeshes.push({ geo: fenderGeo, mat: fenderMat });

        // Bollards every ~28 m along the coping edge
        const count = Math.max(4, Math.floor(spec.lengthM / 28));
        const stepS = spec.lengthM / count;
        const bolT = -spec.waterNormalSide * 1.2;
        for (let i = 0; i <= count; i++) {
          const s = -spec.lengthM * 0.5 + i * stepS;
          const bMesh = new THREE.Mesh(bollardGeo, bollardMat);
          bMesh.position.set(
            originE + s * axE + bolT * stE,
            baseSurfY + deckH + 0.45,
            -(originN + s * axN + bolT * stN),
          );
          this.group.add(bMesh);
        }

        // Sodium apron light standards along cargo/passenger terminals
        const poleCount = Math.max(2, Math.floor(spec.lengthM / 55));
        const poleStep = spec.lengthM / poleCount;
        const poleT = -spec.waterNormalSide * 4.8;
        for (let i = 0; i <= poleCount; i++) {
          const s = -spec.lengthM * 0.5 + i * poleStep;
          const px = originE + s * axE + poleT * stE;
          const pz = -(originN + s * axN + poleT * stN);
          const pole = new THREE.Mesh(poleGeo, steelMat);
          pole.position.set(px, baseSurfY + deckH + 3.1, pz);
          this.group.add(pole);
          const bulb = new THREE.Mesh(lampGeo, this.lampMat);
          bulb.position.set(px + spec.waterNormalSide * stE * 0.85, baseSurfY + deckH + 6.25, pz - spec.waterNormalSide * stN * 0.85);
          this.group.add(bulb);
        }
      }

      // Water-surface docking target box (translucent fill + border line loop)
      const boxCenterT = spec.waterNormalSide * (spec.boxWidthM * 0.5 + 11);
      const boxFullW = spec.boxWidthM + 22;
      const boxFillGeo = new THREE.PlaneGeometry(boxFullW, spec.lengthM);
      boxFillGeo.rotateX(-Math.PI / 2);
      const boxFillMat = new THREE.MeshBasicMaterial({
        color: COLOR_OPEN,
        transparent: true,
        opacity: 0.14,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        side: THREE.DoubleSide,
      });
      const boxFillMesh = new THREE.Mesh(boxFillGeo, boxFillMat);
      boxFillMesh.position.set(
        originE + boxCenterT * stE,
        baseSurfY + 0.1,
        -(originN + boxCenterT * stN),
      );
      boxFillMesh.rotation.y = -rad;
      boxFillMesh.renderOrder = 2;
      this.group.add(boxFillMesh);

      const hw = boxFullW * 0.5;
      const hl = spec.lengthM * 0.5;
      const borderPts = [
        new THREE.Vector3(-hw, 0, -hl),
        new THREE.Vector3(hw, 0, -hl),
        new THREE.Vector3(hw, 0, hl),
        new THREE.Vector3(-hw, 0, hl),
      ];
      const borderGeo = new THREE.BufferGeometry().setFromPoints(borderPts);
      const boxBorderMat = new THREE.LineBasicMaterial({
        color: COLOR_OPEN,
        transparent: true,
        opacity: 0.55,
      });
      const boxBorderLine = new THREE.LineLoop(borderGeo, boxBorderMat);
      boxBorderLine.position.set(
        originE + boxCenterT * stE,
        baseSurfY + 0.14,
        -(originN + boxCenterT * stN),
      );
      boxBorderLine.rotation.y = -rad;
      boxBorderLine.renderOrder = 3;
      this.group.add(boxBorderLine);

      this.entries.push({
        spec,
        originE,
        originN,
        axE,
        axN,
        stE,
        stN,
        spoutHeightM: baseSurfY + deckH + (spec.facility === 'ore_dock' ? 14 : spec.facility === 'grain_elevator' ? 18 : 11),
        spoutReachT: spec.waterNormalSide * 8.5,
        boxBorderLine,
        boxBorderMat,
        boxFillMesh,
        boxFillMat,
        ...this.buildFacilityAndStream(
          spec,
          originE,
          originN,
          axE,
          axN,
          stE,
          stN,
          rad,
          baseSurfY + deckH,
          concreteMat,
          steelMat,
          oreRustMat,
          siloMat,
          hopperMat,
          streamGeo,
        ),
      });
    }

    // Dynamic 3D mooring lines for all moored vessels in AOI
    this.mooringGeo = new THREE.BufferGeometry();
    this.mooringGeo.setAttribute('position', new THREE.BufferAttribute(this.mooringPos, 3));
    this.mooringGeo.setAttribute('color', new THREE.BufferAttribute(this.mooringCol, 3));
    this.mooringGeo.setDrawRange(0, 0);
    this.mooringMat = new THREE.LineBasicMaterial({ vertexColors: true });
    this.mooringLinesMesh = new THREE.LineSegments(this.mooringGeo, this.mooringMat);
    this.mooringLinesMesh.frustumCulled = false;
    this.group.add(this.mooringLinesMesh);
  }

  private buildFacilityAndStream(
    spec: PortBerthSpec,
    originE: number,
    originN: number,
    axE: number,
    axN: number,
    stE: number,
    stN: number,
    rad: number,
    copingTopY: number,
    concreteMat: THREE.Material,
    steelMat: THREE.Material,
    oreRustMat: THREE.Material,
    siloMat: THREE.Material,
    hopperMat: THREE.Material,
    streamGeo: THREE.BufferGeometry,
  ): { streamMesh: THREE.Mesh; streamMat: THREE.MeshStandardMaterial } {
    const streamMat = new THREE.MeshStandardMaterial({
      color: '#6e3b32',
      roughness: 0.85,
      metalness: 0.08,
      transparent: true,
      opacity: 0.88,
      side: THREE.DoubleSide,
    });
    const streamMesh = new THREE.Mesh(streamGeo, streamMat);
    streamMesh.visible = false;
    this.group.add(streamMesh);

    if (spec.omitQuayWallCollider || spec.facility === 'approach_wall') {
      return { streamMesh, streamMat };
    }

    const addPart = (
      geo: THREE.BufferGeometry,
      mat: THREE.Material,
      s: number,
      t: number,
      yCenter: number,
      rotZ = 0,
    ) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(originE + s * axE + t * stE, yCenter, -(originN + s * axN + t * stN));
      m.rotation.order = 'YXZ';
      m.rotation.y = -rad;
      m.rotation.z = rotZ;
      this.group.add(m);
      this.staticMeshes.push({ geo, mat });
    };

    const shoreDir = -spec.waterNormalSide;
    if (spec.facility === 'ore_dock') {
      const deckLen = Math.min(spec.lengthM * 0.78, 240);
      const trestleGeo = new THREE.BoxGeometry(11.5, 16, deckLen);
      addPart(trestleGeo, concreteMat, 0, shoreDir * 11, copingTopY + 8);
      const binGeo = new THREE.BoxGeometry(12.2, 4.2, deckLen - 6);
      addPart(binGeo, oreRustMat, 0, shoreDir * 10.6, copingTopY + 14.5);
      const chuteGeo = new THREE.BoxGeometry(1.1, 6.2, 1.4);
      const chuteCount = Math.max(4, Math.floor(deckLen / 22));
      for (let i = 0; i < chuteCount; i++) {
        const s = -deckLen * 0.44 + (i * deckLen * 0.88) / Math.max(1, chuteCount - 1);
        addPart(chuteGeo, steelMat, s, shoreDir * 3.8, copingTopY + 11.2, spec.waterNormalSide * -0.52);
      }
    } else if (spec.facility === 'grain_elevator') {
      const siloGeo = new THREE.CylinderGeometry(4.6, 4.6, 28, 12);
      for (let i = -2; i <= 2; i++) {
        addPart(siloGeo, siloMat, i * 10.2, shoreDir * 14.5, copingTopY + 14);
      }
      const headGeo = new THREE.BoxGeometry(10, 34, 14);
      addPart(headGeo, concreteMat, 0, shoreDir * 14.5, copingTopY + 17);
      const legGeo = new THREE.BoxGeometry(18, 1.6, 2.4);
      addPart(legGeo, steelMat, 0, shoreDir * 4.5, copingTopY + 17.5, spec.waterNormalSide * -0.22);
    } else if (spec.facility === 'shiploader') {
      const gantryGeo = new THREE.BoxGeometry(8, 18, 10);
      addPart(gantryGeo, steelMat, 0, shoreDir * 9.5, copingTopY + 9);
      const boomGeo = new THREE.BoxGeometry(22, 1.8, 3.2);
      addPart(boomGeo, hopperMat, 0, shoreDir * 1.2, copingTopY + 14, spec.waterNormalSide * -0.18);
      const convGeo = new THREE.BoxGeometry(2.8, 2.2, Math.min(spec.lengthM * 0.5, 110));
      addPart(convGeo, concreteMat, 0, shoreDir * 15, copingTopY + 3.2);
    } else {
      // bulk_quay
      const hopperGeo = new THREE.ConeGeometry(5.5, 8.5, 4);
      addPart(hopperGeo, hopperMat, 0, shoreDir * 10.5, copingTopY + 8.5);
      const legGeo = new THREE.BoxGeometry(4, 6, 4);
      addPart(legGeo, steelMat, 0, shoreDir * 10.5, copingTopY + 3);
      const convGeo = new THREE.BoxGeometry(16, 1.4, 2.2);
      addPart(convGeo, steelMat, 0, shoreDir * 2.5, copingTopY + 11.2, spec.waterNormalSide * -0.16);
    }

    return { streamMesh, streamMat };
  }

  setWaterLevel(waterLevelM: number): void {
    this.waterLevelM = waterLevelM;
  }

  update(
    harbor: HarborStateSnapshot | undefined,
    waterLevelM: number,
    camera: THREE.Camera,
    vessels: readonly VesselSnapshot[] = [],
    simTime = 0,
  ): void {
    this.waterLevelM = waterLevelM;
    const occByBerth = new Map(harbor?.berths.map((b) => [b.berthId, b]) ?? []);
    const vesselById = new Map(vessels.map((v) => [v.id, v]));
    const clr = harbor?.clearance;
    const camE = camera.position.x;
    const camN = -camera.position.z;

    for (const entry of this.entries) {
      const dist = Math.hypot(entry.originE - camE, entry.originN - camN);
      const fade = THREE.MathUtils.clamp(1 - (dist - 1800) / 1400, 0, 1);
      const visible = fade > 0.02;
      entry.boxFillMesh.visible = visible;
      entry.boxBorderLine.visible = visible;
      if (!visible) {
        entry.streamMesh.visible = false;
        continue;
      }

      const baseSurfY = (entry.spec.surfaceYM ?? 0) + this.waterLevelM;
      entry.boxFillMesh.position.y = baseSurfY + 0.1;
      entry.boxBorderLine.position.y = baseSurfY + 0.14;

      const occ = occByBerth.get(entry.spec.id);
      const isPlayerTarget = clr?.berthId === entry.spec.id;
      let color = COLOR_OPEN;
      let fillOp = 0.12;
      let borderOp = 0.45;

      if (occ?.mooredVesselId && !(isPlayerTarget && clr?.isMoored)) {
        color = COLOR_BLOCKED;
        fillOp = 0.18;
        borderOp = 0.72;
      } else if (isPlayerTarget && clr) {
        if (!clr.fits) {
          color = COLOR_BLOCKED;
          fillOp = 0.16;
          borderOp = 0.65;
        } else if (clr.isMoored || clr.canMoor) {
          color = COLOR_READY;
          fillOp = 0.22;
          borderOp = 0.85;
        } else if (clr.insideBerthBox) {
          color = COLOR_APPROACHING;
          fillOp = 0.2;
          borderOp = 0.78;
        }
      }

      entry.boxFillMat.color.copy(color);
      entry.boxBorderMat.color.copy(color);
      entry.boxFillMat.opacity = fillOp * fade;
      entry.boxBorderMat.opacity = borderOp * fade;

      const mooredVessel = occ?.mooredVesselId ? vesselById.get(occ.mooredVesselId) : undefined;
      const transferring =
        mooredVessel &&
        !mooredVessel.cargoPaused &&
        (mooredVessel.cargoTransferMode === 'loading' || mooredVessel.cargoTransferMode === 'unloading');
      if (transferring && mooredVessel) {
        const commSpec = getCommoditySpec(mooredVessel.commodityId ?? 'taconite');
        entry.streamMat.color.set(commSpec.colorHex);
        const topE = entry.originE + entry.spoutReachT * entry.stE;
        const topN = entry.originN + entry.spoutReachT * entry.stN;
        const topY = entry.spoutHeightM + this.waterLevelM;
        const hatchY = mooredVessel.surfaceY + mooredVessel.heave + 3.2;
        const dx = mooredVessel.east - topE;
        const dy = hatchY - topY;
        const dz = -(mooredVessel.north - topN);
        const len = Math.max(2, Math.hypot(dx, dy, dz));
        const pulse = 1 + 0.08 * Math.sin(simTime * 11);
        entry.streamMesh.visible = true;
        entry.streamMesh.position.set(topE + dx * 0.5, topY + dy * 0.5, -topN + dz * 0.5);
        entry.streamMesh.scale.set(pulse, len, pulse);
        this.tmpStreamDir.set(dx, dy, dz).normalize();
        entry.streamMesh.quaternion.setFromUnitVectors(this.downAxis, this.tmpStreamDir);
      } else {
        entry.streamMesh.visible = false;
      }
    }

    const lines = harbor?.mooringLines ?? [];
    const count = Math.min(lines.length, MAX_MOORING_LINES);
    for (let i = 0; i < count; i++) {
      const [sE, sN, sY, bE, bN, bY, loadRatio] = lines[i]!;
      const pIdx = i * 6;
      this.mooringPos[pIdx] = sE;
      this.mooringPos[pIdx + 1] = sY;
      this.mooringPos[pIdx + 2] = -sN;
      this.mooringPos[pIdx + 3] = bE;
      this.mooringPos[pIdx + 4] = bY;
      this.mooringPos[pIdx + 5] = -bN;

      // Tint line color by load ratio: slack grey -> amber warning -> red danger
      let r = 0.82;
      let g = 0.86;
      let b = 0.9;
      if (loadRatio >= 0.9) {
        r = 1.0;
        g = 0.36;
        b = 0.32;
      } else if (loadRatio >= 0.7) {
        r = 1.0;
        g = 0.82;
        b = 0.34;
      }
      this.mooringCol[pIdx] = r;
      this.mooringCol[pIdx + 1] = g;
      this.mooringCol[pIdx + 2] = b;
      this.mooringCol[pIdx + 3] = r;
      this.mooringCol[pIdx + 4] = g;
      this.mooringCol[pIdx + 5] = b;
    }

    if (count > 0) {
      (this.mooringGeo.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
      (this.mooringGeo.getAttribute('color') as THREE.BufferAttribute).needsUpdate = true;
    }
    this.mooringGeo.setDrawRange(0, count * 2);
  }

  dispose(): void {
    const disposed = new Set<THREE.BufferGeometry | THREE.Material>();
    for (const s of this.staticMeshes) {
      if (!disposed.has(s.geo)) {
        s.geo.dispose();
        disposed.add(s.geo);
      }
      if (!disposed.has(s.mat)) {
        s.mat.dispose();
        disposed.add(s.mat);
      }
    }
    for (const e of this.entries) {
      e.boxFillMesh.geometry.dispose();
      e.boxFillMat.dispose();
      e.boxBorderLine.geometry.dispose();
      e.boxBorderMat.dispose();
      e.streamMat.dispose();
    }
    this.mooringGeo.dispose();
    this.mooringMat.dispose();
  }
}
