// Procedural 3D Soo Locks complex (Sault Ste. Marie):
//   - Poe Lock (1,200 x 110 ft) & MacArthur Lock (800 x 80 ft) concrete chambers
//   - West (+21 ft Upper Pool) & East Lower Pool approach piers, bullnoses, and wing walls
//   - Animated 2-leaf miter gates, traffic signal towers, bollards, yellow stop stripes
//   - Dedicated chamber water meshes + International Bridge & Lockmaster Tower landmarks
//   - Dynamic 3D mooring lines from ship bitts to lock wall bollards

import * as THREE from 'three';
import type { LockComplexSnapshot, LockId, LockSignal } from '../../shared/types';
import { DEG } from '../../shared/units';
import {
  SOO_HEADING_DEG,
  SOO_LOCK_SPECS,
  SOO_LOWER_POOL_M,
  SOO_UPPER_POOL_M,
} from '../../sim/locks/SooLocksSpec';

interface GateRig {
  westN: THREE.Object3D;
  westS: THREE.Object3D;
  eastN: THREE.Object3D;
  eastS: THREE.Object3D;
}

interface SignalHead {
  red: THREE.MeshBasicMaterial;
  amber: THREE.MeshBasicMaterial;
  green: THREE.MeshBasicMaterial;
}

interface LockVisualUnit {
  gateRig: GateRig;
  water: THREE.Mesh;
  waterMat: THREE.MeshStandardMaterial;
  westSig: SignalHead;
  eastSig: SignalHead;
}

const MITER_ANGLE_RAD = 15 * DEG;
const OPEN_ANGLE_RAD = 87 * DEG;

function boxMesh(
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  mat: THREE.Material,
  parent: THREE.Object3D,
): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  parent.add(m);
  return m;
}

export class SooLocksVisual {
  readonly group = new THREE.Group();
  private readonly structure = new THREE.Group();
  private readonly units: Record<LockId, LockVisualUnit>;
  private readonly mooringPos = new Float32Array(4 * 2 * 3);
  private readonly mooringLines: THREE.LineSegments;
  private readonly lineMat: THREE.LineBasicMaterial;

