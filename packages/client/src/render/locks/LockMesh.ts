// Procedural 3D Soo Locks complex (Sault Ste. Marie):
//   - Poe Lock (1,200 x 110 ft) & MacArthur Lock (800 x 80 ft) concrete chambers
//   - West (+21 ft Upper Pool) & East Lower Pool approach piers, bullnoses, and wing walls
//   - Animated 2-leaf miter gates, traffic signal towers, bollards, yellow stop stripes
//   - Dedicated chamber water meshes + International Bridge & Lockmaster Tower landmarks
//   - Dynamic 3D mooring lines from ship bitts to lock wall bollards

import * as THREE from 'three';
import type { LockComplexSnapshot, LockId, LockSignal } from '@shipsim/sim-core/shared/types';
import { DEG } from '@shipsim/sim-core/shared/units';
import {
  CHICAGO_HEADING_DEG,
  CHICAGO_LAKE_POOL_M,
  CHICAGO_LOCK_ORIGIN_E,
  CHICAGO_LOCK_ORIGIN_N,
  CHICAGO_LOCK_SPEC,
  CHICAGO_WALL_TOP_M,
} from '@shipsim/sim-core/sim/locks/ChicagoLockSpec';
import {
  SOO_HEADING_DEG,
  SOO_LOCK_SPECS,
  SOO_LOWER_POOL_M,
  SOO_UPPER_POOL_M,
  type LockChamberSpec,
} from '@shipsim/sim-core/sim/locks/SooLocksSpec';
import {
  WELLAND_FLIGHT_CHAMBER_T_M,
  WELLAND_FRAME_4,
  WELLAND_FRAME_5,
  WELLAND_FRAME_6,
  WELLAND_LOCK_IDS,
  WELLAND_LOCK_SPECS,
} from '@shipsim/sim-core/sim/locks/WellandLocksSpec';
import {
  createWeatheredBridgeSteelMaterial,
  createWeatheredConcreteMaterial,
} from '../landmarks/StructureMaterials';

export interface LockVisual {
  readonly group: THREE.Group;
  update(snap: LockComplexSnapshot | undefined, simTime: number): void;
  dispose(): void;
}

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

export class SooLocksVisual implements LockVisual {
  readonly group = new THREE.Group();
  private readonly structure = new THREE.Group();
  private readonly units: Partial<Record<LockId, LockVisualUnit>>;
  private readonly mooringPos = new Float32Array(4 * 2 * 3);
  private readonly mooringLines: THREE.LineSegments;
  private readonly lineMat: THREE.LineBasicMaterial;

