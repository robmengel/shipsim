// First-person 3D pilothouse cabin interior mounted at bridgeEye in bridge camera view.
// Supports 5 Great Lakes / naval vessel archetypes, animated & raycast-interactive helm controls,
// open wing doorways, wing walkways, red night chart lamp lighting, and clear eye volume.

import * as THREE from 'three';
import {
  computeControlAngles,
  type PilothouseControlId,
  type PilothouseControlVisualState,
} from './pilothouseControls';
import {
  computePilothouseLighting,
  getPilothouseSpec,
  type PilothouseArchetype,
  type PilothouseLayoutSpec,
  type PilothouseLightingState,
} from './pilothouseSpec';
import { PilothouseDisplays, type PilothouseDisplayInput } from './PilothouseDisplays';
import { PilothouseTextureSet, matTexSpread } from './PilothouseTextures';

export interface PilothouseInteriorOptions {
  shaftCount?: number;
  hasBowThruster?: boolean;
  hasSearchlight?: boolean;
}

export interface PilothouseAnchors {
  chartLampPos: THREE.Vector3;
  helmMount: THREE.Vector3;
  telegraphMount: THREE.Vector3;
  thrusterMount: THREE.Vector3;
  gyroMount: THREE.Vector3;
  overheadRudderMount: THREE.Vector3;
  mfdLeftMount: THREE.Vector3;
  mfdRightMount: THREE.Vector3;
  portWingStand: THREE.Vector3;
  stbdWingStand: THREE.Vector3;
}

interface HighlightableMat {
  mat: THREE.MeshStandardMaterial;
  baseEmissive: number;
  baseIntensity: number;
}

function makeQuadGeo(
  a: THREE.Vector3,
  b: THREE.Vector3,
  c: THREE.Vector3,
  d: THREE.Vector3,
  u0 = 0,
  u1 = 1,
): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array([
    a.x, a.y, a.z,
    b.x, b.y, b.z,
    c.x, c.y, c.z,
    a.x, a.y, a.z,
    c.x, c.y, c.z,
    d.x, d.y, d.z,
  ]);
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([u0, 0, u1, 0, u1, 1, u0, 0, u1, 1, u0, 1]), 2));
  geo.computeVertexNormals();
  return geo;
}

function addBox(
  parent: THREE.Object3D,
  w: number,
  h: number,
  d: number,
  mat: THREE.Material,
  x: number,
  y: number,
  z: number,
  name?: string,
): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  m.castShadow = false;
  m.receiveShadow = false;
  if (name) m.name = name;
  parent.add(m);
  return m;
}

function addCyl(
  parent: THREE.Object3D,
  rTop: number,
  rBot: number,
  h: number,
  mat: THREE.Material,
  x: number,
  y: number,
  z: number,
  segs = 12,
): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(rTop, rBot, h, segs), mat);
  m.position.set(x, y, z);
  parent.add(m);
  return m;
}

function addStrut(
  parent: THREE.Object3D,
  p0: THREE.Vector3,
  p1: THREE.Vector3,
  w: number,
  d: number,
  mat: THREE.Material,
): THREE.Mesh {
  const dir = new THREE.Vector3().subVectors(p1, p0);
  const len = Math.max(dir.length(), 1e-4);
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, len, d), mat);
  m.position.copy(p0).addScaledVector(dir, 0.5);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  parent.add(m);
  return m;
}

export class PilothouseInterior {
  readonly defId: string;
  readonly archetype: PilothouseArchetype;
  readonly spec: PilothouseLayoutSpec;
  readonly wingHalfSpanM: number;
  readonly shaftCount: number;
  readonly hasBowThruster: boolean;
  readonly hasSearchlight: boolean;
  readonly group = new THREE.Group();
  readonly anchors: PilothouseAnchors;
  readonly interactiveTargets: THREE.Object3D[] = [];
  readonly displays = new PilothouseDisplays();
  private readonly textures: PilothouseTextureSet;

  private readonly glassMat: THREE.MeshStandardMaterial;
  private readonly glassWeatherMat: THREE.MeshStandardMaterial;
  private readonly lampMat: THREE.MeshStandardMaterial;
  private readonly hitMat: THREE.MeshBasicMaterial;
  private readonly gaugeMats: THREE.MeshStandardMaterial[] = [];
  private readonly mfdScreenMats: THREE.MeshStandardMaterial[] = [];
  private readonly ownedTextures: THREE.Texture[] = [];
  private readonly highlightMats = new Map<PilothouseControlId, HighlightableMat[]>();
  private hoveredControl: PilothouseControlId | null = null;

  // Animated 3D control pivots (Milestone 10B)
  private readonly helmPivot: THREE.Group;
  private readonly telegraphPortPivot: THREE.Group;
  private readonly telegraphStbdPivot: THREE.Group | null;
  private readonly thrusterPivot: THREE.Group | null;
  private readonly hornHandleGroup: THREE.Group;
  private readonly hornRestY: number;
  private readonly searchlightCrankPivot: THREE.Group | null;
  private readonly searchlightLedMat: THREE.MeshStandardMaterial | null;
  private readonly apSwitchPivot: THREE.Group;
  private readonly apLedMat: THREE.MeshStandardMaterial;

  // Milestone 10C: wipers, Kent spin screen & wiper switch
  private readonly spinScreenPivot: THREE.Group | null = null;
  private readonly wiperPivots: THREE.Group[] = [];
  private readonly wiperSwitchPivot: THREE.Group;
  private readonly wiperLedMat: THREE.MeshStandardMaterial;

  private controlsInitialized = false;
  private curHelmRot = 0;
  private curTelePort = 0;
  private curTeleStbd = 0;
  private curThruster = 0;
  private curHornPull = 0;
  private curSlYaw = 0;
  private curSlPitch = 0;
  private curApRot = -0.55;