  constructor() {
    // Rotate lock-local (x=downbound s, y=up, z=south t) into Three world (x=east, y=up, z=-north).
    this.structure.rotation.y = (90 - SOO_HEADING_DEG) * DEG;
    this.group.add(this.structure);

    const concrete = new THREE.MeshStandardMaterial({ color: '#9ea3a6', roughness: 0.9, metalness: 0.02 });
    const concreteDark = new THREE.MeshStandardMaterial({ color: '#6b7075', roughness: 0.92 });
    const copingMat = new THREE.MeshStandardMaterial({ color: '#bfc4c6', roughness: 0.85 });
    const fenderMat = new THREE.MeshStandardMaterial({ color: '#26292d', roughness: 0.9 });
    const stripeMat = new THREE.MeshStandardMaterial({ color: '#e6b822', roughness: 0.65 });
    const bollardMat = new THREE.MeshStandardMaterial({ color: '#202428', roughness: 0.55, metalness: 0.4 });
    const steelGateMat = new THREE.MeshStandardMaterial({ color: '#39434d', roughness: 0.55, metalness: 0.45 });
    const gateTrimMat = new THREE.MeshStandardMaterial({ color: '#78828a', roughness: 0.5, metalness: 0.5 });

    const poe = SOO_LOCK_SPECS.poe;
    const mac = SOO_LOCK_SPECS.macarthur;
    const poeHs = poe.lengthM / 2; // 182.88
    const poeHt = poe.widthM / 2; // 16.765
    const macHs = mac.lengthM / 2; // 121.92
    const macN = mac.tCenterM - mac.widthM / 2; // 44.77
    const macS = mac.tCenterM + mac.widthM / 2; // 69.15

    const wallTopY = SOO_UPPER_POOL_M + 2.2; // 8.60 m (7.2 ft above upper pool)
    const wallBotY = -11.5;
    const wallH = wallTopY - wallBotY;
    const wallMidY = 0.5 * (wallTopY + wallBotY);

    // 1. Concrete Lock Walls & Center Island
    // North Poe wall
    boxMesh(poe.lengthM + 26, wallH, 10, 0, wallMidY, -poeHt - 5, concrete, this.structure);
    boxMesh(poe.lengthM + 26, 0.35, 10.6, 0, wallTopY + 0.17, -poeHt - 5, copingMat, this.structure);
    // Chamber floor slab under Poe
    boxMesh(poe.lengthM + 12, 1.5, poe.widthM + 4, 0, -10.75, 0, concreteDark, this.structure);

    // Center Island separating Poe (+16.765) & MacArthur (+44.77)
    const islandW = macN - poeHt; // ~28.0 m
    const islandZ = poeHt + islandW / 2;
    boxMesh(poe.lengthM + 26, wallH, islandW, 0, wallMidY, islandZ, concrete, this.structure);
    boxMesh(poe.lengthM + 26, 0.35, islandW + 0.6, 0, wallTopY + 0.17, islandZ, copingMat, this.structure);

    // South MacArthur wall
    boxMesh(mac.lengthM + 36, wallH, 12, 0, wallMidY, macS + 6, concrete, this.structure);
    boxMesh(mac.lengthM + 36, 0.35, 12.6, 0, wallTopY + 0.17, macS + 6, copingMat, this.structure);
    // Chamber floor slab under MacArthur
    boxMesh(mac.lengthM + 10, 1.5, mac.widthM + 4, 0, -10.5, mac.tCenterM, concreteDark, this.structure);

    // 2. Center Approach Piers (West on Upper Pool, East stepped down to Lower Pool)
    const westPierLen = 603 - (poeHs + 13);
    const westPierX = -603 + westPierLen / 2;
    boxMesh(westPierLen, wallH, islandW, westPierX, wallMidY, islandZ, concrete, this.structure);
    boxMesh(westPierLen, 0.35, islandW + 0.4, westPierX, wallTopY + 0.17, islandZ, copingMat, this.structure);
    // West bullnose cap + beacon pole
    const westNose = new THREE.Mesh(new THREE.CylinderGeometry(islandW / 2, islandW / 2, wallH, 20), concreteDark);
    westNose.position.set(-603, wallMidY, islandZ);
    this.structure.add(westNose);
    boxMesh(0.7, 3.8, 0.7, -603, wallTopY + 1.9, islandZ, bollardMat, this.structure);
    const amberBeacon = new THREE.Mesh(
      new THREE.SphereGeometry(0.55, 12, 8),
      new THREE.MeshBasicMaterial({ color: '#ffd257' }),
    );
    amberBeacon.position.set(-603, wallTopY + 4.1, islandZ);
    this.structure.add(amberBeacon);

    const eastTopY = SOO_LOWER_POOL_M + 2.4; // 2.4 m above lower river
    const eastH = eastTopY - wallBotY;
    const eastMidY = 0.5 * (eastTopY + wallBotY);
    const eastPierLen = 603 - (poeHs + 13);
    const eastPierX = poeHs + 13 + eastPierLen / 2;
    boxMesh(eastPierLen, eastH, islandW, eastPierX, eastMidY, islandZ, concrete, this.structure);
    boxMesh(eastPierLen, 0.35, islandW + 0.4, eastPierX, eastTopY + 0.17, islandZ, copingMat, this.structure);
    const eastNose = new THREE.Mesh(new THREE.CylinderGeometry(islandW / 2, islandW / 2, eastH, 20), concreteDark);
    eastNose.position.set(603, eastMidY, islandZ);
    this.structure.add(eastNose);
    const greenBeacon = new THREE.Mesh(
      new THREE.SphereGeometry(0.55, 12, 8),
      new THREE.MeshBasicMaterial({ color: '#45d97b' }),
    );
    greenBeacon.position.set(603, eastTopY + 4.1, islandZ);
    this.structure.add(greenBeacon);

    // Flared North Wing Walls
    const addAngledWall = (s0: number, t0: number, s1: number, t1: number, topY: number, thick: number) => {
      const len = Math.hypot(s1 - s0, t1 - t0);
      const h = topY - wallBotY;
      const m = new THREE.Mesh(new THREE.BoxGeometry(len, h, thick), concreteDark);
      m.position.set(0.5 * (s0 + s1), 0.5 * (topY + wallBotY), 0.5 * (t0 + t1));
      m.rotation.y = -Math.atan2(t1 - t0, s1 - s0);
      m.castShadow = true;
      m.receiveShadow = true;
      this.structure.add(m);
    };
    addAngledWall(-360, -67.5, -poeHs - 10, -poeHt - 3, wallTopY, 6);
    addAngledWall(poeHs + 10, -poeHt - 3, 360, -67.5, eastTopY, 6);

    // South Guide Piers (West & East)
    boxMesh(460 - macHs - 16, wallH, 9, -0.5 * (460 + macHs + 16), wallMidY, macS + 4.5, concreteDark, this.structure);
    boxMesh(460 - macHs - 16, eastH, 9, 0.5 * (460 + macHs + 16), eastMidY, macS + 4.5, concreteDark, this.structure);

    // Rubber/Timber Fenders along approach walls & chamber sides
    boxMesh(420, 1.1, 0.45, -393, SOO_UPPER_POOL_M + 0.5, poeHt - 0.15, fenderMat, this.structure);
    boxMesh(420, 1.1, 0.45, 393, SOO_LOWER_POOL_M + 0.5, poeHt - 0.15, fenderMat, this.structure);
    boxMesh(poe.lengthM - 16, 1.0, 0.35, 0, SOO_UPPER_POOL_M + 0.6, -poeHt + 0.15, fenderMat, this.structure);
    boxMesh(poe.lengthM - 16, 1.0, 0.35, 0, SOO_UPPER_POOL_M + 0.6, poeHt - 0.15, fenderMat, this.structure);
    boxMesh(mac.lengthM - 12, 1.0, 0.35, 0, SOO_UPPER_POOL_M + 0.6, macN + 0.15, fenderMat, this.structure);
    boxMesh(mac.lengthM - 12, 1.0, 0.35, 0, SOO_UPPER_POOL_M + 0.6, macS - 0.15, fenderMat, this.structure);

    // Yellow Stop Limit Stripes + Bollards on coping
    const addBollardAndStripes = (id: LockId) => {
      const sp = SOO_LOCK_SPECS[id];
      const hs = sp.lengthM / 2;
      const hw = sp.widthM / 2;
      const stopS = hs - sp.stopMarginM;
      for (const sx of [-stopS, stopS]) {
        boxMesh(1.4, 0.42, 4.0, sx, wallTopY + 0.22, sp.tCenterM - hw - 1.8, stripeMat, this.structure);
        boxMesh(1.4, 0.42, 4.0, sx, wallTopY + 0.22, sp.tCenterM + hw + 1.8, stripeMat, this.structure);
        boxMesh(0.9, 6.2, 0.35, sx, wallTopY - 3.1, sp.tCenterM - hw + 0.08, stripeMat, this.structure);
        boxMesh(0.9, 6.2, 0.35, sx, wallTopY - 3.1, sp.tCenterM + hw - 0.08, stripeMat, this.structure);
      }
      for (let bs = -hs + 14; bs <= hs - 14; bs += 32) {
        for (const side of [-1, 1] as const) {
          const bol = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.4, 0.85, 8), bollardMat);
          bol.position.set(bs, wallTopY + 0.55, sp.tCenterM + side * (hw + 1.4));
          this.structure.add(bol);
        }
      }
    };
    addBollardAndStripes('poe');
    addBollardAndStripes('macarthur');

    // 3. St. Marys Falls Compensating Works & Whitewater Spillway north of Poe Lock (-280 <= t <= -24)
    boxMesh(14, wallH + 1.2, 260, 0, wallMidY + 0.4, -155, concreteDark, this.structure);
    const rapidsMat = new THREE.MeshStandardMaterial({ color: '#cde2eb', roughness: 0.35 });
    const apron = new THREE.Mesh(new THREE.PlaneGeometry(75, 250), rapidsMat);
    apron.rotation.x = -Math.PI / 2;
    apron.rotation.y = Math.atan2(SOO_UPPER_POOL_M - SOO_LOWER_POOL_M, 75);
    apron.position.set(34, 0.5 * (SOO_UPPER_POOL_M + SOO_LOWER_POOL_M) - 0.2, -152);
    this.structure.add(apron);

    // 4. Lockmaster Administration & Control Tower on Center Island
    boxMesh(24, 11, 14, 30, wallTopY + 5.5, islandZ, concrete, this.structure);
    boxMesh(11, 8, 9, 26, wallTopY + 14.5, islandZ, concreteDark, this.structure);
    const towerCabMat = new THREE.MeshStandardMaterial({ color: '#1d3242', roughness: 0.25, metalness: 0.5 });
    boxMesh(13.5, 3.6, 11, 26, wallTopY + 19.8, islandZ, towerCabMat, this.structure);
    boxMesh(14.5, 0.6, 12, 26, wallTopY + 21.9, islandZ, copingMat, this.structure);

    // 5. International Highway Bridge spanning overhead at West Approach (s = -380)
    const bridgeS = -380;
    const bridgeDeckY = SOO_UPPER_POOL_M + 38.5; // 126 ft clearance above Upper Pool
    const bridgeSteel = new THREE.MeshStandardMaterial({ color: '#586773', roughness: 0.5, metalness: 0.55 });
    const bridgeSpanT = 220;
    boxMesh(12, 2.2, bridgeSpanT, bridgeS, bridgeDeckY, 15, concreteDark, this.structure);
    for (const tz of [-72, 102]) {
      boxMesh(8, bridgeDeckY + 10, 8, bridgeS, 0.5 * (bridgeDeckY - 10), tz, concrete, this.structure);
    }
    // Overhead steel arch ribs
    const archPts: THREE.Vector3[] = [];
    for (let i = 0; i <= 24; i++) {
      const f = i / 24;
      const z = -72 + f * 174;
      const y = bridgeDeckY + Math.sin(f * Math.PI) * 22;
      archPts.push(new THREE.Vector3(bridgeS, y, z));
    }
    for (const sOff of [-5.5, 5.5]) {
      for (let i = 0; i < archPts.length - 1; i++) {
        const a = archPts[i]!;
        const b = archPts[i + 1]!;
        const d = new THREE.Vector3(b.x - a.x, b.y - a.y, b.z - a.z);
        const beam = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.9, d.length()), bridgeSteel);
        beam.position.set(bridgeS + sOff, 0.5 * (a.y + b.y), 0.5 * (a.z + b.z));
        beam.lookAt(bridgeS + sOff, b.y, b.z);
        this.structure.add(beam);
      }
    }

    // 6. Build Animated Gates, Dedicated Chamber Water & Signals for Poe & MacArthur
    const buildUnit = (id: LockId): LockVisualUnit => {
      const sp = SOO_LOCK_SPECS[id];
      const hs = sp.lengthM / 2;
      const hw = sp.widthM / 2;
      const leafLen = hw / Math.cos(MITER_ANGLE_RAD);
      const gateH = wallTopY - -10.0;
      const gateMidY = 0.5 * (wallTopY - 10.0);

      const makeLeaf = (hingeS: number, wallT: number, dirSign: 1 | -1): THREE.Object3D => {
        const pivot = new THREE.Object3D();
        pivot.position.set(hingeS, 0, wallT);
        const leaf = new THREE.Mesh(new THREE.BoxGeometry(1.1, gateH, leafLen), steelGateMat);
        leaf.position.set(0, gateMidY, dirSign * (leafLen / 2));
        leaf.castShadow = true;
        leaf.receiveShadow = true;
        pivot.add(leaf);
        const walk = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.25, leafLen), gateTrimMat);
        walk.position.set(0, wallTopY + 0.12, dirSign * (leafLen / 2));
        pivot.add(walk);
        this.structure.add(pivot);
        return pivot;
      };

      const westN = makeLeaf(-hs, sp.tCenterM - hw, 1);
      const westS = makeLeaf(-hs, sp.tCenterM + hw, -1);
      const eastN = makeLeaf(hs, sp.tCenterM - hw, 1);
      const eastS = makeLeaf(hs, sp.tCenterM + hw, -1);

      const waterGeo = new THREE.PlaneGeometry(sp.lengthM - 0.1, sp.widthM - 0.1, 16, 4);
      waterGeo.rotateX(-Math.PI / 2);
      const waterMat = new THREE.MeshStandardMaterial({
        color: '#184457',
        roughness: 0.22,
        metalness: 0.18,
      });
      const water = new THREE.Mesh(waterGeo, waterMat);
      water.position.set(0, SOO_UPPER_POOL_M, sp.tCenterM);
      water.receiveShadow = true;
      this.structure.add(water);

      const makeSignalPost = (s: number, t: number): SignalHead => {
        const poleY = s < 0 ? wallTopY : eastTopY;
        boxMesh(0.45, 5.5, 0.45, s, poleY + 2.75, t, bollardMat, this.structure);
        boxMesh(1.1, 2.8, 0.9, s, poleY + 4.4, t, bollardMat, this.structure);
        const mkBulb = (dy: number, col: string) => {
          const mat = new THREE.MeshBasicMaterial({ color: col });
          for (const side of [-0.48, 0.48]) {
            const b = new THREE.Mesh(new THREE.CircleGeometry(0.28, 12), mat);
            b.position.set(s + side, poleY + dy, t);
            b.rotation.y = side > 0 ? Math.PI / 2 : -Math.PI / 2;
            this.structure.add(b);
          }
          return mat;
        };
        return {
          red: mkBulb(5.2, '#441111'),
          amber: mkBulb(4.4, '#443311'),
          green: mkBulb(3.6, '#114422'),
        };
      };

      const westSig = makeSignalPost(-hs - 16, sp.tCenterM + hw + 1.8);
      const eastSig = makeSignalPost(hs + 16, sp.tCenterM + hw + 1.8);

      return {
        gateRig: { westN, westS, eastN, eastS },
        water,
        waterMat,
        westSig,
        eastSig,
      };
    };

    this.units = {
      poe: buildUnit('poe'),
      macarthur: buildUnit('macarthur'),
    };

    // 7. World-space 3D Mooring Lines
    const lineGeo = new THREE.BufferGeometry();
    lineGeo.setAttribute('position', new THREE.BufferAttribute(this.mooringPos, 3));
    this.lineMat = new THREE.LineBasicMaterial({ color: '#e6c24a' });
    this.mooringLines = new THREE.LineSegments(lineGeo, this.lineMat);
    this.mooringLines.frustumCulled = false;
    this.mooringLines.visible = false;
    this.group.add(this.mooringLines);
  }

  private updateSignal(head: SignalHead, state: LockSignal): void {
    head.red.color.set(state === 'red' ? '#ff3b30' : '#3a1414');
    head.amber.color.set(state === 'amber' ? '#ffd242' : '#3a2e10');
    head.green.color.set(state === 'green' ? '#3ae87b' : '#103820');
  }

  update(snap: LockComplexSnapshot | undefined, simTime: number): void {
    if (!snap) {
      this.mooringLines.visible = false;
      return;
    }

    for (const ch of snap.locks) {
      const unit = this.units[ch.id];
      if (!unit) continue;

      // Animate miter gate leaves (closed = 15 deg upstream V; open = folded flat into wall recesses)
      unit.gateRig.westN.rotation.y = THREE.MathUtils.lerp(-MITER_ANGLE_RAD, OPEN_ANGLE_RAD, ch.westGateOpen);
      unit.gateRig.westS.rotation.y = THREE.MathUtils.lerp(MITER_ANGLE_RAD, -OPEN_ANGLE_RAD, ch.westGateOpen);
      unit.gateRig.eastN.rotation.y = THREE.MathUtils.lerp(-MITER_ANGLE_RAD, -OPEN_ANGLE_RAD, ch.eastGateOpen);
      unit.gateRig.eastS.rotation.y = THREE.MathUtils.lerp(MITER_ANGLE_RAD, OPEN_ANGLE_RAD, ch.eastGateOpen);

      // Update chamber water height + turbulent culvert boil tint when filling/draining
      const turbulent = ch.phase === 'transferring' || ch.phase === 'equalizing_entry';
      const ripple = turbulent ? Math.sin(simTime * 5.2) * 0.04 : 0;
      unit.water.position.y = ch.waterElevationM + ripple;
      unit.waterMat.color.set(turbulent ? '#2a5f70' : '#184457');
      unit.waterMat.roughness = turbulent ? 0.5 : 0.22;

      this.updateSignal(unit.westSig, ch.westSignal);
      this.updateSignal(unit.eastSig, ch.eastSignal);
    }

    if (snap.mooringLines.length > 0) {
      this.mooringLines.visible = true;
      const n = Math.min(snap.mooringLines.length, 4);
      for (let i = 0; i < n; i++) {
        const [se, sn, sy, be, bn, by] = snap.mooringLines[i]!;
        const idx = i * 6;
        this.mooringPos[idx] = se;
        this.mooringPos[idx + 1] = sy;
        this.mooringPos[idx + 2] = -sn;
        this.mooringPos[idx + 3] = be;
        this.mooringPos[idx + 4] = by;
        this.mooringPos[idx + 5] = -bn;
      }
      this.mooringLines.geometry.setDrawRange(0, n * 2);
      (this.mooringLines.geometry.attributes['position'] as THREE.BufferAttribute).needsUpdate = true;
    } else {
      this.mooringLines.visible = false;
    }
  }

  dispose(): void {
    this.group.traverse((o) => {
      const m = o as THREE.Mesh | THREE.LineSegments;
      if (m.geometry) m.geometry.dispose();
    });
    this.lineMat.dispose();
  }
}