  constructor() {
    // Rotate lock-local (x=downbound s, y=up, z=south t) into Three world (x=east, y=up, z=-north).
    this.structure.rotation.y = (90 - SOO_HEADING_DEG) * DEG;
    this.group.add(this.structure);

    const concrete = createWeatheredConcreteMaterial({ color: '#9ea3a6', variant: 'marine', roughness: 0.9, metalness: 0.02, waterlineY: -999 });
    const concreteDark = createWeatheredConcreteMaterial({ color: '#6b7075', variant: 'marine', roughness: 0.92, waterlineY: -999 });
    const copingMat = createWeatheredConcreteMaterial({ color: '#bfc4c6', variant: 'sidewalk', roughness: 0.85 });
    const fenderMat = new THREE.MeshStandardMaterial({ color: '#26292d', roughness: 0.9 });
    const stripeMat = new THREE.MeshStandardMaterial({ color: '#e6b822', roughness: 0.65 });
    const bollardMat = new THREE.MeshStandardMaterial({ color: '#202428', roughness: 0.55, metalness: 0.4 });
    const steelGateMat = createWeatheredBridgeSteelMaterial({
      color: '#39434d',
      roughness: 0.55,
      metalness: 0.45,
      rustAmount: 0.68,
      chipAmount: 0.58,
      waterlineY: -999,
    });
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
    const addBollardAndStripes = (id: 'poe' | 'macarthur') => {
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

    // 3. Michigan South Shore (Soo Locks Park), North Lock Island, St. Marys Rapids, Whitefish Island & Ontario Shore
    const grassMat = new THREE.MeshStandardMaterial({ color: '#4f6d42', roughness: 0.92 });
    const parkGrassMat = new THREE.MeshStandardMaterial({ color: '#5c7c49', roughness: 0.9 });
    const earthBankMat = new THREE.MeshStandardMaterial({ color: '#6b6456', roughness: 0.94 });
    const brickMat = new THREE.MeshStandardMaterial({ color: '#8a4c3e', roughness: 0.85 });
    const bldgMat = new THREE.MeshStandardMaterial({ color: '#b7bcc0', roughness: 0.85 });
    const roofDarkMat = new THREE.MeshStandardMaterial({ color: '#2b3238', roughness: 0.8 });
    const trunkMat = new THREE.MeshStandardMaterial({ color: '#4d3a2c', roughness: 0.95 });
    const foliageMat = new THREE.MeshStandardMaterial({ color: '#33522b', roughness: 0.9 });

    const treeTrunkGeo = new THREE.CylinderGeometry(0.28, 0.4, 2.2, 6);
    const treeConeGeo = new THREE.ConeGeometry(2.1, 6.2, 7);
    const addTree = (sx: number, baseY: number, tz: number, scale = 1) => {
      const t = new THREE.Mesh(treeTrunkGeo, trunkMat);
      t.position.set(sx, baseY + 1.1 * scale, tz);
      t.scale.setScalar(scale);
      t.castShadow = true;
      this.structure.add(t);
      const c = new THREE.Mesh(treeConeGeo, foliageMat);
      c.position.set(sx, baseY + 4.4 * scale, tz);
      c.scale.setScalar(scale);
      c.castShadow = true;
      c.receiveShadow = true;
      this.structure.add(c);
    };

    const addSlopedBank = (
      s0: number,
      s1: number,
      y0: number,
      y1: number,
      t0: number,
      t1: number,
      mat: THREE.Material,
    ) => {
      const len = Math.hypot(s1 - s0, y1 - y0);
      const w = t1 - t0;
      const thick = 14;
      const m = new THREE.Mesh(new THREE.BoxGeometry(len, thick, w), mat);
      m.position.set(0.5 * (s0 + s1), 0.5 * (y0 + y1) - thick * 0.5, 0.5 * (t0 + t1));
      m.rotation.z = Math.atan2(y1 - y0, s1 - s0);
      m.receiveShadow = true;
      this.structure.add(m);
    };

    const parkTopY = wallTopY - 0.15; // 8.45 m
    const parkLowY = eastTopY + 0.65; // 3.05 m
    const addLandBlock = (s0: number, s1: number, t0: number, t1: number, topY: number, topMat: THREE.Material) => {
      const len = s1 - s0;
      const wid = t1 - t0;
      const midS = 0.5 * (s0 + s1);
      const midT = 0.5 * (t0 + t1);
      const h = topY - wallBotY;
      boxMesh(len, h - 0.4, wid, midS, wallBotY + 0.5 * (h - 0.4), midT, earthBankMat, this.structure);
      boxMesh(len, 0.4, wid, midS, topY - 0.2, midT, topMat, this.structure);
    };

    // 3a. Michigan South Shore — Soo Locks Park & downtown Sault Ste. Marie seawall (t = +74 .. +310 m)
    addLandBlock(-580, 170, 74, 310, parkTopY, parkGrassMat);
    addSlopedBank(165, 235, parkTopY, parkLowY, 74, 310, parkGrassMat);
    addLandBlock(235, 560, 74, 290, parkLowY, parkGrassMat);
    // Seawall promenade along Soo Locks Park edge
    boxMesh(750, 0.45, 9, -205, parkTopY + 0.15, 78.5, copingMat, this.structure);
    boxMesh(330, 0.45, 9, 395, parkLowY + 0.15, 78.5, copingMat, this.structure);
    // Soo Locks Visitor Center & Observation Platforms overlooking MacArthur Lock
    boxMesh(84, 5.2, 22, 22, parkTopY + 2.6, 104, bldgMat, this.structure);
    boxMesh(86, 0.8, 24, 22, parkTopY + 5.6, 104, roofDarkMat, this.structure);
    boxMesh(32, 7.5, 14, -40, parkTopY + 3.75, 92, concreteDark, this.structure);
    // Waterfront downtown Sault Ste. Marie buildings (Water St)
    for (const [bx, bw, bh, bd, bz, mat] of [
      [-150, 42, 10, 26, 175, brickMat],
      [-80, 52, 12, 28, 182, bldgMat],
      [10, 46, 9, 24, 178, brickMat],
      [95, 58, 13, 30, 186, bldgMat],
      [185, 44, 10, 24, 200, brickMat],
    ] as const) {
      boxMesh(bw, bh, bd, bx, parkTopY + bh / 2, bz, mat, this.structure);
    }
    for (let sx = -520; sx <= 140; sx += 38) {
      if (sx > -55 && sx < 95) continue;
      addTree(sx, parkTopY, 96 + ((Math.abs(sx) * 13) % 28), 0.9 + ((Math.abs(sx) % 5) * 0.08));
    }
    for (let sx = -480; sx <= 130; sx += 44) {
      addTree(sx + 14, parkTopY, 140 + ((Math.abs(sx) * 7) % 34), 1.0);
    }
    for (let sx = 250; sx <= 530; sx += 42) {
      addTree(sx, parkLowY, 94 + ((sx * 11) % 32), 0.95);
    }

    // 3b. USACE North Lock Island (flush behind Poe North Wall & flared North Wing Walls)
    addLandBlock(-195, 150, -122, -22, parkTopY, grassMat);
    addSlopedBank(145, 205, parkTopY, parkLowY, -122, -22, grassMat);
    addLandBlock(205, 305, -122, -64, parkLowY, grassMat);
    addLandBlock(-305, -195, -122, -64, parkTopY, grassMat);
    // Iconic USACE Hydroelectric Powerhouse on North Lock Island
    boxMesh(128, 10.5, 22, 15, parkTopY + 5.25, -102, brickMat, this.structure);
    boxMesh(130, 1.4, 24, 15, parkTopY + 11.2, -102, roofDarkMat, this.structure);
    for (let sx = -180; sx <= 125; sx += 34) {
      if (sx > -55 && sx < 85) continue;
      addTree(sx, parkTopY, -54 - ((Math.abs(sx) * 5) % 24), 0.9);
    }

    // 3c. St. Marys Falls Compensating Works & Whitewater Rapids (between Lock Island & Whitefish Island)
    boxMesh(14, wallH + 1.2, 120, 0, wallMidY + 0.4, -180, concreteDark, this.structure);
    const rapidsMat = new THREE.MeshStandardMaterial({ color: '#cde2eb', roughness: 0.35 });
    const apron = new THREE.Mesh(new THREE.PlaneGeometry(82, 118), rapidsMat);
    apron.rotation.x = -Math.PI / 2;
    apron.rotation.y = Math.atan2(SOO_UPPER_POOL_M - SOO_LOWER_POOL_M, 82);
    apron.position.set(36, 0.5 * (SOO_UPPER_POOL_M + SOO_LOWER_POOL_M) - 0.15, -180);
    this.structure.add(apron);

    // 3d. Wooded Whitefish Island (t = -238 .. -375 m)
    addLandBlock(-330, 300, -375, -238, parkLowY + 0.8, grassMat);
    for (let sx = -300; sx <= 270; sx += 42) {
      addTree(sx, parkLowY + 0.8, -268 - ((Math.abs(sx) * 9) % 85), 1.05);
    }

    // 3e. Sault Ste. Marie, Ontario North Shore (t = -470 .. -640 m)
    addLandBlock(-620, 40, -640, -470, parkTopY, grassMat);
    addSlopedBank(35, 110, parkTopY, parkLowY + 0.5, -640, -470, grassMat);
    addLandBlock(110, 520, -640, -470, parkLowY + 0.5, grassMat);
    for (const [bx, bw, bh, bd, bz] of [
      [-450, 72, 14, 34, -525],
      [-280, 64, 12, 32, -520],
      [-120, 54, 11, 28, -518],
    ] as const) {
      boxMesh(bw, bh, bd, bx, parkTopY + bh / 2, bz, bldgMat, this.structure);
    }
    for (let sx = -580; sx <= 10; sx += 45) {
      addTree(sx, parkTopY, -490 - ((Math.abs(sx) * 7) % 30), 1.0);
    }

    // 4. Lockmaster Administration & Control Tower on Center Island
    boxMesh(24, 11, 14, 30, wallTopY + 5.5, islandZ, concrete, this.structure);
    boxMesh(11, 8, 9, 26, wallTopY + 14.5, islandZ, concreteDark, this.structure);
    const towerCabMat = new THREE.MeshStandardMaterial({ color: '#1d3242', roughness: 0.25, metalness: 0.5 });
    boxMesh(13.5, 3.6, 11, 26, wallTopY + 19.8, islandZ, towerCabMat, this.structure);
    boxMesh(14.5, 0.6, 12, 26, wallTopY + 21.9, islandZ, copingMat, this.structure);

    // 5. Full-Span International Highway Bridge at s = -380 (anchored on Michigan & Ontario shores)
    const bridgeS = -380;
    const bridgeDeckY = SOO_UPPER_POOL_M + 38.5; // 126 ft air-draft clearance above Upper Pool
    const bridgeSteel = createWeatheredBridgeSteelMaterial({
      color: '#586773',
      roughness: 0.5,
      metalness: 0.55,
      rustAmount: 0.58,
      chipAmount: 0.52,
      waterlineY: -999,
    });
    const bridgeTMin = -520; // Ontario anchor
    const bridgeTMax = 210; // Michigan anchor
    const bridgeSpanT = bridgeTMax - bridgeTMin;
    boxMesh(12, 2.2, bridgeSpanT, bridgeS, bridgeDeckY, 0.5 * (bridgeTMin + bridgeTMax), concreteDark, this.structure);
    for (const tz of [-510, -320, -140, -72, 102, 200]) {
      boxMesh(8, bridgeDeckY + 10, 8, bridgeS, 0.5 * (bridgeDeckY - 10), tz, concrete, this.structure);
    }
    // Dual steel arch spans (Ship Canal & Rapids/North Channel)
    const addBridgeArch = (tA: number, tB: number, rise: number) => {
      const archPts: THREE.Vector3[] = [];
      for (let i = 0; i <= 24; i++) {
        const f = i / 24;
        const z = tA + f * (tB - tA);
        const y = bridgeDeckY + Math.sin(f * Math.PI) * rise;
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
    };
    addBridgeArch(-72, 102, 22);
    addBridgeArch(-320, -140, 22);
    addBridgeArch(-510, -320, 16);

    // 6. Build Animated Gates, Dedicated Chamber Water & Signals for Poe & MacArthur
    const buildUnit = (id: 'poe' | 'macarthur'): LockVisualUnit => {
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

export class ChicagoLockVisual implements LockVisual {
  readonly group = new THREE.Group();
  private readonly structure = new THREE.Group();
  private readonly unit: LockVisualUnit;
  private readonly mooringPos = new Float32Array(4 * 2 * 3);
  private readonly mooringLines: THREE.LineSegments;
  private readonly lineMat: THREE.LineBasicMaterial;

  constructor() {
    this.structure.position.set(CHICAGO_LOCK_ORIGIN_E, 0, -CHICAGO_LOCK_ORIGIN_N);
    this.structure.rotation.y = (90 - CHICAGO_HEADING_DEG) * DEG;
    this.group.add(this.structure);

    const concrete = createWeatheredConcreteMaterial({ color: '#9ea3a6', variant: 'marine', roughness: 0.9, metalness: 0.02, waterlineY: -0.45 });
    const concreteDark = createWeatheredConcreteMaterial({ color: '#6b7075', variant: 'marine', roughness: 0.92, waterlineY: -0.45 });
    const copingMat = createWeatheredConcreteMaterial({ color: '#bfc4c6', variant: 'sidewalk', roughness: 0.85 });
    const fenderMat = new THREE.MeshStandardMaterial({ color: '#26292d', roughness: 0.9 });
    const stripeMat = new THREE.MeshStandardMaterial({ color: '#e6b822', roughness: 0.65 });
    const bollardMat = new THREE.MeshStandardMaterial({ color: '#202428', roughness: 0.55, metalness: 0.4 });
    const steelGateMat = createWeatheredBridgeSteelMaterial({
      color: '#39434d',
      roughness: 0.55,
      metalness: 0.45,
      rustAmount: 0.68,
      chipAmount: 0.58,
      waterlineY: -0.45,
    });
    const gateTrimMat = new THREE.MeshStandardMaterial({ color: '#78828a', roughness: 0.5, metalness: 0.5 });
    const cabGlassMat = new THREE.MeshStandardMaterial({ color: '#1d3242', roughness: 0.25, metalness: 0.5 });

    const sp = CHICAGO_LOCK_SPEC;
    const hs = sp.lengthM / 2; // 103.5
    const hw = sp.widthM / 2; // 12.19
    const wallTopY = CHICAGO_WALL_TOP_M; // 2.95 m
    const wallBotY = -8.5;
    const wallH = wallTopY - wallBotY;
    const wallMidY = 0.5 * (wallTopY + wallBotY);

    // 1. North Lock Pier (s = -112..139, t = -24.6..-12.19) + coping + east bullnose
    const nLen = 139 - -112;
    const nMid = 0.5 * (139 + -112);
    const nWid = 24.6 - hw;
    const nZ = -(hw + nWid / 2);
    boxMesh(nLen, wallH, nWid, nMid, wallMidY, nZ, concrete, this.structure);
    boxMesh(nLen, 0.3, nWid + 0.5, nMid, wallTopY + 0.15, nZ, copingMat, this.structure);
    const nNose = new THREE.Mesh(new THREE.CylinderGeometry(nWid / 2, nWid / 2, wallH, 16), concreteDark);
    nNose.position.set(139, wallMidY, nZ);
    this.structure.add(nNose);

    // North Controlling Works dam wall (s = -112..-99, t = -92..-24.6)
    boxMesh(13, wallH + 0.3, 68, -105.5, wallMidY + 0.15, -58.5, concreteDark, this.structure);
    boxMesh(13.6, 0.3, 68.4, -105.5, wallTopY + 0.3, -58.5, copingMat, this.structure);

    // 2. South Lock Pier & long East Lake Guide Pier (s = -112..314, t = 12.19..24.4)
    const sLen = 314 - -112;
    const sMid = 0.5 * (314 + -112);
    const sWid = 24.4 - hw;
    const sZ = hw + sWid / 2;
    boxMesh(sLen, wallH, sWid, sMid, wallMidY, sZ, concrete, this.structure);
    boxMesh(sLen, 0.3, sWid + 0.5, sMid, wallTopY + 0.15, sZ, copingMat, this.structure);
    const eNose = new THREE.Mesh(new THREE.CylinderGeometry(sWid / 2, sWid / 2, wallH, 16), concreteDark);
    eNose.position.set(314, wallMidY, sZ);
    this.structure.add(eNose);
    boxMesh(0.55, 3.6, 0.55, 314, wallTopY + 1.8, sZ, bollardMat, this.structure);
    const eLight = new THREE.Mesh(
      new THREE.SphereGeometry(0.45, 10, 8),
      new THREE.MeshBasicMaterial({ color: '#45d97b' }),
    );
    eLight.position.set(314, wallTopY + 3.85, sZ);
    this.structure.add(eLight);

    // Flared South-West Wing Wall & South Controlling Works seawall
    const addAngledWall = (s0: number, t0: number, s1: number, t1: number, thick: number) => {
      const len = Math.hypot(s1 - s0, t1 - t0);
      const m = new THREE.Mesh(new THREE.BoxGeometry(len, wallH, thick), concreteDark);
      m.position.set(0.5 * (s0 + s1), wallMidY, 0.5 * (t0 + t1));
      m.rotation.y = -Math.atan2(t1 - t0, s1 - s0);
      m.castShadow = true;
      m.receiveShadow = true;
      this.structure.add(m);
    };
    addAngledWall(-275, 35.0, -112, 16.0, 7.6);
    addAngledWall(-252, 110, -242, 32, 12);

    // Chamber floor slab
    boxMesh(sp.lengthM + 10, 1.4, sp.widthM + 4, 0, -7.8, 0, concreteDark, this.structure);

    // Timber/rubber fenders along chamber walls & East guide pier
    boxMesh(sp.lengthM - 10, 0.9, 0.32, 0, 0.25, -hw + 0.16, fenderMat, this.structure);
    boxMesh(sp.lengthM - 10, 0.9, 0.32, 0, 0.25, hw - 0.16, fenderMat, this.structure);
    boxMesh(206, 0.9, 0.38, hs + 106, 0.25, hw - 0.16, fenderMat, this.structure);
    boxMesh(32, 0.9, 0.38, hs + 19, 0.25, -hw + 0.16, fenderMat, this.structure);

    // Yellow Stop Limit Stripes + Wall Bollards
    const stopS = hs - sp.stopMarginM;
    for (const sx of [-stopS, stopS]) {
      boxMesh(1.2, 0.35, 3.2, sx, wallTopY + 0.18, -hw - 1.6, stripeMat, this.structure);
      boxMesh(1.2, 0.35, 3.2, sx, wallTopY + 0.18, hw + 1.6, stripeMat, this.structure);
      boxMesh(0.75, 4.2, 0.3, sx, wallTopY - 2.1, -hw + 0.08, stripeMat, this.structure);
      boxMesh(0.75, 4.2, 0.3, sx, wallTopY - 2.1, hw - 0.08, stripeMat, this.structure);
    }
    for (let bs = -hs + 12; bs <= hs - 12; bs += 24) {
      for (const side of [-1, 1] as const) {
        const bol = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.35, 0.75, 8), bollardMat);
        bol.position.set(bs, wallTopY + 0.45, side * (hw + 1.4));
        this.structure.add(bol);
      }
    }

    // USACE Chicago Lock Control House on South Pier
    boxMesh(18, 4.6, 8.5, 14, wallTopY + 2.3, sZ, concrete, this.structure);
    boxMesh(10, 3.2, 7.2, 14, wallTopY + 6.2, sZ, cabGlassMat, this.structure);
    boxMesh(11, 0.5, 8.0, 14, wallTopY + 8.05, sZ, copingMat, this.structure);

    // 3. Animated 2-leaf miter gates, dedicated water surface, & red/amber/green approach signal towers
    const leafLen = hw / Math.cos(MITER_ANGLE_RAD);
    const gateH = wallTopY - -7.2;
    const gateMidY = 0.5 * (wallTopY + -7.2);

    const makeLeaf = (hingeS: number, wallT: number, dirSign: 1 | -1): THREE.Object3D => {
      const pivot = new THREE.Object3D();
      pivot.position.set(hingeS, 0, wallT);
      const leaf = new THREE.Mesh(new THREE.BoxGeometry(0.95, gateH, leafLen), steelGateMat);
      leaf.position.set(0, gateMidY, dirSign * (leafLen / 2));
      leaf.castShadow = true;
      leaf.receiveShadow = true;
      pivot.add(leaf);
      const walk = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.22, leafLen), gateTrimMat);
      walk.position.set(0, wallTopY + 0.12, dirSign * (leafLen / 2));
      pivot.add(walk);
      this.structure.add(pivot);
      return pivot;
    };

    const westN = makeLeaf(-hs, -hw, 1);
    const westS = makeLeaf(-hs, hw, -1);
    const eastN = makeLeaf(hs, -hw, 1);
    const eastS = makeLeaf(hs, hw, -1);

    const waterGeo = new THREE.PlaneGeometry(sp.lengthM - 0.1, sp.widthM - 0.1, 14, 4);
    waterGeo.rotateX(-Math.PI / 2);
    const waterMat = new THREE.MeshStandardMaterial({
      color: '#184457',
      roughness: 0.22,
      metalness: 0.18,
    });
    const water = new THREE.Mesh(waterGeo, waterMat);
    water.position.set(0, CHICAGO_LAKE_POOL_M, 0);
    water.receiveShadow = true;
    this.structure.add(water);

    const makeSignalPost = (s: number, t: number): SignalHead => {
      boxMesh(0.4, 4.8, 0.4, s, wallTopY + 2.4, t, bollardMat, this.structure);
      boxMesh(0.95, 2.4, 0.8, s, wallTopY + 3.8, t, bollardMat, this.structure);
      const mkBulb = (dy: number, col: string) => {
        const mat = new THREE.MeshBasicMaterial({ color: col });
        for (const side of [-0.42, 0.42]) {
          const b = new THREE.Mesh(new THREE.CircleGeometry(0.24, 12), mat);
          b.position.set(s + side, wallTopY + dy, t);
          b.rotation.y = side > 0 ? Math.PI / 2 : -Math.PI / 2;
          this.structure.add(b);
        }
        return mat;
      };
      return {
        red: mkBulb(4.45, '#441111'),
        amber: mkBulb(3.75, '#443311'),
        green: mkBulb(3.05, '#114422'),
      };
    };

    this.unit = {
      gateRig: { westN, westS, eastN, eastS },
      water,
      waterMat,
      westSig: makeSignalPost(-hs - 12, hw + 1.8),
      eastSig: makeSignalPost(hs + 12, hw + 1.8),
    };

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

    const ch = snap.locks[0];
    if (ch) {
      // Closed miter gates point toward +s (higher Lake Michigan side) and fold open inside the chamber walls.
      this.unit.gateRig.westN.rotation.y = THREE.MathUtils.lerp(MITER_ANGLE_RAD, OPEN_ANGLE_RAD, ch.westGateOpen);
      this.unit.gateRig.westS.rotation.y = THREE.MathUtils.lerp(-MITER_ANGLE_RAD, -OPEN_ANGLE_RAD, ch.westGateOpen);
      this.unit.gateRig.eastN.rotation.y = THREE.MathUtils.lerp(MITER_ANGLE_RAD, -OPEN_ANGLE_RAD, ch.eastGateOpen);
      this.unit.gateRig.eastS.rotation.y = THREE.MathUtils.lerp(-MITER_ANGLE_RAD, OPEN_ANGLE_RAD, ch.eastGateOpen);

      const turbulent = ch.phase === 'transferring' || ch.phase === 'equalizing_entry';
      const ripple = turbulent ? Math.sin(simTime * 5.2) * 0.03 : 0;
      this.unit.water.position.y = ch.waterElevationM + ripple;
      this.unit.waterMat.color.set(turbulent ? '#2a5f70' : '#184457');
      this.unit.waterMat.roughness = turbulent ? 0.48 : 0.22;

      this.updateSignal(this.unit.westSig, ch.westSignal);
      this.updateSignal(this.unit.eastSig, ch.eastSignal);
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

interface ChamberSharedMats {
  concrete: THREE.Material;
  concreteDark: THREE.Material;
  coping: THREE.Material;
  fender: THREE.Material;
  stripe: THREE.Material;
  bollard: THREE.Material;
  steelGate: THREE.Material;
  gateTrim: THREE.Material;
}

function buildStandardChamberUnit(
  sp: LockChamberSpec,
  parent: THREE.Object3D,
  mats: ChamberSharedMats,
  wallTopY: number,
  wallBotY: number,
  initWaterY: number,
  northSignalTopY = wallTopY,
): LockVisualUnit {
  const hs = sp.lengthM / 2;
  const hw = sp.widthM / 2;
  const tc = sp.tCenterM;
  const leafLen = hw / Math.cos(MITER_ANGLE_RAD);
  const gateH = wallTopY - wallBotY;
  const gateMidY = 0.5 * (wallTopY + wallBotY);

  // Chamber floor slab & timber fenders
  boxMesh(sp.lengthM + 10, 1.4, sp.widthM + 4, 0, wallBotY + 0.5, tc, mats.concreteDark, parent);
  boxMesh(sp.lengthM - 12, 0.9, 0.34, 0, initWaterY + 0.5, tc - hw + 0.16, mats.fender, parent);
  boxMesh(sp.lengthM - 12, 0.9, 0.34, 0, initWaterY + 0.5, tc + hw - 0.16, mats.fender, parent);

  // Yellow stop limit stripes & bollards
  const stopS = hs - sp.stopMarginM;
  for (const sx of [-stopS, stopS]) {
    boxMesh(1.3, 0.38, 3.2, sx, wallTopY + 0.2, tc - hw - 1.6, mats.stripe, parent);
    boxMesh(1.3, 0.38, 3.2, sx, wallTopY + 0.2, tc + hw + 1.6, mats.stripe, parent);
    boxMesh(0.8, 5.5, 0.32, sx, wallTopY - 2.75, tc - hw + 0.08, mats.stripe, parent);
    boxMesh(0.8, 5.5, 0.32, sx, wallTopY - 2.75, tc + hw - 0.08, mats.stripe, parent);
  }
  const bollardStep = sp.lengthM > 300 ? 34 : 26;
  for (let bs = -hs + 12; bs <= hs - 12; bs += bollardStep) {
    for (const side of [-1, 1] as const) {
      const bol = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.38, 0.8, 8), mats.bollard);
      bol.position.set(bs, wallTopY + 0.5, tc + side * (hw + 1.4));
      parent.add(bol);
    }
  }

  const makeLeaf = (hingeS: number, wallT: number, dirSign: 1 | -1): THREE.Object3D => {
    const pivot = new THREE.Object3D();
    pivot.position.set(hingeS, 0, wallT);
    const leaf = new THREE.Mesh(new THREE.BoxGeometry(1.05, gateH, leafLen), mats.steelGate);
    leaf.position.set(0, gateMidY, dirSign * (leafLen / 2));
    leaf.castShadow = true;
    leaf.receiveShadow = true;
    pivot.add(leaf);
    const walk = new THREE.Mesh(new THREE.BoxGeometry(1.25, 0.24, leafLen), mats.gateTrim);
    walk.position.set(0, wallTopY + 0.12, dirSign * (leafLen / 2));
    pivot.add(walk);
    parent.add(pivot);
    return pivot;
  };

  const westN = makeLeaf(-hs, tc - hw, 1);
  const westS = makeLeaf(-hs, tc + hw, -1);
  const eastN = makeLeaf(hs, tc - hw, 1);
  const eastS = makeLeaf(hs, tc + hw, -1);

  const waterGeo = new THREE.PlaneGeometry(sp.lengthM - 0.1, sp.widthM - 0.1, 14, 4);
  waterGeo.rotateX(-Math.PI / 2);
  const waterMat = new THREE.MeshStandardMaterial({
    color: '#184457',
    roughness: 0.22,
    metalness: 0.18,
  });
  const water = new THREE.Mesh(waterGeo, waterMat);
  water.position.set(0, initWaterY, tc);
  water.receiveShadow = true;
  parent.add(water);

  const makeSignalPost = (s: number, t: number, baseTopY: number): SignalHead => {
    boxMesh(0.42, 5.0, 0.42, s, baseTopY + 2.5, t, mats.bollard, parent);
    boxMesh(1.0, 2.5, 0.85, s, baseTopY + 4.0, t, mats.bollard, parent);
    const mkBulb = (dy: number, col: string) => {
      const mat = new THREE.MeshBasicMaterial({ color: col });
      for (const side of [-0.45, 0.45]) {
        const b = new THREE.Mesh(new THREE.CircleGeometry(0.25, 12), mat);
        b.position.set(s + side, baseTopY + dy, t);
        b.rotation.y = side > 0 ? Math.PI / 2 : -Math.PI / 2;
        parent.add(b);
      }
      return mat;
    };
    return {
      red: mkBulb(4.7, '#441111'),
      amber: mkBulb(4.0, '#443311'),
      green: mkBulb(3.3, '#114422'),
    };
  };

  return {
    gateRig: { westN, westS, eastN, eastS },
    water,
    waterMat,
    westSig: makeSignalPost(-hs - 14, tc + hw + 1.8, wallTopY),
    eastSig: makeSignalPost(hs + 14, tc + hw + 1.8, northSignalTopY),
  };
}

export class WellandLocksVisual implements LockVisual {
  readonly group = new THREE.Group();
  private readonly units: Partial<Record<LockId, LockVisualUnit>> = {};
  private readonly mooringPos = new Float32Array(4 * 2 * 3);
  private readonly mooringLines: THREE.LineSegments;
  private readonly lineMat: THREE.LineBasicMaterial;

  constructor() {
    const mats: ChamberSharedMats = {
      concrete: createWeatheredConcreteMaterial({ color: '#9ea3a6', variant: 'marine', roughness: 0.9, metalness: 0.02, waterlineY: -999 }),
      concreteDark: createWeatheredConcreteMaterial({ color: '#6b7075', variant: 'marine', roughness: 0.92, waterlineY: -999 }),
      coping: createWeatheredConcreteMaterial({ color: '#bfc4c6', variant: 'sidewalk', roughness: 0.85 }),
      fender: new THREE.MeshStandardMaterial({ color: '#26292d', roughness: 0.9 }),
      stripe: new THREE.MeshStandardMaterial({ color: '#e6b822', roughness: 0.65 }),
      bollard: new THREE.MeshStandardMaterial({ color: '#202428', roughness: 0.55, metalness: 0.4 }),
      steelGate: createWeatheredBridgeSteelMaterial({
        color: '#39434d',
        roughness: 0.55,
        metalness: 0.45,
        rustAmount: 0.68,
        chipAmount: 0.58,
        waterlineY: -999,
      }),
      gateTrim: new THREE.MeshStandardMaterial({ color: '#78828a', roughness: 0.5, metalness: 0.5 }),
    };
    const glassMat = new THREE.MeshStandardMaterial({ color: '#1d3242', roughness: 0.25, metalness: 0.5 });

    const singleLockIds: LockId[] = ['welland-1', 'welland-2', 'welland-3', 'welland-7', 'welland-8'];
    for (const id of singleLockIds) {
      const sp = WELLAND_LOCK_SPECS[id as keyof typeof WELLAND_LOCK_SPECS];
      const frame = sp.frame!;
      const localGrp = new THREE.Group();
      localGrp.position.set(frame.originEast, 0, -frame.originNorth);
      localGrp.rotation.y = (90 - frame.headingDeg) * DEG;
      this.group.add(localGrp);

      const negPool = sp.negPoolM ?? 0;
      const posPool = sp.posPoolM ?? 0;
      const wallTopY = negPool + 2.2;
      const wallBotY = posPool - 10.5;
      const wallH = wallTopY - wallBotY;
      const wallMidY = 0.5 * (wallTopY + wallBotY);
      const hs = sp.lengthM / 2;
      const hw = sp.widthM / 2;

      // Side concrete walls + coping
      boxMesh(sp.lengthM + 26, wallH, 10, 0, wallMidY, -hw - 5, mats.concrete, localGrp);
      boxMesh(sp.lengthM + 26, 0.35, 10.6, 0, wallTopY + 0.17, -hw - 5, mats.coping, localGrp);
      boxMesh(sp.lengthM + 26, wallH, 10, 0, wallMidY, hw + 5, mats.concrete, localGrp);
      boxMesh(sp.lengthM + 26, 0.35, 10.6, 0, wallTopY + 0.17, hw + 5, mats.coping, localGrp);

      // South (-s, upper pool) & North (+s, lower pool) guide approach walls
      const appLen = id === 'welland-8' ? 240 : 210;
      boxMesh(appLen, wallH, 8, -hs - 13 - appLen / 2, wallMidY, -hw - 4, mats.concreteDark, localGrp);
      boxMesh(appLen, 0.32, 8.4, -hs - 13 - appLen / 2, wallTopY + 0.16, -hw - 4, mats.coping, localGrp);

      const nTopY = posPool + 2.4;
      const nH = nTopY - wallBotY;
      const nMidY = 0.5 * (nTopY + wallBotY);
      boxMesh(appLen, nH, 8, hs + 13 + appLen / 2, nMidY, hw + 4, mats.concreteDark, localGrp);
      boxMesh(appLen, 0.32, 8.4, hs + 13 + appLen / 2, nTopY + 0.16, hw + 4, mats.coping, localGrp);

      // Lockmaster control house on east wall
      boxMesh(16, 4.4, 7.5, 18, wallTopY + 2.2, hw + 6.5, mats.concrete, localGrp);
      boxMesh(10, 3.0, 6.2, 18, wallTopY + 5.9, hw + 6.5, glassMat, localGrp);

      if (id === 'welland-3') {
        // Lock 3 St. Catharines Welland Canals Centre observation deck & museum
        boxMesh(62, 7.5, 18, -10, wallTopY + 3.75, hw + 22, mats.concrete, localGrp);
        boxMesh(58, 3.4, 14, -10, wallTopY + 9.2, hw + 22, glassMat, localGrp);
      }

      this.units[id] = buildStandardChamberUnit(sp, localGrp, mats, wallTopY, wallBotY, posPool, nTopY);
    }

    // Twin Flight Locks 4-5-6 (3-step contiguous twin concrete staircase at Thorold)
    const flightSteps: Array<{ frame: typeof WELLAND_FRAME_4; wId: LockId; eId: LockId; northApp: boolean; southApp: boolean }> = [
      { frame: WELLAND_FRAME_4, wId: 'welland-4w', eId: 'welland-4e', northApp: true, southApp: false },
      { frame: WELLAND_FRAME_5, wId: 'welland-5w', eId: 'welland-5e', northApp: false, southApp: false },
      { frame: WELLAND_FRAME_6, wId: 'welland-6w', eId: 'welland-6e', northApp: false, southApp: true },
    ];
    for (const step of flightSteps) {
      const spW = WELLAND_LOCK_SPECS[step.wId as keyof typeof WELLAND_LOCK_SPECS];
      const spE = WELLAND_LOCK_SPECS[step.eId as keyof typeof WELLAND_LOCK_SPECS];
      const grp = new THREE.Group();
      grp.position.set(step.frame.originEast, 0, -step.frame.originNorth);
      grp.rotation.y = (90 - step.frame.headingDeg) * DEG;
      this.group.add(grp);

      const negPool = spW.negPoolM ?? 56.8;
      const posPool = spW.posPoolM ?? 42.6;
      const wallTopY = negPool + 2.2;
      const wallBotY = posPool - 10.5;
      const wallH = wallTopY - wallBotY;
      const wallMidY = 0.5 * (wallTopY + wallBotY);
      const hs = spW.lengthM / 2;
      const hw = spW.widthM / 2;
      const tC = WELLAND_FLIGHT_CHAMBER_T_M;
      const centerPierW = 2 * tC - spW.widthM; // 18.62 m
      const spanLen = spW.lengthM + 36;

      // West outer wall, center promenade pier, and East outer wall
      boxMesh(spanLen, wallH, 10, 0, wallMidY, -tC - hw - 5, mats.concrete, grp);
      boxMesh(spanLen, 0.35, 10.6, 0, wallTopY + 0.17, -tC - hw - 5, mats.coping, grp);
      boxMesh(spanLen, wallH, centerPierW, 0, wallMidY, 0, mats.concrete, grp);
      boxMesh(spanLen, 0.35, centerPierW + 0.5, 0, wallTopY + 0.17, 0, mats.coping, grp);
      boxMesh(spanLen, wallH, 10, 0, wallMidY, tC + hw + 5, mats.concrete, grp);
      boxMesh(spanLen, 0.35, 10.6, 0, wallTopY + 0.17, tC + hw + 5, mats.coping, grp);

      let nTopY = wallTopY;
      if (step.northApp) {
        nTopY = posPool + 2.4;
        const nH = nTopY - wallBotY;
        const nMidY = 0.5 * (nTopY + wallBotY);
        boxMesh(200, nH, centerPierW, hs + 118, nMidY, 0, mats.concreteDark, grp);
        boxMesh(200, 0.32, centerPierW + 0.4, hs + 118, nTopY + 0.16, 0, mats.coping, grp);
        const nNose = new THREE.Mesh(new THREE.CylinderGeometry(centerPierW / 2, centerPierW / 2, nH, 18), mats.concreteDark);
        nNose.position.set(hs + 218, nMidY, 0);
        grp.add(nNose);
      }
      if (step.southApp) {
        boxMesh(200, wallH, centerPierW, -hs - 118, wallMidY, 0, mats.concreteDark, grp);
        boxMesh(200, 0.32, centerPierW + 0.4, -hs - 118, wallTopY + 0.16, 0, mats.coping, grp);
        const sNose = new THREE.Mesh(new THREE.CylinderGeometry(centerPierW / 2, centerPierW / 2, wallH, 18), mats.concreteDark);
        sNose.position.set(-hs - 218, wallMidY, 0);
        grp.add(sNose);
      }

      this.units[step.wId] = buildStandardChamberUnit(spW, grp, mats, wallTopY, wallBotY, posPool, nTopY);
      this.units[step.eId] = buildStandardChamberUnit(spE, grp, mats, wallTopY, wallBotY, posPool, nTopY);
    }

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

    for (const id of WELLAND_LOCK_IDS) {
      const ch = snap.locks.find((l) => l.id === id);
      const unit = this.units[id];
      if (!ch || !unit) continue;

      unit.gateRig.westN.rotation.y = THREE.MathUtils.lerp(-MITER_ANGLE_RAD, OPEN_ANGLE_RAD, ch.westGateOpen);
      unit.gateRig.westS.rotation.y = THREE.MathUtils.lerp(MITER_ANGLE_RAD, -OPEN_ANGLE_RAD, ch.westGateOpen);
      unit.gateRig.eastN.rotation.y = THREE.MathUtils.lerp(-MITER_ANGLE_RAD, -OPEN_ANGLE_RAD, ch.eastGateOpen);
      unit.gateRig.eastS.rotation.y = THREE.MathUtils.lerp(MITER_ANGLE_RAD, OPEN_ANGLE_RAD, ch.eastGateOpen);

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