  constructor(
    defId: string,
    wingHalfSpanM: number,
    opts: PilothouseInteriorOptions = {},
  ) {
    this.defId = defId;
    this.spec = getPilothouseSpec(defId);
    this.archetype = this.spec.archetype;
    this.wingHalfSpanM = wingHalfSpanM;
    this.shaftCount = Math.max(1, opts.shaftCount ?? 1);
    this.hasBowThruster = opts.hasBowThruster ?? true;
    this.hasSearchlight = opts.hasSearchlight ?? true;
    this.group.name = `pilothouse:${defId}`;
    this.group.visible = false;

    const p = this.spec.palette;
    this.textures = new PilothouseTextureSet(this.archetype, p);
    const tx = this.textures;

    const mDeck = new THREE.MeshStandardMaterial({
      color: tx.deckTex ? 0xffffff : p.deck,
      ...matTexSpread(tx.deckTex, tx.deckBumpTex, 0.022),
      roughness: this.archetype === 'classic_laker' ? 0.62 : 0.78,
      metalness: this.archetype === 'tug_360' || this.archetype === 'naval_open' ? 0.28 : 0.08,
    });
    const mWingDeck = new THREE.MeshStandardMaterial({
      color: p.wingDeck,
      roughness: 0.84,
      metalness: 0.14,
    });
    const mWall = new THREE.MeshStandardMaterial({
      color: tx.wallTex ? 0xffffff : p.lowerWall,
      ...matTexSpread(tx.wallTex, tx.wallBumpTex, 0.018),
      roughness: this.archetype === 'classic_laker' ? 0.48 : 0.66,
      metalness: this.archetype === 'classic_laker' ? 0.06 : 0.24,
    });
    const mTrim = new THREE.MeshStandardMaterial({
      color: p.upperTrim,
      roughness: 0.62,
      metalness: 0.15,
    });
    const mMullion = new THREE.MeshStandardMaterial({
      color: p.mullion,
      roughness: 0.52,
      metalness: 0.36,
    });
    const mConsoleTop = new THREE.MeshStandardMaterial({
      color: tx.consoleTex ? 0xffffff : p.consoleTop,
      ...matTexSpread(tx.consoleTex, tx.consoleBumpTex, 0.012),
      roughness: this.archetype === 'classic_laker' ? 0.38 : 0.54,
      metalness: this.archetype === 'classic_laker' ? 0.1 : 0.22,
    });
    const mConsoleBody = new THREE.MeshStandardMaterial({
      color: tx.consoleTex ? 0xd8d8d8 : p.consoleBody,
      ...matTexSpread(tx.consoleTex, tx.consoleBumpTex, 0.014),
      roughness: 0.6,
      metalness: this.archetype === 'classic_laker' ? 0.08 : 0.26,
    });
    const mMetal = new THREE.MeshStandardMaterial({
      color: p.metal,
      roughness: 0.26,
      metalness: 0.82,
    });
    const mBrass = new THREE.MeshStandardMaterial({
      color: '#d2a241',
      roughness: 0.24,
      metalness: 0.86,
    });
    const mBrushedSteel = new THREE.MeshStandardMaterial({
      color: '#aeb8c2',
      roughness: 0.3,
      metalness: 0.82,
    });
    const mLeather = new THREE.MeshStandardMaterial({
      color: '#1b1e23',
      roughness: 0.62,
      metalness: 0.05,
    });
    const mAccent = new THREE.MeshStandardMaterial({
      color: p.accent,
      roughness: 0.44,
      metalness: 0.34,
    });
    const mRail = new THREE.MeshStandardMaterial({
      color: p.railCap,
      roughness: 0.42,
      metalness: 0.24,
    });
    const mSeat = new THREE.MeshStandardMaterial({
      color: '#1f2328',
      roughness: 0.72,
      metalness: 0.08,
    });

    this.glassMat = new THREE.MeshStandardMaterial({
      color: p.glassTint,
      transparent: true,
      opacity: 0.12,
      depthWrite: false,
      roughness: 0.08,
      metalness: 0.22,
      side: THREE.DoubleSide,
    });
    this.glassWeatherMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      roughness: 0.15,
      metalness: 0.05,
      side: THREE.DoubleSide,
      ...(this.displays.weatherTex ? { map: this.displays.weatherTex } : {}),
    });
    this.lampMat = new THREE.MeshStandardMaterial({
      color: 0xffd7b0,
      emissive: 0xffe1b8,
      emissiveIntensity: 0.45,
      roughness: 0.25,
      metalness: 0.05,
    });
    this.hitMat = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });

    const makeGaugeMat = (baseColor: number) => {
      const mat = new THREE.MeshStandardMaterial({
        color: 0x101820,
        emissive: baseColor,
        emissiveIntensity: 0.35,
        roughness: 0.2,
        metalness: 0.15,
      });
      this.gaugeMats.push(mat);
      return mat;
    };

    const makeScreenMat = (tex: THREE.CanvasTexture | null, fallbackHex: number) => {
      const mat = new THREE.MeshStandardMaterial({
        color: tex ? 0x05080a : 0x101820,
        ...(tex
          ? { map: tex, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.88 }
          : { emissive: fallbackHex, emissiveIntensity: 0.35 }),
        roughness: 0.18,
        metalness: 0.12,
      });
      this.mfdScreenMats.push(mat);
      return mat;
    };

    const makeBacklitMat = (tex: THREE.CanvasTexture | null, fallbackHex: number) => {
      const mat = new THREE.MeshStandardMaterial({
        color: tex ? 0x14181c : 0x182028,
        ...(tex
          ? { map: tex, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.72 }
          : { emissive: fallbackHex, emissiveIntensity: 0.3 }),
        roughness: 0.26,
        metalness: 0.16,
      });
      this.mfdScreenMats.push(mat);
      return mat;
    };

    const makeCtrlMat = (id: PilothouseControlId, color: string | number, rough = 0.32, metal = 0.65) => {
      const mat = new THREE.MeshStandardMaterial({
        color,
        emissive: 0x000000,
        emissiveIntensity: 0,
        roughness: rough,
        metalness: metal,
      });
      const list = this.highlightMats.get(id) ?? [];
      list.push({ mat, baseEmissive: 0x000000, baseIntensity: 0 });
      this.highlightMats.set(id, list);
      return mat;
    };

    const registerHitBox = (
      id: PilothouseControlId,
      w: number,
      h: number,
      d: number,
      x: number,
      y: number,
      z: number,
    ) => {
      const hit = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), this.hitMat);
      hit.position.set(x, y, z);
      hit.name = `hit:${id}`;
      hit.userData.pilothouseControl = id;
      this.group.add(hit);
      this.interactiveTargets.push(hit);
    };

    const s = this.spec;
    const hw = s.cabinHalfW;
    const doorForeZ = -0.42;
    const doorAftZ = 0.42;
    const rakeD = Math.tan(s.glassRakeRad) * (s.headerY - s.sillY);
    const frontConsoleZ = s.frontZ + 0.28;
    const wheelZ = s.frontZ + 0.44;
    const topSafeY = Math.min(s.sillY - 0.02, -0.34);

    // 1. Interior cabin floor
    addBox(
      this.group,
      hw * 2,
      0.1,
      s.aftZ - s.frontZ + 0.24,
      mDeck,
      0,
      s.floorY - 0.05,
      (s.frontZ + s.aftZ) * 0.5,
      'floor',
    );

    // 2. Wrap-around forward apron, sill, slanted panoramic glazing, mullions & header
    const segs = s.windowSegments;
    const botPts: THREE.Vector3[] = [];
    const topPts: THREE.Vector3[] = [];
    for (let i = 0; i <= segs; i++) {
      const u = i / segs;
      const angle = Math.PI - u * Math.PI;
      const nx = Math.cos(angle);
      const nz = -Math.sin(angle);
      const bx = nx * hw;
      const bz = doorForeZ + nz * (doorForeZ - s.frontZ);
      botPts.push(new THREE.Vector3(bx, s.sillY, bz));
      topPts.push(new THREE.Vector3(bx + nx * rakeD, s.headerY, bz + nz * rakeD));
    }

    for (let i = 0; i < segs; i++) {
      const b0 = botPts[i]!;
      const b1 = botPts[i + 1]!;
      const t0 = topPts[i]!;
      const t1 = topPts[i + 1]!;

      const f0 = new THREE.Vector3(b0.x, s.floorY, b0.z);
      const f1 = new THREE.Vector3(b1.x, s.floorY, b1.z);
      this.group.add(new THREE.Mesh(makeQuadGeo(f0, f1, b1, b0), mWall));

      const glassMesh = new THREE.Mesh(makeQuadGeo(b0, b1, t1, t0), this.glassMat);
      glassMesh.name = 'glass';
      this.group.add(glassMesh);

      const mx = (b0.x + b1.x) * 0.5;
      const mz = (b0.z + b1.z) * 0.5 - doorForeZ;
      const mLen = Math.max(Math.hypot(mx, mz), 1e-4);
      const inOff = new THREE.Vector3((-mx / mLen) * 0.025, 0, (-mz / mLen) * 0.025);
      const weatherMesh = new THREE.Mesh(
        makeQuadGeo(
          b0.clone().add(inOff),
          b1.clone().add(inOff),
          t1.clone().add(inOff),
          t0.clone().add(inOff),
          i / segs,
          (i + 1) / segs,
        ),
        this.glassWeatherMat,
      );
      weatherMesh.name = 'glass_weather';
      this.group.add(weatherMesh);

      addStrut(this.group, b0, b1, 0.08, 0.14, mConsoleTop);
      const r0 = b0.clone().setY(s.sillY - 0.01).multiplyScalar(0.97);
      const r1 = b1.clone().setY(s.sillY - 0.01).multiplyScalar(0.97);
      r0.y = s.sillY - 0.01;
      r1.y = s.sillY - 0.01;
      if (this.archetype !== 'conning_tower') {
        addStrut(this.group, r0, r1, 0.025, 0.025, mMetal);
      }

      if (s.hasRoof || this.archetype === 'naval_open') {
        const h0 = t0.clone().setY(s.headerY + 0.06);
        const h1 = t1.clone().setY(s.headerY + 0.06);
        this.group.add(new THREE.Mesh(makeQuadGeo(t0, t1, h1, h0), mTrim));
        addStrut(this.group, t0, t1, 0.07, 0.09, mMullion);
      }
    }

    const mullionThick = this.archetype === 'conning_tower' ? 0.045 : 0.055;
    for (let i = 0; i <= segs; i++) {
      const b = botPts[i]!;
      const t = topPts[i]!;
      if (s.hasRoof || this.archetype === 'naval_open') {
        addStrut(this.group, b, t, mullionThick, mullionThick + 0.02, mMullion);
      } else {
        const mid = b.clone().lerp(t, 0.35);
        addStrut(this.group, b, mid, mullionThick, mullionThick, mMullion);
      }
    }

    // Side enclosure: open wing doorways only when vessel has bridge wings; otherwise enclosed side wall + window.
    for (const side of [-1, 1] as const) {
      const x = side * hw;
      const aftLen = Math.max(0.2, s.aftZ - doorAftZ);
      const wallH = s.sillY - s.floorY;
      addBox(this.group, 0.09, wallH, aftLen, mWall, x, s.floorY + wallH * 0.5, doorAftZ + aftLen * 0.5);
      if (s.hasBridgeWings) {
        if (s.hasRoof) {
          addStrut(
            this.group,
            new THREE.Vector3(x, s.floorY, doorForeZ),
            new THREE.Vector3(x + side * rakeD, s.headerY, doorForeZ),
            0.07,
            0.08,
            mMullion,
          );
          addStrut(
            this.group,
            new THREE.Vector3(x, s.floorY, doorAftZ),
            new THREE.Vector3(x, s.headerY, doorAftZ),
            0.07,
            0.08,
            mMullion,
          );
          addBox(this.group, 0.14, 0.14, doorAftZ - doorForeZ + 0.14, mTrim, x, s.headerY + 0.06, 0);
        }
      } else {
        const doorLen = doorAftZ - doorForeZ;
        addBox(this.group, 0.09, wallH, doorLen, mWall, x, s.floorY + wallH * 0.5, 0);
        addStrut(
          this.group,
          new THREE.Vector3(x, s.sillY, doorForeZ),
          new THREE.Vector3(x, s.sillY, doorAftZ),
          0.08,
          0.14,
          mConsoleTop,
        );
        if (s.hasRoof) {
          const sideGlass = new THREE.Mesh(
            makeQuadGeo(
              new THREE.Vector3(x, s.sillY, doorForeZ),
              new THREE.Vector3(x, s.sillY, doorAftZ),
              new THREE.Vector3(x, s.headerY, doorAftZ),
              new THREE.Vector3(x, s.headerY, doorForeZ),
            ),
            this.glassMat,
          );
          sideGlass.name = 'glass';
          this.group.add(sideGlass);
          addBox(this.group, 0.14, 0.14, doorLen + 0.14, mTrim, x, s.headerY + 0.06, 0);
          addStrut(
            this.group,
            new THREE.Vector3(x, s.sillY, doorAftZ),
            new THREE.Vector3(x, s.headerY, doorAftZ),
            0.06,
            0.06,
            mMullion,
          );
        }
      }
    }

    // Rear enclosure
    if (s.hasAftBulkhead) {
      const bhH = s.ceilingY - s.floorY;
      addBox(this.group, hw * 2, bhH, 0.1, mWall, 0, s.floorY + bhH * 0.5, s.aftZ, 'aft_bulkhead');
    } else if (this.archetype === 'tug_360') {
      const wallH = s.sillY - s.floorY;
      addBox(this.group, hw * 2, wallH, 0.08, mWall, 0, s.floorY + wallH * 0.5, s.aftZ);
      const aftGlass = new THREE.Mesh(
        makeQuadGeo(
          new THREE.Vector3(hw, s.sillY, s.aftZ),
          new THREE.Vector3(-hw, s.sillY, s.aftZ),
          new THREE.Vector3(-hw, s.headerY, s.aftZ),
          new THREE.Vector3(hw, s.headerY, s.aftZ),
        ),
        this.glassMat,
      );
      aftGlass.name = 'glass_aft';
      this.group.add(aftGlass);
      for (const mx of [-hw, -hw * 0.35, hw * 0.35, hw]) {
        addStrut(
          this.group,
          new THREE.Vector3(mx, s.sillY, s.aftZ),
          new THREE.Vector3(mx, s.headerY, s.aftZ),
          0.055,
          0.055,
          mMullion,
        );
      }
    } else {
      const railH = Math.max(0.28, s.sillY - s.floorY);
      addBox(this.group, hw * 2, railH, 0.08, mWall, 0, s.floorY + railH * 0.5, s.aftZ);
      addBox(this.group, hw * 2, 0.04, 0.1, mRail, 0, s.sillY, s.aftZ);
    }

    // 3. Overhead deckhead, beams, soffit, rudder repeater bezel & speaker
    const overheadRudderMount = new THREE.Vector3(0, s.headerY + 0.01, s.frontZ + 0.22);
    const mRadarScr = makeScreenMat(this.displays.mfdRadarTex, 0x3ad98b);
    const mSounderScr = makeScreenMat(this.displays.mfdSounderTex, 0x45d6ff);
    const mEcdisScr = makeScreenMat(this.displays.mfdEcdisTex, 0x62b8e8);
    const mGyroScr = makeScreenMat(this.displays.gyroTex, 0xffe0a3);
    const mRudderScr = makeScreenMat(this.displays.rudderTex, 0x5ad8ff);
    const mWingScr = makeScreenMat(this.displays.wingRepeaterTex, 0x5ad8ff);
    const mSwitchBank = makeBacklitMat(tx.switchBankTex, 0x45d6ff);
    const mEngineGauge = makeBacklitMat(tx.engineGaugeTex, 0x4ee09c);
    const mClockBaro = makeBacklitMat(tx.clockBarometerTex, 0xf2d99a);
    const mApLegend = makeBacklitMat(tx.apLegendTex, 0x5ee08a);
    const mWiperLegend = makeBacklitMat(tx.wiperLegendTex, 0x5ad8ff);
    const mThrScale = makeBacklitMat(tx.thrusterScaleTex, 0x3fa7e0);
    const mTeleScale = makeBacklitMat(tx.telegraphScaleTex, 0x5ee08a);
    const mChadDial = new THREE.MeshStandardMaterial({
      color: tx.chadburnDialTex ? 0xffffff : 0xf2ecda,
      ...(tx.chadburnDialTex
        ? { map: tx.chadburnDialTex, emissive: 0xffe4b0, emissiveMap: tx.chadburnDialTex, emissiveIntensity: 0.35 }
        : { emissive: 0xffd282, emissiveIntensity: 0.25 }),
      roughness: 0.28,
      metalness: 0.08,
    });
    this.mfdScreenMats.push(mChadDial);

    const addHoodedMfd = (
      id: PilothouseControlId,
      mat: THREE.MeshStandardMaterial,
      w: number,
      h: number,
      x: number,
      y: number,
      z: number,
      rotX: number,
      bezelMat: THREE.Material,
    ) => {
      const grp = new THREE.Group();
      grp.position.set(x, y, z);
      grp.rotation.set(rotX, 0, 0);
      addBox(grp, w + 0.05, h + 0.05, 0.022, bezelMat, 0, 0, -0.014);
      const plane = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
      plane.position.set(0, 0, 0.002);
      grp.add(plane);
      // Anti-glare hood top + side cheeks
      addBox(grp, w + 0.055, 0.012, 0.055, bezelMat, 0, h * 0.5 + 0.02, 0.018);
      addBox(grp, 0.012, h + 0.04, 0.048, bezelMat, -(w * 0.5 + 0.02), 0, 0.014);
      addBox(grp, 0.012, h + 0.04, 0.048, bezelMat, w * 0.5 + 0.02, 0, 0.014);
      // Power LED dot
      const led = new THREE.Mesh(
        new THREE.SphereGeometry(0.006, 6, 6),
        new THREE.MeshBasicMaterial({ color: 0x3bd680 }),
      );
      led.position.set(w * 0.42, -(h * 0.5 + 0.014), 0.006);
      grp.add(led);
      this.group.add(grp);
      registerHitBox(id, w + 0.08, Math.max(0.18, h * 0.8), Math.max(0.18, h * 0.8), x, y, z);
    };

    const addBridgeChair = (cx: number, cz: number, isClassic: boolean) => {
      if (isClassic) {
        // High wooden captain's stool with brass footrest ring
        addCyl(this.group, 0.045, 0.058, 0.62, mConsoleTop, cx, s.floorY + 0.31, cz, 10);
        const footRing = new THREE.Mesh(new THREE.TorusGeometry(0.17, 0.01, 8, 18), mBrass);
        footRing.rotation.x = Math.PI / 2;
        footRing.position.set(cx, s.floorY + 0.22, cz);
        this.group.add(footRing);
        addCyl(this.group, 0.19, 0.18, 0.055, mLeather, cx, s.floorY + 0.64, cz, 16);
        addBox(this.group, 0.32, 0.22, 0.045, mLeather, cx, s.floorY + 0.82, cz + 0.16);
        return;
      }
      // Suspension marine captain's chair with slide rails, footrest ring, lumbar back, headrest & armrests
      addBox(this.group, 0.34, 0.025, 0.54, mBrushedSteel, cx, s.floorY + 0.0125, cz);
      addCyl(this.group, 0.055, 0.085, 0.46, mMullion, cx, s.floorY + 0.24, cz, 10);
      const footRing = new THREE.Mesh(new THREE.TorusGeometry(0.19, 0.012, 8, 18), mBrushedSteel);
      footRing.rotation.x = Math.PI / 2;
      footRing.position.set(cx, s.floorY + 0.18, cz);
      this.group.add(footRing);
      addBox(this.group, 0.48, 0.09, 0.46, mSeat, cx, s.floorY + 0.5, cz);
      addBox(this.group, 0.46, 0.54, 0.1, mSeat, cx, s.floorY + 0.81, cz + 0.2);
      // Side lumbar bolsters & padded headrest
      for (const sd of [-1, 1] as const) {
        addBox(this.group, 0.06, 0.42, 0.14, mLeather, cx + sd * 0.24, s.floorY + 0.78, cz + 0.14);
        addBox(this.group, 0.06, 0.04, 0.32, mLeather, cx + sd * 0.25, s.floorY + 0.67, cz + 0.02);
      }
      addBox(this.group, 0.28, 0.15, 0.08, mLeather, cx, s.floorY + 1.14, cz + 0.21);
    };

    if (s.hasRoof) {
      addBox(
        this.group,
        hw * 2 + 0.36,
        0.09,
        s.aftZ - s.frontZ + 0.42,
        mTrim,
        0,
        s.ceilingY,
        (s.frontZ + s.aftZ) * 0.5,
        'ceiling',
      );
      for (const bz of [s.frontZ + 0.52, -0.05, s.aftZ - 0.25]) {
        addBox(this.group, hw * 2 + 0.12, 0.07, 0.08, this.archetype === 'classic_laker' ? mConsoleTop : mMullion, 0, s.ceilingY - 0.06, bz);
      }
      // Overhead soffit eyebrow housing with rudder repeater + ship's clock & barometer
      addBox(this.group, hw * 1.45, 0.12, 0.3, mConsoleBody, 0, s.headerY + 0.1, s.frontZ + 0.22);
      const rudHousing = new THREE.Group();
      rudHousing.position.set(overheadRudderMount.x, overheadRudderMount.y, overheadRudderMount.z);
      rudHousing.rotation.x = 0.22;
      addBox(rudHousing, 0.56, 0.12, 0.14, this.archetype === 'classic_laker' ? mConsoleTop : mMullion, 0, 0, 0);
      const rudPlane = new THREE.Mesh(new THREE.PlaneGeometry(0.46, 0.095), mRudderScr);
      rudPlane.position.set(0, 0, 0.074);
      rudHousing.add(rudPlane);
      this.group.add(rudHousing);

      const cbX = Math.min(hw - 0.48, 0.62);
      const cbBox = new THREE.Group();
      cbBox.position.set(cbX, overheadRudderMount.y + 0.01, overheadRudderMount.z);
      cbBox.rotation.x = 0.22;
      addBox(cbBox, 0.34, 0.16, 0.12, this.archetype === 'classic_laker' ? mConsoleTop : mMullion, 0, 0, 0);
      const cbPlane = new THREE.Mesh(new THREE.PlaneGeometry(0.28, 0.14), mClockBaro);
      cbPlane.position.set(0, 0, 0.064);
      cbBox.add(cbPlane);
      this.group.add(cbBox);

      // Overhead intercom speaker + twin ceiling dome fixtures
      addBox(this.group, 0.22, 0.12, 0.16, mConsoleBody, -Math.min(hw - 0.4, 0.72), s.ceilingY - 0.1, s.frontZ + 0.42);
      for (const lx of [-0.9, 0.9]) {
        if (Math.abs(lx) < hw - 0.2) {
          addCyl(this.group, 0.07, 0.08, 0.025, this.archetype === 'classic_laker' ? mBrass : mBrushedSteel, lx, s.ceilingY - 0.05, 0.18, 12);
        }
      }
      // Subtle tinted pull-down sun-glare visor slats tucked cleanly along headerY
      const visorMat = new THREE.MeshStandardMaterial({
        color: '#0e161d',
        transparent: true,
        opacity: 0.42,
        roughness: 0.2,
        depthWrite: false,
      });
      for (const vx of [-0.55, 0, 0.55]) {
        const visor = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.055, 0.012), visorMat);
        visor.position.set(vx, s.headerY - 0.02, s.frontZ - rakeD + 0.09);
        visor.rotation.x = -0.35;
        this.group.add(visor);
      }
    } else if (this.archetype === 'naval_open') {
      addBox(this.group, hw * 1.92, 0.06, 0.52, mTrim, 0, s.headerY + 0.05, s.frontZ + 0.22);
      for (const side of [-1, 1] as const) {
        addStrut(
          this.group,
          new THREE.Vector3(side * (hw * 0.56), s.headerY - 0.01, s.frontZ + 0.36),
          new THREE.Vector3(side * (hw * 0.56), s.headerY - 0.01, s.frontZ + 0.62),
          0.028,
          0.028,
          mBrushedSteel,
        );
        // Tubular aluminum roll-cage overhead tie-downs
        addStrut(
          this.group,
          new THREE.Vector3(side * hw, s.headerY, doorForeZ),
          new THREE.Vector3(side * hw, s.headerY + 0.04, s.aftZ - 0.12),
          0.036,
          0.036,
          mBrushedSteel,
        );
      }
    }

    // 3B. Kent Clear-View Spin Screen (classic_laker) or Dual Windshield Wipers
    if (this.archetype === 'classic_laker') {
      const cIdx = Math.floor(segs / 2);
      const cx = (botPts[cIdx]!.x + botPts[cIdx + 1]!.x + topPts[cIdx]!.x + topPts[cIdx + 1]!.x) * 0.25;
      const cy = (s.sillY + s.headerY) * 0.5 + 0.02;
      const cz = s.frontZ + 0.04;
      const spinMount = new THREE.Group();
      spinMount.position.set(cx, cy, cz);
      spinMount.rotation.x = -s.glassRakeRad;
      this.spinScreenPivot = new THREE.Group();
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.21, 0.015, 8, 24), mMetal);
      const boss = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.036, 0.035, 12), mMetal);
      boss.rotation.x = Math.PI / 2;
      const glint = new THREE.Mesh(
        new THREE.BoxGeometry(0.38, 0.012, 0.008),
        new THREE.MeshBasicMaterial({ color: 0xdeecf5, transparent: true, opacity: 0.42 }),
      );
      this.spinScreenPivot.add(ring, boss, glint);
      spinMount.add(this.spinScreenPivot);
      this.group.add(spinMount);
    } else if (this.archetype !== 'conning_tower') {
      const wiperLen = (s.headerY - s.sillY) * 0.58;
      const bladeLen = wiperLen * 0.58;
      const mWiper = new THREE.MeshStandardMaterial({ color: '#14181c', roughness: 0.55, metalness: 0.5 });
      for (const uFrac of [0.41, 0.59]) {
        const angle = Math.PI - uFrac * Math.PI;
        const nx = Math.cos(angle);
        const nz = -Math.sin(angle);
        const bx = nx * hw;
        const bz = doorForeZ + nz * (doorForeZ - s.frontZ);
        const tx = bx + nx * rakeD;
        const tz = bz + nz * rakeD;
        const tH = 0.9;
        const px = bx + (tx - bx) * tH - nx * 0.038;
        const py = s.sillY + (s.headerY - s.sillY) * tH;
        const pz = bz + (tz - bz) * tH - nz * 0.038;

        const wMount = new THREE.Group();
        wMount.position.set(px, py, pz);
        wMount.rotation.x = -s.glassRakeRad;
        const wPiv = new THREE.Group();
        wPiv.rotation.z = -0.68;
        addBox(wPiv, 0.014, wiperLen, 0.014, mWiper, 0, -wiperLen * 0.5, 0);
        addBox(wPiv, 0.012, bladeLen, 0.022, mWiper, 0, -wiperLen * 0.82, 0.006);
        wMount.add(wPiv);
        this.group.add(wMount);
        this.wiperPivots.push(wPiv);
      }
    }

    // 4. Archetype-specific static console bodies & MFD bays (strictly below sillY!)
    const consoleH = s.sillY - s.floorY;
    const helmMount = new THREE.Vector3(0, topSafeY - 0.18, wheelZ);
    const telegraphMount = new THREE.Vector3(0.68, topSafeY - 0.18, frontConsoleZ + 0.04);
    const thrusterMount = new THREE.Vector3(-0.48, topSafeY - 0.14, frontConsoleZ + 0.08);
    const gyroMount = new THREE.Vector3(0, topSafeY - 0.05, frontConsoleZ - 0.08);
    const mfdLeftMount = new THREE.Vector3(-0.62, topSafeY - 0.06, frontConsoleZ - 0.04);
    const mfdRightMount = new THREE.Vector3(0.62, topSafeY - 0.06, frontConsoleZ - 0.04);
    let apPos = new THREE.Vector3(-0.28, topSafeY - 0.06, frontConsoleZ + 0.08);
    let wiperPos = new THREE.Vector3(0.28, topSafeY - 0.06, frontConsoleZ + 0.08);

    const mountScreen = (
      id: PilothouseControlId,
      mat: THREE.MeshStandardMaterial,
      w: number,
      h: number,
      x: number,
      y: number,
      z: number,
      rotX: number,
      rotY = 0,
    ) => {
      const plane = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
      plane.position.set(x, y, z);
      plane.rotation.set(rotX, rotY, 0);
      this.group.add(plane);
      registerHitBox(id, w + 0.08, Math.max(0.18, h * 0.8), Math.max(0.18, h * 0.8), x, y, z);
    };

    const isDeskConsole =
      this.archetype === 'modern_panoramic' ||
      this.archetype === 'tug_360' ||
      this.archetype === 'naval_open';
    let deskTopY = topSafeY - 0.14;
    let openCtrlZ = frontConsoleZ + 0.1;

    if (this.archetype === 'classic_laker') {
      // Brass baseboard kickplate along side/aft walls & brass storm-rail stanchions along front sill
      addBox(this.group, hw * 1.98, 0.09, 0.02, mBrass, 0, s.floorY + 0.045, s.aftZ - 0.055);
      for (let i = 1; i < segs; i++) {
        const bp = botPts[i]!;
        addCyl(this.group, 0.012, 0.012, 0.05, mBrass, bp.x * 0.97, s.sillY - 0.025, bp.z * 0.97, 8);
      }

      // Mahogany telemotor helm stand with recessed brass trim border
      const standH = consoleH * 0.84;
      const helmStandTopY = s.floorY + standH;
      addBox(this.group, 0.46, standH, 0.32, mConsoleBody, 0, s.floorY + standH * 0.5, wheelZ, 'console_body');
      addBox(this.group, 0.48, 0.028, 0.34, mBrass, 0, s.floorY + 0.014, wheelZ);
      addBox(this.group, 0.48, 0.026, 0.34, mConsoleTop, 0, helmStandTopY - 0.013, wheelZ);
      for (const sd of [-1, 1] as const) {
        addBox(this.group, 0.016, standH - 0.05, 0.016, mBrass, sd * 0.228, s.floorY + standH * 0.5, wheelZ + 0.158);
      }
      const steerShaft = addCyl(this.group, 0.024, 0.028, 0.14, mBrass, 0, -0.67, wheelZ + 0.22, 12);
      steerShaft.rotation.x = Math.PI / 2 - 0.22;
      addCyl(this.group, 0.042, 0.048, 0.025, mBrass, 0, -0.68, wheelZ + 0.165, 12).rotation.x = Math.PI / 2;
      helmMount.set(0, -0.67, wheelZ + 0.29);

      // Authentic domed brass Kelvin compass binnacle & soft-iron corrector spheres
      const binZ = frontConsoleZ - 0.16;
      const binnacle = addCyl(this.group, 0.14, 0.19, consoleH * 0.82, mConsoleBody, 0, s.floorY + consoleH * 0.41, binZ, 16);
      binnacle.name = 'console_body';
      addCyl(this.group, 0.2, 0.21, 0.03, mBrass, 0, s.floorY + 0.015, binZ, 16);
      addCyl(this.group, 0.165, 0.145, 0.15, mBrass, 0, topSafeY - 0.12, binZ, 18);
      // Curved brass arms holding port red & starboard green corrector spheres
      for (const sd of [-1, 1] as const) {
        addBox(this.group, 0.11, 0.024, 0.032, mBrass, sd * 0.18, topSafeY - 0.14, binZ);
        const sph = new THREE.Mesh(
          new THREE.SphereGeometry(0.072, 14, 12),
          new THREE.MeshStandardMaterial({ color: sd < 0 ? '#b82a22' : '#1b7a40', roughness: 0.28, metalness: 0.22 }),
        );
        sph.position.set(sd * 0.24, topSafeY - 0.14, binZ);
        this.group.add(sph);
      }
      const card = new THREE.Mesh(new THREE.CylinderGeometry(0.115, 0.115, 0.02, 20), mBrass);
      card.position.set(0, topSafeY - 0.04, binZ);
      const gyroDial = new THREE.Mesh(new THREE.CircleGeometry(0.108, 24), mGyroScr);
      gyroDial.rotation.x = -Math.PI / 2;
      gyroDial.position.set(0, topSafeY - 0.028, binZ);
      // Half-dome brass binnacle hood over forward rim (leaves viewing cutout facing eye)
      const hoodGeo = new THREE.SphereGeometry(0.125, 16, 10, Math.PI, Math.PI, 0, Math.PI * 0.45);
      const binHood = new THREE.Mesh(hoodGeo, mBrass);
      binHood.position.set(0, topSafeY - 0.045, binZ);
      this.group.add(card, gyroDial, binHood);
      gyroMount.set(0, topSafeY - 0.028, binZ);

      // Backlit brass-framed engine gauges & switchboard flanking the binnacle apron
      const engPl = new THREE.Mesh(new THREE.PlaneGeometry(0.32, 0.12), mEngineGauge);
      engPl.position.set(-0.42, topSafeY - 0.1, frontConsoleZ - 0.24);
      engPl.rotation.x = -0.35;
      addBox(this.group, 0.34, 0.14, 0.02, mBrass, -0.42, topSafeY - 0.1, frontConsoleZ - 0.252).rotation.x = -0.35;
      this.group.add(engPl);

      const swPl = new THREE.Mesh(new THREE.PlaneGeometry(0.32, 0.15), mSwitchBank);
      swPl.position.set(0.42, topSafeY - 0.1, frontConsoleZ - 0.24);
      swPl.rotation.x = -0.35;
      addBox(this.group, 0.34, 0.17, 0.02, mBrass, 0.42, topSafeY - 0.1, frontConsoleZ - 0.252).rotation.x = -0.35;
      this.group.add(swPl);

      // Starboard fluted Chadburn pedestal with painted enamel dials & brass bezel
      telegraphMount.set(0.84, topSafeY - 0.18, frontConsoleZ + 0.04);
      addCyl(this.group, 0.15, 0.17, 0.032, mBrass, telegraphMount.x, s.floorY + 0.016, telegraphMount.z, 8);
      addCyl(this.group, 0.095, 0.135, consoleH * 0.72, mConsoleBody, telegraphMount.x, s.floorY + consoleH * 0.36, telegraphMount.z, 14);
      const chadHead = addCyl(this.group, 0.155, 0.155, 0.12, mBrass, telegraphMount.x, telegraphMount.y + 0.02, telegraphMount.z, 20);
      chadHead.rotation.z = Math.PI / 2;
      for (const sd of [-1, 1] as const) {
        const chadDial = new THREE.Mesh(new THREE.CircleGeometry(0.13, 20), mChadDial);
        chadDial.position.set(telegraphMount.x + sd * 0.064, telegraphMount.y + 0.02, telegraphMount.z);
        chadDial.rotation.y = sd > 0 ? Math.PI / 2 : -Math.PI / 2;
        this.group.add(chadDial);
      }

      // Port radar hooded cabinet & starboard depth-sounder hooded cabinet
      addBox(this.group, 0.56, consoleH * 0.82, 0.42, mConsoleBody, -0.92, s.floorY + consoleH * 0.41, frontConsoleZ);
      addBox(this.group, 0.58, 0.03, 0.44, mBrass, -0.92, s.floorY + 0.015, frontConsoleZ);
      mfdLeftMount.set(-0.92, topSafeY - 0.04, frontConsoleZ);
      addHoodedMfd('mfd_radar', mRadarScr, 0.44, 0.32, -0.92, topSafeY - 0.04, frontConsoleZ, -Math.PI / 2 + 0.36, mBrass);

      addBox(this.group, 0.42, consoleH * 0.78, 0.34, mConsoleBody, 0.48, s.floorY + consoleH * 0.39, frontConsoleZ - 0.06);
      addBox(this.group, 0.44, 0.03, 0.36, mBrass, 0.48, s.floorY + 0.015, frontConsoleZ - 0.06);
      mfdRightMount.set(0.48, topSafeY - 0.075, frontConsoleZ - 0.06);
      addHoodedMfd('mfd_sounder', mSounderScr, 0.34, 0.24, 0.48, topSafeY - 0.075, frontConsoleZ - 0.06, -Math.PI / 2 + 0.36, mBrass);

      // Floor-pedestal bow thruster housing with engraved scale plate
      thrusterMount.set(-0.48, topSafeY - 0.13, frontConsoleZ + 0.06);
      if (this.hasBowThruster) {
        const thrBoxY = thrusterMount.y - 0.04;
        const thrBoxBottomY = thrBoxY - 0.04;
        const thrColH = Math.max(0.1, thrBoxBottomY - s.floorY);
        addBox(this.group, 0.14, thrColH, 0.12, mConsoleBody, thrusterMount.x, s.floorY + thrColH * 0.5, thrusterMount.z);
        addBox(this.group, 0.22, 0.08, 0.18, mBrass, thrusterMount.x, thrBoxY, thrusterMount.z);
        const tsPl = new THREE.Mesh(new THREE.PlaneGeometry(0.18, 0.065), mThrScale);
        tsPl.rotation.x = -Math.PI / 2 + 0.3;
        tsPl.position.set(thrusterMount.x, thrusterMount.y + 0.008, thrusterMount.z - 0.065);
        this.group.add(tsPl);
      }

      // Captain's wooden stool & sill props (binoculars + ceramic mug)
      addBridgeChair(1.18, 0.24, true);
      const binocX = 1.28;
      const binocZ = s.frontZ + 0.26;
      addBox(this.group, 0.22, 0.04, 0.14, mConsoleTop, binocX, s.sillY + 0.02, binocZ);
      for (const bx of [-0.045, 0.045]) {
        const tube = addCyl(this.group, 0.022, 0.028, 0.14, mMullion, binocX + bx, s.sillY + 0.065, binocZ - 0.02, 10);
        tube.rotation.x = Math.PI / 2;
      }
      addCyl(this.group, 0.036, 0.032, 0.075, new THREE.MeshStandardMaterial({ color: '#d8d4c8', roughness: 0.4 }), 1.5, s.sillY + 0.038, binocZ, 12);

      apPos.set(-0.14, helmStandTopY + 0.02, wheelZ);
      wiperPos.set(0.14, helmStandTopY + 0.02, wheelZ);
    } else if (this.archetype === 'modern_panoramic') {
      const cW = hw * 1.48;
      deskTopY = topSafeY - 0.14;
      const consoleZ = frontConsoleZ - 0.04;
      openCtrlZ = consoleZ + 0.14;
      const bodyH = deskTopY - 0.06 - s.floorY;
      addBox(this.group, cW, bodyH, 0.44, mConsoleBody, 0, s.floorY + bodyH * 0.5, consoleZ, 'console_body');
      addBox(this.group, cW + 0.08, 0.06, 0.48, mConsoleTop, 0, deskTopY - 0.03, consoleZ, 'console_top');

      // Wrap-around angled port & starboard wing console returns (±22° cockpit sweep)
      for (const sd of [-1, 1] as const) {
        const ext = new THREE.Group();
        ext.position.set(sd * (cW * 0.47), 0, consoleZ + 0.12);
        ext.rotation.y = -sd * 0.42;
        addBox(ext, 1.05, bodyH, 0.42, mConsoleBody, sd * 0.48, s.floorY + bodyH * 0.5, 0);
        addBox(ext, 1.09, 0.06, 0.46, mConsoleTop, sd * 0.48, deskTopY - 0.03, 0);
        addBox(ext, 1.02, 0.055, 0.08, mLeather, sd * 0.48, deskTopY + 0.02, 0.21);
        this.group.add(ext);
      }

      // Padded leather armrest bolsters & stainless grab rails flanking central helm cutout
      const bolsterSpan = cW * 0.48 - 0.3;
      for (const sd of [-1, 1] as const) {
        const bx = sd * (0.3 + bolsterSpan * 0.5);
        addBox(this.group, bolsterSpan, 0.042, 0.085, mLeather, bx, deskTopY + 0.021, consoleZ + 0.22);
        const rail = addCyl(this.group, 0.011, 0.011, bolsterSpan - 0.14, mBrushedSteel, bx, deskTopY + 0.052, consoleZ + 0.255, 10);
        rail.rotation.z = Math.PI / 2;
      }

      // Hooded beveled MFD monitor bays
      for (const sx of [-0.95, 0.95]) {
        const bay = addBox(this.group, 0.66, 0.055, 0.36, mMullion, sx, deskTopY + 0.048, consoleZ - 0.06);
        bay.rotation.x = 0.3;
      }
      mfdLeftMount.set(-0.95, deskTopY + 0.092, consoleZ - 0.05);
      mfdRightMount.set(0.95, deskTopY + 0.092, consoleZ - 0.05);
      addHoodedMfd('mfd_radar', mRadarScr, 0.54, 0.32, -0.95, deskTopY + 0.092, consoleZ - 0.05, -Math.PI / 2 + 0.3, mMullion);
      addHoodedMfd('mfd_sounder', mSounderScr, 0.54, 0.32, 0.95, deskTopY + 0.092, consoleZ - 0.05, -Math.PI / 2 + 0.3, mMullion);

      // Sloped upper instrument brow modules visible in both desktop and mobile portrait view!
      const browZ = consoleZ - 0.16;
      const browY = deskTopY + 0.072;
      for (const [bx, texMat] of [
        [-0.36, mEngineGauge],
        [0.36, mSwitchBank],
      ] as const) {
        const bGrp = new THREE.Group();
        bGrp.position.set(bx, browY, browZ);
        bGrp.rotation.x = -Math.PI / 2 + 0.58;
        addBox(bGrp, 0.36, 0.15, 0.025, mMullion, 0, 0, -0.015);
        const pl = new THREE.Mesh(new THREE.PlaneGeometry(0.32, 0.125), texMat);
        pl.position.set(0, 0, 0.002);
        bGrp.add(pl);
        this.group.add(bGrp);
      }

      // Stainless-ringed gyrocompass pod
      const gyroPod = addCyl(this.group, 0.128, 0.14, 0.06, mMullion, 0, deskTopY + 0.03, consoleZ - 0.04, 20);
      gyroPod.rotation.x = 0.28;
      const gyroRing = new THREE.Mesh(new THREE.TorusGeometry(0.118, 0.008, 8, 28), mBrushedSteel);
      gyroRing.position.set(0, deskTopY + 0.062, consoleZ - 0.035);
      gyroRing.rotation.x = -Math.PI / 2 + 0.28;
      const gyroDial = new THREE.Mesh(new THREE.CircleGeometry(0.112, 28), mGyroScr);
      gyroDial.rotation.x = -Math.PI / 2 + 0.28;
      gyroDial.position.set(0, deskTopY + 0.062, consoleZ - 0.035);
      this.group.add(gyroRing, gyroDial);
      gyroMount.set(0, deskTopY + 0.062, consoleZ - 0.035);

      // Tapered steering column shroud + rubber boot
      helmMount.set(0, deskTopY + 0.01, -0.78);
      addStrut(
        this.group,
        new THREE.Vector3(0, deskTopY - 0.04, consoleZ + 0.22),
        helmMount.clone(),
        0.062,
        0.062,
        mMullion,
      );
      addCyl(this.group, 0.042, 0.064, 0.045, mLeather, 0, deskTopY - 0.015, consoleZ + 0.21, 14);

      // Sloped throttle-quadrant bezel with backlit scale plate
      addBox(this.group, 0.19, 0.032, 0.23, mMullion, 0.36, deskTopY + 0.016, consoleZ + 0.14);
      const tScale = new THREE.Mesh(new THREE.PlaneGeometry(0.14, 0.19), mTeleScale);
      tScale.rotation.x = -Math.PI / 2;
      tScale.position.set(0.36, deskTopY + 0.034, consoleZ + 0.14);
      this.group.add(tScale);
      telegraphMount.set(0.36, deskTopY + 0.032, consoleZ + 0.14);

      // Bow thruster bezel & illuminated scale plate
      thrusterMount.set(-0.36, deskTopY + 0.018, consoleZ + 0.14);
      if (this.hasBowThruster) {
        addBox(this.group, 0.18, 0.022, 0.14, mMullion, thrusterMount.x, deskTopY + 0.011, thrusterMount.z);
        const tsPl = new THREE.Mesh(new THREE.PlaneGeometry(0.16, 0.062), mThrScale);
        tsPl.rotation.x = -Math.PI / 2 + 0.15;
        tsPl.position.set(thrusterMount.x, deskTopY + 0.026, thrusterMount.z - 0.062);
        this.group.add(tsPl);
      }

      apPos.set(-0.2, deskTopY + 0.022, consoleZ + 0.16);
      wiperPos.set(0.2, deskTopY + 0.022, consoleZ + 0.16);
      for (const side of [-1, 1] as const) {
        addBridgeChair(side * 1.18, 0.28, false);
      }
    } else if (this.archetype === 'tug_360') {
      deskTopY = topSafeY - 0.12;
      const consoleZ = frontConsoleZ - 0.04;
      openCtrlZ = consoleZ + 0.1;
      const bodyH = deskTopY - 0.06 - s.floorY;
      addBox(this.group, hw * 1.44, bodyH, 0.4, mConsoleBody, 0, s.floorY + bodyH * 0.5, consoleZ, 'console_body');
      addBox(this.group, hw * 1.48, 0.06, 0.44, mConsoleTop, 0, deskTopY - 0.03, consoleZ, 'console_top');
      addBox(this.group, hw * 1.48, 0.03, 0.04, mAccent, 0, deskTopY + 0.015, consoleZ - 0.2);

      // Stainless flanking front grab rails (clear of tiller)
      for (const sd of [-1, 1] as const) {
        const rx = sd * 0.62;
        const bar = addCyl(this.group, 0.012, 0.012, 0.72, mBrushedSteel, rx, deskTopY + 0.055, consoleZ + 0.21, 10);
        bar.rotation.z = Math.PI / 2;
      }

      addHoodedMfd('mfd_radar', mRadarScr, 0.36, 0.24, -0.52, deskTopY + 0.04, consoleZ - 0.04, -Math.PI / 2 + 0.26, mMullion);
      addHoodedMfd('mfd_sounder', mSounderScr, 0.36, 0.24, 0.52, deskTopY + 0.04, consoleZ - 0.04, -Math.PI / 2 + 0.26, mMullion);

      // Upper sloped engine gauge & breaker panels
      for (const [bx, texMat] of [
        [-0.22, mEngineGauge],
        [0.22, mSwitchBank],
      ] as const) {
        const bGrp = new THREE.Group();
        bGrp.position.set(bx, deskTopY + 0.055, consoleZ - 0.16);
        bGrp.rotation.x = -Math.PI / 2 + 0.48;
        addBox(bGrp, 0.24, 0.11, 0.02, mMullion, 0, 0, -0.012);
        const pl = new THREE.Mesh(new THREE.PlaneGeometry(0.21, 0.09), texMat);
        pl.position.set(0, 0, 0.002);
        bGrp.add(pl);
        this.group.add(bGrp);
      }

      const gyroDial = new THREE.Mesh(new THREE.CircleGeometry(0.095, 24), mGyroScr);
      gyroDial.rotation.x = -Math.PI / 2 + 0.18;
      gyroDial.position.set(0, deskTopY + 0.035, consoleZ - 0.06);
      this.group.add(gyroDial);
      gyroMount.set(0, deskTopY + 0.035, consoleZ - 0.06);

      addBox(this.group, 0.14, 0.025, 0.14, mMullion, 0, deskTopY + 0.0125, consoleZ + 0.14);
      helmMount.set(0, deskTopY + 0.025, consoleZ + 0.14);

      addBox(this.group, 0.17, 0.03, 0.2, mMullion, 0.3, deskTopY + 0.015, consoleZ + 0.1);
      const tScale = new THREE.Mesh(new THREE.PlaneGeometry(0.13, 0.17), mTeleScale);
      tScale.rotation.x = -Math.PI / 2;
      tScale.position.set(0.3, deskTopY + 0.032, consoleZ + 0.1);
      this.group.add(tScale);
      telegraphMount.set(0.3, deskTopY + 0.03, consoleZ + 0.1);

      thrusterMount.set(-0.3, deskTopY + 0.018, consoleZ + 0.1);
      if (this.hasBowThruster) {
        const tsPl = new THREE.Mesh(new THREE.PlaneGeometry(0.15, 0.056), mThrScale);
        tsPl.rotation.x = -Math.PI / 2 + 0.15;
        tsPl.position.set(thrusterMount.x, deskTopY + 0.016, thrusterMount.z - 0.06);
        this.group.add(tsPl);
      }

      // Bolstered suspension captain's chair aft of eye box + clamped red fire extinguisher
      addBridgeChair(0, 0.52, false);
      const fxX = -hw + 0.16;
      const fxZ = s.aftZ - 0.16;
      addCyl(this.group, 0.06, 0.06, 0.42, new THREE.MeshStandardMaterial({ color: '#c42b23', roughness: 0.35 }), fxX, s.floorY + 0.48, fxZ, 12);
      addCyl(this.group, 0.02, 0.03, 0.08, mMullion, fxX, s.floorY + 0.72, fxZ, 8);

      apPos.set(-0.17, deskTopY + 0.022, consoleZ + 0.12);
      wiperPos.set(0.17, deskTopY + 0.022, consoleZ + 0.12);
      mfdLeftMount.set(-0.52, deskTopY + 0.04, consoleZ - 0.04);
      mfdRightMount.set(0.52, deskTopY + 0.04, consoleZ - 0.04);
    } else if (this.archetype === 'naval_open') {
      deskTopY = topSafeY - 0.12;
      const consoleZ = frontConsoleZ - 0.06;
      openCtrlZ = consoleZ + 0.1;
      const bodyH = deskTopY - 0.06 - s.floorY;
      addBox(this.group, hw * 1.56, bodyH, 0.36, mConsoleBody, 0, s.floorY + bodyH * 0.5, consoleZ, 'console_body');
      addBox(this.group, hw * 1.6, 0.06, 0.4, mConsoleTop, 0, deskTopY - 0.03, consoleZ, 'console_top');
      mfdLeftMount.set(-0.46, deskTopY + 0.04, consoleZ - 0.02);
      mfdRightMount.set(0.46, deskTopY + 0.04, consoleZ - 0.02);
      addHoodedMfd('mfd_radar', mRadarScr, 0.34, 0.22, -0.46, deskTopY + 0.04, consoleZ - 0.02, -Math.PI / 2 + 0.24, mMullion);
      addHoodedMfd('mfd_sounder', mSounderScr, 0.34, 0.22, 0.46, deskTopY + 0.04, consoleZ - 0.02, -Math.PI / 2 + 0.24, mMullion);

      // Sloped MIL-SPEC gauge & red-guarded breaker panels
      for (const [bx, texMat] of [
        [-0.22, mEngineGauge],
        [0.22, mSwitchBank],
      ] as const) {
        const bGrp = new THREE.Group();
        bGrp.position.set(bx, deskTopY + 0.048, consoleZ - 0.14);
        bGrp.rotation.x = -Math.PI / 2 + 0.5;
        addBox(bGrp, 0.22, 0.1, 0.018, mMullion, 0, 0, -0.01);
        const pl = new THREE.Mesh(new THREE.PlaneGeometry(0.195, 0.082), texMat);
        pl.position.set(0, 0, 0.002);
        bGrp.add(pl);
        this.group.add(bGrp);
      }

      // Dash-mounted gyrocompass & rudder repeater
      const gyroDial = new THREE.Mesh(new THREE.CircleGeometry(0.085, 22), mGyroScr);
      gyroDial.rotation.x = -Math.PI / 2 + 0.22;
      gyroDial.position.set(0, deskTopY + 0.03, consoleZ - 0.02);
      this.group.add(gyroDial);
      gyroMount.set(0, deskTopY + 0.03, consoleZ - 0.02);

      const rudPlane = new THREE.Mesh(new THREE.PlaneGeometry(0.3, 0.1), mRudderScr);
      rudPlane.rotation.x = -Math.PI / 2 + 0.55;
      rudPlane.position.set(0, deskTopY + 0.055, consoleZ - 0.12);
      this.group.add(rudPlane);

      helmMount.set(0, deskTopY + 0.005, -0.55);
      addStrut(
        this.group,
        new THREE.Vector3(0, deskTopY - 0.03, consoleZ + 0.18),
        helmMount.clone(),
        0.048,
        0.048,
        mBrushedSteel,
      );
      addBox(this.group, 0.17, 0.03, 0.2, mMullion, 0.3, deskTopY + 0.015, consoleZ + 0.1);
      const tScale = new THREE.Mesh(new THREE.PlaneGeometry(0.13, 0.17), mTeleScale);
      tScale.rotation.x = -Math.PI / 2;
      tScale.position.set(0.3, deskTopY + 0.032, consoleZ + 0.1);
      this.group.add(tScale);
      telegraphMount.set(0.3, deskTopY + 0.03, consoleZ + 0.1);

      thrusterMount.set(-0.3, deskTopY + 0.018, consoleZ + 0.1);
      apPos.set(-0.18, deskTopY + 0.022, consoleZ + 0.12);
      wiperPos.set(0.18, deskTopY + 0.022, consoleZ + 0.12);
      // Shock-mitigating bolster seats
      for (const side of [-1, 1] as const) {
        addBridgeChair(side * 0.74, 0.38, false);
      }
    } else {
      // conning_tower
      const binnacleZ = frontConsoleZ - 0.08;
      const binnacle = addCyl(this.group, 0.12, 0.13, consoleH * 0.82, mConsoleBody, 0, s.floorY + consoleH * 0.41, binnacleZ, 14);
      binnacle.name = 'console_body';
      addCyl(this.group, 0.13, 0.12, 0.12, mBrass, 0, topSafeY - 0.14, binnacleZ, 14);
      const gyroDial = new THREE.Mesh(new THREE.CircleGeometry(0.092, 22), mGyroScr);
      gyroDial.rotation.x = -Math.PI / 2;
      gyroDial.position.set(0, topSafeY - 0.075, binnacleZ);
      this.group.add(gyroDial);
      gyroMount.set(0, topSafeY - 0.075, binnacleZ);

      const steerShaft = addCyl(this.group, 0.02, 0.022, 0.07, mBrass, 0, -0.52, -0.42, 10);
      steerShaft.rotation.x = Math.PI / 2 - 0.2;
      helmMount.set(0, -0.52, -0.39);

      // Compact brass-trimmed port radar pod & starboard depth-sounder pod strictly below sillY
      addBox(this.group, 0.26, 0.06, 0.2, mConsoleBody, -0.34, topSafeY - 0.12, frontConsoleZ - 0.08);
      mfdLeftMount.set(-0.34, topSafeY - 0.08, frontConsoleZ - 0.08);
      addHoodedMfd('mfd_radar', mRadarScr, 0.22, 0.16, -0.34, topSafeY - 0.082, frontConsoleZ - 0.08, -Math.PI / 2 + 0.28, mBrass);

      addBox(this.group, 0.26, 0.06, 0.2, mConsoleBody, 0.34, topSafeY - 0.12, frontConsoleZ - 0.08);
      mfdRightMount.set(0.34, topSafeY - 0.08, frontConsoleZ - 0.08);
      addHoodedMfd('mfd_sounder', mSounderScr, 0.22, 0.16, 0.34, topSafeY - 0.082, frontConsoleZ - 0.08, -Math.PI / 2 + 0.28, mBrass);

      // Compact dash rudder repeater & brass-framed gauge/breaker plates
      const rudPlane = new THREE.Mesh(new THREE.PlaneGeometry(0.24, 0.08), mRudderScr);
      rudPlane.rotation.x = -Math.PI / 2 + 0.55;
      rudPlane.position.set(0, topSafeY - 0.06, frontConsoleZ - 0.14);
      this.group.add(rudPlane);

      addCyl(this.group, 0.032, 0.028, consoleH * 0.8, mBrushedSteel, -0.34, s.floorY + consoleH * 0.4, frontConsoleZ + 0.1, 10);
      addCyl(this.group, 0.095, 0.12, consoleH * 0.76, mConsoleBody, 0.38, s.floorY + consoleH * 0.38, frontConsoleZ + 0.1, 12);
      // WWII bronze Engine Order Annunciator head with painted enamel dial
      const eotHead = addCyl(this.group, 0.09, 0.09, 0.06, mBrass, 0.38, topSafeY - 0.12, frontConsoleZ + 0.1, 16);
      eotHead.rotation.z = Math.PI / 2;
      const eotDial = new THREE.Mesh(new THREE.CircleGeometry(0.078, 16), mChadDial);
      eotDial.position.set(0.38 - 0.034, topSafeY - 0.12, frontConsoleZ + 0.1);
      eotDial.rotation.y = -Math.PI / 2;
      this.group.add(eotDial);

      addBox(this.group, 0.54, 0.04, 0.1, mConsoleBody, 0, topSafeY - 0.12, frontConsoleZ + 0.06);

      // Bronze voice-tube horn funnel, TBT binocular pedestal & diving-alarm klaxon
      addCyl(this.group, 0.045, 0.018, 0.1, mBrass, -0.26, topSafeY - 0.04, frontConsoleZ - 0.08, 12);
      addCyl(this.group, 0.022, 0.026, 0.24, mBrushedSteel, 0, topSafeY - 0.14, s.frontZ + 0.1, 10);
      addBox(this.group, 0.14, 0.06, 0.08, mBrass, 0, topSafeY - 0.02, s.frontZ + 0.1);
      addCyl(this.group, 0.042, 0.055, 0.06, mBrass, 0.62, topSafeY - 0.06, -0.42, 12).rotation.z = Math.PI / 2;

      // Twin vertical steel periscope tubes/shears rising aft (strictly behind eye box!)
      for (const sd of [-1, 1] as const) {
        addCyl(this.group, 0.055, 0.062, s.headerY - s.floorY + 0.4, mBrushedSteel, sd * 0.16, (s.floorY + s.headerY) * 0.5 + 0.15, s.aftZ - 0.14, 14);
        addStrut(
          this.group,
          new THREE.Vector3(sd * 0.44, s.floorY + 0.2, s.aftZ - 0.12),
          new THREE.Vector3(sd * 0.44, s.headerY - 0.08, s.aftZ - 0.12),
          0.028,
          0.028,
          mBrushedSteel,
        );
      }

      // Backlit engine & breaker plates on forward apron
      const engPl = new THREE.Mesh(new THREE.PlaneGeometry(0.24, 0.09), mEngineGauge);
      engPl.position.set(-0.24, topSafeY - 0.24, frontConsoleZ - 0.22);
      engPl.rotation.x = -0.35;
      const swPl = new THREE.Mesh(new THREE.PlaneGeometry(0.24, 0.11), mSwitchBank);
      swPl.position.set(0.24, topSafeY - 0.24, frontConsoleZ - 0.22);
      swPl.rotation.x = -0.35;
      this.group.add(engPl, swPl);

      telegraphMount.set(0.38, topSafeY - 0.1, frontConsoleZ + 0.1);
      thrusterMount.set(-0.34, topSafeY - 0.16, frontConsoleZ + 0.1);
      apPos.set(-0.2, topSafeY - 0.1, frontConsoleZ + 0.06);
      wiperPos.set(0.2, topSafeY - 0.1, frontConsoleZ + 0.06);
    }

    // 4B. Animated & Raycast-Interactive 3D Helm Controls (Milestone 10B)
    // ------------------------------------------------------------------
    // (1) Helm Wheel / Steering Tiller
    this.helmPivot = new THREE.Group();
    this.helmPivot.name = 'ctrl:helm';
    this.helmPivot.position.copy(helmMount);
    const mHelm = makeCtrlMat(
      'helm',
      this.archetype === 'classic_laker'
        ? p.consoleTop
        : this.archetype === 'modern_panoramic' || this.archetype === 'naval_open'
          ? '#1a1d22'
          : p.metal,
      this.archetype === 'modern_panoramic' || this.archetype === 'naval_open' ? 0.62 : 0.32,
      this.archetype === 'classic_laker' || this.archetype === 'modern_panoramic' || this.archetype === 'naval_open' ? 0.16 : 0.78,
    );
    const mKingSpoke = makeCtrlMat('helm', '#e8c25a', 0.26, 0.85);
    if (this.archetype === 'tug_360') {
      // Heavy follow-up steering tiller lever with contoured horizontal rubber T-grip & yellow index band
      const shaft = addCyl(this.helmPivot, 0.015, 0.019, 0.17, mBrushedSteel, 0, 0.085, 0, 10);
      shaft.rotation.x = -0.18;
      const grip = addCyl(this.helmPivot, 0.019, 0.019, 0.11, mHelm, 0, 0.17, -0.018, 12);
      grip.rotation.z = Math.PI / 2;
      const band = addCyl(this.helmPivot, 0.0205, 0.0205, 0.016, mKingSpoke, 0, 0.17, -0.018, 12);
      band.rotation.z = Math.PI / 2;
      registerHitBox('helm', 0.28, 0.26, 0.24, helmMount.x, helmMount.y + 0.09, helmMount.z);
    } else if (this.archetype === 'classic_laker') {
      const r = 0.24;
      const rim = new THREE.Mesh(new THREE.TorusGeometry(r, 0.022, 12, 32), mHelm);
      const innerRing = new THREE.Mesh(new THREE.TorusGeometry(0.214, 0.007, 8, 28), mBrass);
      const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.052, 0.058, 14), mBrass);
      hub.rotation.x = Math.PI / 2;
      const nut = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.072, 6), mBrass);
      nut.rotation.x = Math.PI / 2;
      // 8 turned wooden spokes extending into outer belaying-pin grip handles (reach <= 0.286 m)
      for (let k = 0; k < 8; k++) {
        const a = (k * Math.PI) / 4;
        const sp = new THREE.Mesh(
          new THREE.CylinderGeometry(0.009, 0.011, r * 2.0, 8),
          k === 0 ? mKingSpoke : mHelm,
        );
        sp.rotation.z = a;
        this.helmPivot.add(sp);
        for (const end of [-1, 1] as const) {
          if (k >= 4) break;
          const ang = a + (end > 0 ? 0 : Math.PI);
          const pin = new THREE.Mesh(
            new THREE.CylinderGeometry(0.011, 0.008, 0.04, 8),
            k === 0 && end > 0 ? mKingSpoke : mHelm,
          );
          pin.position.set(-Math.sin(ang) * (r + 0.022), Math.cos(ang) * (r + 0.022), 0);
          pin.rotation.z = ang;
          this.helmPivot.add(pin);
        }
      }
      this.helmPivot.add(rim, innerRing, hub, nut);
      this.helmPivot.rotation.x = -0.22;
      registerHitBox('helm', r * 2.5, r * 2.5, 0.28, helmMount.x, helmMount.y, helmMount.z);
    } else if (this.archetype === 'modern_panoramic') {
      const r = 0.16;
      const rim = new THREE.Mesh(new THREE.TorusGeometry(r, 0.017, 12, 30), mHelm);
      const innerRing = new THREE.Mesh(new THREE.TorusGeometry(0.144, 0.005, 8, 24), mBrushedSteel);
      const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.044, 0.048, 0.052, 16), mMullion);
      hub.rotation.x = Math.PI / 2;
      const hubRing = new THREE.Mesh(new THREE.TorusGeometry(0.036, 0.005, 8, 20), mBrushedSteel);
      hubRing.position.z = 0.026;
      for (let k = 0; k < 3; k++) {
        const ang = (k * Math.PI * 2) / 3 + Math.PI / 6;
        const sp = new THREE.Mesh(new THREE.BoxGeometry(0.026, r * 0.92, 0.016), mBrushedSteel);
        sp.position.set(-Math.sin(ang) * (r * 0.48), Math.cos(ang) * (r * 0.48), 0);
        sp.rotation.z = ang;
        this.helmPivot.add(sp);
      }
      const tdc = new THREE.Mesh(new THREE.TorusGeometry(0.0185, 0.004, 8, 12), mKingSpoke);
      tdc.position.set(0, r, 0);
      tdc.rotation.y = Math.PI / 2;
      this.helmPivot.add(rim, innerRing, hub, hubRing, tdc);
      this.helmPivot.rotation.x = -0.38;
      registerHitBox('helm', r * 2.5, r * 2.5, 0.28, helmMount.x, helmMount.y, helmMount.z);
    } else if (this.archetype === 'naval_open') {
      const r = 0.14;
      const rim = new THREE.Mesh(new THREE.TorusGeometry(r, 0.018, 10, 26), mHelm);
      const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.042, 0.05, 14), mBrushedSteel);
      hub.rotation.x = Math.PI / 2;
      for (let k = 0; k < 3; k++) {
        const ang = (k * Math.PI * 2) / 3 + Math.PI / 6;
        const sp = new THREE.Mesh(new THREE.BoxGeometry(0.022, r * 0.92, 0.014), mBrushedSteel);
        sp.position.set(-Math.sin(ang) * (r * 0.46), Math.cos(ang) * (r * 0.46), 0);
        sp.rotation.z = ang;
        this.helmPivot.add(sp);
      }
      const redTop = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.036, 0.038), new THREE.MeshStandardMaterial({ color: '#d63e34', roughness: 0.45 }));
      redTop.position.set(0, r, 0);
      this.helmPivot.add(rim, hub, redTop);
      this.helmPivot.rotation.x = -0.35;
      registerHitBox('helm', r * 2.5, r * 2.5, 0.28, helmMount.x, helmMount.y, helmMount.z);
    } else {
      // conning_tower: WWII cast-bronze 6-spoke wheel
      const r = 0.105;
      const rim = new THREE.Mesh(new THREE.TorusGeometry(r, 0.015, 10, 24), mBrass);
      const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.036, 0.048, 12), mBrass);
      hub.rotation.x = Math.PI / 2;
      for (let k = 0; k < 6; k++) {
        const a = (k * Math.PI) / 3;
        const sp = new THREE.Mesh(
          new THREE.CylinderGeometry(0.007, 0.009, r * 2.0, 8),
          k === 0 ? mKingSpoke : mBrass,
        );
        sp.rotation.z = a;
        this.helmPivot.add(sp);
      }
      const peg = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.007, 0.024, 8), mKingSpoke);
      peg.position.set(0, r + 0.014, 0);
      this.helmPivot.add(rim, hub, peg);
      this.helmPivot.rotation.x = -0.2;
      registerHitBox('helm', r * 2.6, r * 2.6, 0.26, helmMount.x, helmMount.y, helmMount.z);
    }
    this.group.add(this.helmPivot);

    // (2) Engine Order Telegraph / Chadburn (ergonomic horizontal T-bar / mahogany barrel grips)
    const teleLen = isDeskConsole ? 0.16 : 0.2;
    const buildTeleLever = (id: PilothouseControlId, xOff: number, knobColor: string | number) => {
      const piv = new THREE.Group();
      piv.name = `ctrl:${id}`;
      piv.position.set(telegraphMount.x + xOff, telegraphMount.y, telegraphMount.z);
      const mKnob = makeCtrlMat(id, knobColor, 0.32, 0.42);
      const armMat = this.archetype === 'classic_laker' || this.archetype === 'conning_tower' ? mBrass : mBrushedSteel;
      addCyl(piv, 0.011, 0.013, teleLen, armMat, 0, teleLen * 0.5, 0, 10);
      if (this.archetype === 'classic_laker') {
        const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.075, 12), mKnob);
        barrel.rotation.z = Math.PI / 2;
        barrel.position.set(0, teleLen, 0);
        piv.add(barrel);
      } else {
        // Ergonomic horizontal T-bar handle with anodized end caps
        const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.017, 0.017, 0.068, 12), mKnob);
        bar.rotation.z = Math.PI / 2;
        bar.position.set(0, teleLen, 0);
        const capL = new THREE.Mesh(new THREE.CylinderGeometry(0.019, 0.019, 0.012, 10), mBrushedSteel);
        capL.rotation.z = Math.PI / 2;
        capL.position.set(-0.036, teleLen, 0);
        const capR = capL.clone();
        capR.position.x = 0.036;
        piv.add(bar, capL, capR);
      }
      this.group.add(piv);
      return piv;
    };
    if (this.shaftCount >= 2) {
      this.telegraphPortPivot = buildTeleLever('telegraph_port', -0.045, '#d6453a');
      this.telegraphStbdPivot = buildTeleLever('telegraph_stbd', 0.045, '#2db362');
      registerHitBox('telegraph_port', 0.14, 0.3, 0.28, telegraphMount.x - 0.06, telegraphMount.y + teleLen * 0.5, telegraphMount.z);
      registerHitBox('telegraph_stbd', 0.14, 0.3, 0.28, telegraphMount.x + 0.06, telegraphMount.y + teleLen * 0.5, telegraphMount.z);
    } else {
      this.telegraphPortPivot = buildTeleLever('telegraph', 0, '#6a4222');
      this.telegraphStbdPivot = null;
      registerHitBox('telegraph', 0.24, 0.3, 0.3, telegraphMount.x, telegraphMount.y + teleLen * 0.5, telegraphMount.z);
    }

    // (3) Bow-Thruster Lever (contoured blue anodized thumb paddle)
    if (this.hasBowThruster) {
      this.thrusterPivot = new THREE.Group();
      this.thrusterPivot.name = 'ctrl:thruster';
      this.thrusterPivot.position.copy(thrusterMount);
      const mThr = makeCtrlMat('thruster', '#3fa7e0', 0.28, 0.55);
      addCyl(this.thrusterPivot, 0.01, 0.012, 0.12, mBrushedSteel, 0, 0.06, 0, 10);
      const paddle = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.068, 12), mThr);
      paddle.rotation.x = Math.PI / 2;
      paddle.position.set(0, 0.125, 0);
      this.thrusterPivot.add(paddle);
      this.group.add(this.thrusterPivot);
      registerHitBox('thruster', 0.26, 0.26, 0.24, thrusterMount.x, thrusterMount.y + 0.07, thrusterMount.z);
    } else {
      this.thrusterPivot = null;
    }

    // (4) Horn / Whistle Lanyard (brass fairlead + turned handle)
    this.hornHandleGroup = new THREE.Group();
    const mHorn = makeCtrlMat('horn', '#d4a644', 0.24, 0.85);
    if (s.hasRoof) {
      const hx = Math.min(hw - 0.22, 0.52);
      const hz = -0.52;
      this.hornRestY = s.headerY - 0.08;
      this.hornHandleGroup.position.set(hx, this.hornRestY, hz);
      addCyl(this.group, 0.028, 0.022, 0.025, mBrass, hx, s.headerY + 0.02, hz, 12);
      addStrut(this.hornHandleGroup, new THREE.Vector3(0, 0.28, 0), new THREE.Vector3(0, 0.025, 0), 0.012, 0.012, mHorn);
      addCyl(this.hornHandleGroup, 0.028, 0.036, 0.075, mHorn, 0, 0, 0, 12);
      registerHitBox('horn', 0.2, 0.26, 0.2, hx, this.hornRestY + 0.02, hz);
    } else if (this.archetype === 'naval_open') {
      const hx = 0.56;
      const hz = openCtrlZ;
      this.hornRestY = deskTopY + 0.015;
      addCyl(this.group, 0.044, 0.048, 0.018, mMullion, hx, this.hornRestY - 0.005, hz, 12);
      this.hornHandleGroup.position.set(hx, this.hornRestY, hz);
      addCyl(this.hornHandleGroup, 0.028, 0.032, 0.04, mHorn, 0, 0.02, 0, 12);
      registerHitBox('horn', 0.2, 0.2, 0.2, hx, this.hornRestY + 0.02, hz);
    } else {
      const hx = 0.56;
      const hz = frontConsoleZ + 0.1;
      const stH = Math.max(0.2, topSafeY - 0.1 - s.floorY);
      addCyl(this.group, 0.022, 0.028, stH, mBrushedSteel, hx, s.floorY + stH * 0.5, hz, 8);
      this.hornRestY = topSafeY - 0.1;
      this.hornHandleGroup.position.set(hx, this.hornRestY, hz);
      addCyl(this.hornHandleGroup, 0.03, 0.032, 0.045, mHorn, 0, 0.02, 0, 12);
      registerHitBox('horn', 0.2, 0.2, 0.2, hx, this.hornRestY + 0.02, hz);
    }
    this.group.add(this.hornHandleGroup);

    // (5) Searchlight Azimuth/Elevation Crank (machined flange + T-bar spinner grip)
    if (this.hasSearchlight) {
      this.searchlightCrankPivot = new THREE.Group();
      this.searchlightLedMat = new THREE.MeshStandardMaterial({
        color: 0x202830,
        emissive: 0xffd257,
        emissiveIntensity: 0.05,
        roughness: 0.25,
      });
      const mSl = makeCtrlMat('searchlight', '#b2bcc6', 0.28, 0.82);
      if (s.hasRoof) {
        const sx = -Math.min(hw - 0.26, 0.52);
        const sy = s.headerY - 0.04;
        const sz = -0.56;
        addCyl(this.group, 0.048, 0.052, 0.024, mBrushedSteel, sx, s.headerY + 0.02, sz, 12);
        this.searchlightCrankPivot.position.set(sx, sy, sz);
        addCyl(this.searchlightCrankPivot, 0.018, 0.022, 0.14, mSl, 0, 0.04, 0, 12);
        addBox(this.searchlightCrankPivot, 0.14, 0.022, 0.024, mSl, 0, -0.02, 0);
        addCyl(this.searchlightCrankPivot, 0.014, 0.014, 0.055, mLeather, 0.06, -0.045, 0, 10);
        const led = new THREE.Mesh(new THREE.SphereGeometry(0.018, 10, 8), this.searchlightLedMat);
        led.position.set(sx + 0.1, sy + 0.06, sz);
        this.group.add(led);
        registerHitBox('searchlight', 0.24, 0.24, 0.22, sx, sy, sz);
      } else if (this.archetype === 'naval_open') {
        const sx = -0.56;
        const sy = deskTopY + 0.015;
        const sz = openCtrlZ;
        addCyl(this.group, 0.042, 0.046, 0.018, mMullion, sx, sy - 0.005, sz, 12);
        this.searchlightCrankPivot.position.set(sx, sy, sz);
        addCyl(this.searchlightCrankPivot, 0.016, 0.02, 0.12, mSl, 0, 0.06, 0, 12);
        addBox(this.searchlightCrankPivot, 0.11, 0.022, 0.024, mSl, 0, 0.12, 0);
        const led = new THREE.Mesh(new THREE.SphereGeometry(0.016, 8, 6), this.searchlightLedMat);
        led.position.set(sx + 0.08, sy + 0.02, sz - 0.04);
        this.group.add(led);
        registerHitBox('searchlight', 0.22, 0.24, 0.22, sx, sy + 0.05, sz);
      } else {
        const sx = -0.56;
        const sy = topSafeY - 0.1;
        const sz = frontConsoleZ + 0.1;
        const stH = Math.max(0.2, sy - s.floorY);
        addCyl(this.group, 0.022, 0.028, stH, mBrushedSteel, sx, s.floorY + stH * 0.5, sz, 8);
        this.searchlightCrankPivot.position.set(sx, sy, sz);
        addCyl(this.searchlightCrankPivot, 0.016, 0.02, 0.12, mSl, 0, 0.06, 0, 12);
        addBox(this.searchlightCrankPivot, 0.11, 0.022, 0.024, mSl, 0, 0.12, 0);
        const led = new THREE.Mesh(new THREE.SphereGeometry(0.016, 8, 6), this.searchlightLedMat);
        led.position.set(sx + 0.08, sy + 0.02, sz - 0.04);
        this.group.add(led);
        registerHitBox('searchlight', 0.22, 0.24, 0.22, sx, sy + 0.05, sz);
      }
      this.group.add(this.searchlightCrankPivot);
    } else {
      this.searchlightCrankPivot = null;
      this.searchlightLedMat = null;
    }

    // (6) Autopilot 3-Position Rotary/Paddle Switch Module with beveled legend plate & jewel LED
    this.apSwitchPivot = new THREE.Group();
    this.apSwitchPivot.name = 'ctrl:autopilot';
    this.apSwitchPivot.position.copy(apPos);
    const mAp = makeCtrlMat('autopilot', '#5ee08a', 0.3, 0.55);
    this.apLedMat = new THREE.MeshStandardMaterial({
      color: 0x20262b,
      emissive: 0x50606b,
      emissiveIntensity: 0.2,
      roughness: 0.25,
    });
    const apBaseMat = this.archetype === 'classic_laker' || this.archetype === 'conning_tower' ? mBrass : mMullion;
    addBox(this.group, 0.11, 0.018, 0.095, apBaseMat, apPos.x, apPos.y - 0.01, apPos.z - 0.012);
    addCyl(this.group, 0.024, 0.028, 0.02, apBaseMat, apPos.x, apPos.y, apPos.z, 12);
    const apLegend = new THREE.Mesh(new THREE.PlaneGeometry(0.095, 0.056), mApLegend);
    apLegend.rotation.x = -Math.PI / 2 + 0.14;
    apLegend.position.set(apPos.x, apPos.y + 0.005, apPos.z - 0.042);
    this.group.add(apLegend);
    addCyl(this.apSwitchPivot, 0.014, 0.016, 0.036, mBrushedSteel, 0, 0.018, 0, 10);
    addBox(this.apSwitchPivot, 0.016, 0.034, 0.028, mAp, 0, 0.044, 0);
    this.group.add(this.apSwitchPivot);
    const apLed = new THREE.Mesh(new THREE.SphereGeometry(0.012, 8, 6), this.apLedMat);
    apLed.position.set(apPos.x + 0.038, apPos.y + 0.008, apPos.z + 0.022);
    this.group.add(apLed);
    registerHitBox('autopilot', 0.18, 0.2, 0.18, apPos.x, apPos.y + 0.02, apPos.z);

    // (7) Wiper / Spin-Screen 3-Position Switch Module with beveled legend plate & jewel LED
    this.wiperSwitchPivot = new THREE.Group();
    this.wiperSwitchPivot.name = 'ctrl:wiper';
    this.wiperSwitchPivot.position.copy(wiperPos);
    const mWip = makeCtrlMat('wiper', '#5ad8ff', 0.3, 0.55);
    this.wiperLedMat = new THREE.MeshStandardMaterial({
      color: 0x20262b,
      emissive: 0x45505a,
      emissiveIntensity: 0.15,
      roughness: 0.25,
    });
    addBox(this.group, 0.11, 0.018, 0.095, apBaseMat, wiperPos.x, wiperPos.y - 0.01, wiperPos.z - 0.012);
    addCyl(this.group, 0.024, 0.028, 0.02, apBaseMat, wiperPos.x, wiperPos.y, wiperPos.z, 12);
    const wipLegend = new THREE.Mesh(new THREE.PlaneGeometry(0.095, 0.056), mWiperLegend);
    wipLegend.rotation.x = -Math.PI / 2 + 0.14;
    wipLegend.position.set(wiperPos.x, wiperPos.y + 0.005, wiperPos.z - 0.042);
    this.group.add(wipLegend);
    addCyl(this.wiperSwitchPivot, 0.014, 0.016, 0.036, mBrushedSteel, 0, 0.018, 0, 10);
    addBox(this.wiperSwitchPivot, 0.016, 0.034, 0.028, mWip, 0, 0.044, 0);
    this.group.add(this.wiperSwitchPivot);
    const wiperLed = new THREE.Mesh(new THREE.SphereGeometry(0.012, 8, 6), this.wiperLedMat);
    wiperLed.position.set(wiperPos.x - 0.038, wiperPos.y + 0.008, wiperPos.z + 0.022);
    this.group.add(wiperLed);
    registerHitBox('wiper', 0.18, 0.2, 0.18, wiperPos.x, wiperPos.y + 0.02, wiperPos.z);

    // 5. Aft Chart Table & Red Night Chart Lamp
    const chartLampPos = new THREE.Vector3(0, s.sillY + 0.28, -0.15);
    if (s.hasChartTable) {
      const tblW = Math.min(1.5, hw * 0.88);
      const tblD = 0.56;
      const tblX = this.archetype === 'tug_360' ? Math.max(0.45, hw - tblW * 0.5 - 0.12) : 0;
      const tblZ = s.aftZ - tblD * 0.5 - 0.06;
      const tblY = s.floorY + 0.92;
      addBox(this.group, tblW, 0.06, tblD, mConsoleTop, tblX, tblY, tblZ);
      addBox(this.group, tblW * 0.92, 0.88, tblD * 0.88, mConsoleBody, tblX, s.floorY + 0.44, tblZ);
      // 3 chart-table drawer fronts with brass cup pulls
      for (const dy of [-0.12, -0.34, -0.56]) {
        addBox(this.group, tblW * 0.78, 0.16, 0.018, mConsoleTop, tblX, tblY + dy, tblZ - tblD * 0.45);
        addBox(this.group, 0.09, 0.026, 0.024, mBrass, tblX, tblY + dy, tblZ - tblD * 0.468);
      }
      const chartMat = new THREE.MeshStandardMaterial({
        color: tx.chartTex ? 0xffffff : '#e7e1cc',
        ...(tx.chartTex ? { map: tx.chartTex } : {}),
        roughness: 0.88,
        metalness: 0.0,
      });
      const chartPlane = new THREE.Mesh(new THREE.PlaneGeometry(tblW * 0.72, tblD * 0.68), chartMat);
      chartPlane.rotation.x = -Math.PI / 2;
      chartPlane.position.set(tblX, tblY + 0.036, tblZ);
      this.group.add(chartPlane);

      // Rolled chart tubes & brass parallel ruler
      const rollMat = new THREE.MeshStandardMaterial({ color: '#dfd6bc', roughness: 0.8 });
      const roll1 = addCyl(this.group, 0.024, 0.024, 0.36, rollMat, tblX + tblW * 0.34, tblY + 0.056, tblZ + 0.08, 10);
      roll1.rotation.z = Math.PI / 2;
      const roll2 = addCyl(this.group, 0.02, 0.02, 0.32, rollMat, tblX + tblW * 0.34, tblY + 0.052, tblZ + 0.13, 10);
      roll2.rotation.z = Math.PI / 2;
      addBox(this.group, 0.24, 0.008, 0.038, mBrass, tblX + 0.12, tblY + 0.042, tblZ - 0.12).rotation.y = 0.28;

      // ECDIS live chart / route repeater mounted on chart table
      const ecdisX = tblX - tblW * 0.22;
      const ecdisY = tblY + 0.056;
      const ecdisZ = tblZ - 0.04;
      addBox(this.group, 0.42, 0.03, 0.34, mConsoleBody, ecdisX, ecdisY - 0.012, ecdisZ);
      mountScreen('mfd_ecdis', mEcdisScr, 0.36, 0.28, ecdisX, ecdisY + 0.008, ecdisZ, -Math.PI / 2 + 0.16);

      const lx = tblX + tblW * 0.28;
      const lz = tblZ - tblD * 0.22;
      addStrut(
        this.group,
        new THREE.Vector3(lx, tblY + 0.03, lz),
        new THREE.Vector3(lx - 0.08, tblY + 0.34, lz + 0.08),
        0.02,
        0.02,
        mMetal,
      );
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.045, 10, 8), this.lampMat);
      bulb.position.set(lx - 0.1, tblY + 0.33, lz + 0.1);
      this.group.add(bulb);
      chartLampPos.set(lx - 0.1, tblY + 0.32, lz + 0.1);
    } else if (this.archetype === 'conning_tower') {
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.04, 8, 8), this.lampMat);
      bulb.position.set(-0.46, s.sillY + 0.16, 0.35);
      this.group.add(bulb);
      chartLampPos.set(-0.46, s.sillY + 0.16, 0.35);
    }

    // 6. Exterior Port & Starboard Bridge-Wing Walkways + Pelorus Repeater Stands (only when vessel has bridge wings)
    let portWingStand = new THREE.Vector3(-(hw - 0.55), s.sillY, 0);
    let stbdWingStand = new THREE.Vector3(hw - 0.55, s.sillY, 0);
    if (s.hasBridgeWings) {
      const wingOuter = Math.max(hw + 0.75, wingHalfSpanM + 0.55);
      const wingSpanLen = wingOuter - hw;
      const wingDepth = 1.64;
      const railH = 1.05;
      const standZ = -0.58;
      const standX = Math.max(hw + 0.38, wingHalfSpanM + 0.14);

      for (const side of [-1, 1] as const) {
        const cx = side * (hw + wingSpanLen * 0.5);
        addBox(this.group, wingSpanLen, 0.1, wingDepth, mWingDeck, cx, s.floorY - 0.05, 0, 'wing_deck');
        addBox(this.group, wingSpanLen * 0.96, 0.14, 0.16, mMullion, cx, s.floorY - 0.17, -wingDepth * 0.34);
        addBox(this.group, wingSpanLen * 0.96, 0.14, 0.16, mMullion, cx, s.floorY - 0.17, wingDepth * 0.34);

        const railY = s.floorY + railH;
        addBox(this.group, wingSpanLen, 0.05, 0.07, mRail, cx, railY, -wingDepth * 0.48);
        addBox(this.group, wingSpanLen, 0.05, 0.07, mRail, cx, railY, wingDepth * 0.48);
        addBox(this.group, 0.07, 0.05, wingDepth, mRail, side * (wingOuter - 0.03), railY, 0);
        for (const rz of [-wingDepth * 0.48, wingDepth * 0.48]) {
          const postCount = Math.max(2, Math.round(wingSpanLen / 1.8));
          for (let i = 1; i <= postCount; i++) {
            const px = side * (hw + (wingSpanLen * i) / postCount);
            addBox(this.group, 0.05, railH, 0.05, mMullion, px, s.floorY + railH * 0.5, rz);
          }
        }
        addBox(this.group, wingSpanLen, 0.38, 0.04, mWall, cx, s.floorY + 0.19, -wingDepth * 0.49);

        const px = side * standX;
        addCyl(this.group, 0.11, 0.14, 1.0, mConsoleBody, px, s.floorY + 0.5, standZ, 12);
        addCyl(this.group, 0.16, 0.15, 0.08, mMetal, px, s.floorY + 1.04, standZ, 14);
        const wingDial = new THREE.Mesh(new THREE.CircleGeometry(0.125, 22), mWingScr);
        wingDial.rotation.x = -Math.PI / 2;
        wingDial.position.set(px, s.floorY + 1.084, standZ);
        this.group.add(wingDial);
      }

      portWingStand = new THREE.Vector3(-standX, s.floorY + 1.09, standZ);
      stbdWingStand = new THREE.Vector3(standX, s.floorY + 1.09, standZ);
    }

    this.anchors = {
      chartLampPos,
      helmMount,
      telegraphMount,
      thrusterMount,
      gyroMount,
      overheadRudderMount,
      mfdLeftMount,
      mfdRightMount,
      portWingStand,
      stbdWingStand,
    };
  }

  setHoveredControl(id: PilothouseControlId | null): void {
    if (this.hoveredControl === id) return;
    this.hoveredControl = id;
    for (const [ctrlId, entries] of this.highlightMats) {
      for (const entry of entries) {
        if (ctrlId === id) {
          entry.mat.emissive.setHex(0xffd257);
          entry.mat.emissiveIntensity = 0.45;
        } else {
          entry.mat.emissive.setHex(entry.baseEmissive);
          entry.mat.emissiveIntensity = entry.baseIntensity;
        }
      }
    }
  }

  updateControls(state: PilothouseControlVisualState, realDt: number): void {
    const target = computeControlAngles(this.archetype, state);
    const k = this.controlsInitialized
      ? 1 - Math.exp(-Math.max(realDt, 0.001) * 18)
      : 1;
    this.controlsInitialized = true;

    this.curHelmRot += (target.helmRotationRad - this.curHelmRot) * k;
    this.curTelePort += (target.telegraphPortLeverRad - this.curTelePort) * k;
    this.curTeleStbd += (target.telegraphStbdLeverRad - this.curTeleStbd) * k;
    this.curThruster += (target.thrusterLeverRad - this.curThruster) * k;
    this.curHornPull += (target.hornPullOffsetM - this.curHornPull) * k;
    this.curSlYaw += (target.searchlightCrankYawRad - this.curSlYaw) * k;
    this.curSlPitch += (target.searchlightCrankPitchRad - this.curSlPitch) * k;
    this.curApRot += (target.autopilotSwitchRad - this.curApRot) * k;

    this.helmPivot.rotation.z = this.curHelmRot;
    this.telegraphPortPivot.rotation.x = this.curTelePort;
    if (this.telegraphStbdPivot) this.telegraphStbdPivot.rotation.x = this.curTeleStbd;
    if (this.thrusterPivot) this.thrusterPivot.rotation.z = this.curThruster;
    this.hornHandleGroup.position.y = this.hornRestY - this.curHornPull;
    if (this.searchlightCrankPivot) {
      this.searchlightCrankPivot.rotation.y = this.curSlYaw;
      this.searchlightCrankPivot.rotation.x = this.curSlPitch;
    }
    if (this.searchlightLedMat) {
      this.searchlightLedMat.emissive.setHex(state.searchlightOn ? 0xffe066 : 0x202830);
      this.searchlightLedMat.emissiveIntensity = state.searchlightOn ? 1.2 : 0.05;
    }
    this.apSwitchPivot.rotation.z = this.curApRot;
    const apHex =
      state.autopilotMode === 'track'
        ? 0xe44bb8
        : state.autopilotMode === 'hdg'
          ? 0x5ee08a
          : 0x50606b;
    this.apLedMat.emissive.setHex(apHex);
    this.apLedMat.emissiveIntensity = state.autopilotMode === 'stby' ? 0.15 : 1.1;
  }

  updateDisplaysAndWeather(input: PilothouseDisplayInput): void {
    this.displays.update(input);
    const w = input.weather;
    if (this.spinScreenPivot) {
      this.spinScreenPivot.rotation.z = w.spinScreenRad;
    }
    for (const p of this.wiperPivots) {
      p.rotation.z = w.wiperAngleRad;
    }
    this.glassWeatherMat.opacity =
      w.wetness > 0.01 ? Math.max(0.05, Math.min(0.82, w.wetness * 0.85)) : 0;

    this.wiperSwitchPivot.rotation.z =
      w.wiperMode === 'off' ? -0.55 : w.wiperMode === 'intermittent' ? 0 : 0.55;
    const wipHex =
      w.wiperMode === 'on' ? 0x5ee08a : w.wiperMode === 'intermittent' ? 0xffc857 : 0x45505a;
    this.wiperLedMat.emissive.setHex(wipHex);
    this.wiperLedMat.emissiveIntensity = w.wiperMode === 'off' ? 0.15 : 1.05;
  }

  update(visible: boolean, nightFactor: number): PilothouseLightingState {
    this.group.visible = visible;
    const lighting = computePilothouseLighting(nightFactor);
    if (visible) {
      this.glassMat.opacity = lighting.glassOpacity;
      this.lampMat.emissive.setHex(lighting.lampHex);
      this.lampMat.emissiveIntensity = 0.25 + lighting.chartLampIntensity * 0.7;
      for (const gm of this.gaugeMats) {
        gm.emissive.setHex(lighting.gaugeHex);
        gm.emissiveIntensity = lighting.instrumentBacklight;
      }
      const scrInt = 0.92 - lighting.nightBlend * 0.24;
      for (const sm of this.mfdScreenMats) {
        sm.emissiveIntensity = scrInt;
      }
    }
    return lighting;
  }

  dispose(): void {
    this.displays.dispose();
    this.textures.dispose();
    const geos = new Set<THREE.BufferGeometry>();
    const mats = new Set<THREE.Material>();
    this.group.traverse((obj) => {
      const m = obj as THREE.Mesh;
      if (m.geometry) geos.add(m.geometry);
      if (m.material) {
        if (Array.isArray(m.material)) m.material.forEach((mt) => mats.add(mt));
        else mats.add(m.material);
      }
    });
    geos.forEach((g) => g.dispose());
    mats.forEach((m) => m.dispose());
    this.ownedTextures.forEach((t) => t.dispose());
    this.ownedTextures.length = 0;
  }
}
