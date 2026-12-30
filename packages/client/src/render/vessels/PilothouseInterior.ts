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

function makeDeckTexture(baseHex: string, planked: boolean): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, 128, 128);
  if (planked) {
    ctx.strokeStyle = 'rgba(0,0,0,0.22)';
    ctx.lineWidth = 1;
    for (let x = 0; x < 128; x += 16) {
      ctx.beginPath();
      ctx.moveTo(x + 0.5, 0);
      ctx.lineTo(x + 0.5, 128);
      ctx.stroke();
    }
  } else {
    ctx.fillStyle = 'rgba(255,255,255,0.05)';
    for (let y = 0; y < 128; y += 8) {
      for (let x = (y / 8) % 2 === 0 ? 0 : 4; x < 128; x += 8) {
        ctx.fillRect(x, y, 2, 2);
      }
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(4, 3);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeChartTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 160;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  ctx.fillStyle = '#e7e1cc';
  ctx.fillRect(0, 0, 256, 160);
  ctx.fillStyle = '#b9d8e2';
  ctx.beginPath();
  ctx.moveTo(24, 130);
  ctx.quadraticCurveTo(80, 30, 150, 52);
  ctx.quadraticCurveTo(210, 68, 236, 120);
  ctx.lineTo(200, 146);
  ctx.lineTo(42, 144);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = '#6f8772';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.strokeStyle = '#b8428e';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(52, 118);
  ctx.lineTo(138, 72);
  ctx.lineTo(208, 96);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(40,56,64,0.35)';
  ctx.lineWidth = 1;
  for (let i = 0; i < 6; i++) {
    ctx.beginPath();
    ctx.moveTo(i * 48, 0);
    ctx.lineTo(i * 48, 160);
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.arc(198, 42, 20, 0, Math.PI * 2);
  ctx.stroke();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeQuadGeo(
  a: THREE.Vector3,
  b: THREE.Vector3,
  c: THREE.Vector3,
  d: THREE.Vector3,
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
  geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1]), 2));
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

  private readonly glassMat: THREE.MeshStandardMaterial;
  private readonly lampMat: THREE.MeshStandardMaterial;
  private readonly hitMat: THREE.MeshBasicMaterial;
  private readonly gaugeMats: THREE.MeshStandardMaterial[] = [];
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
    const deckTex = makeDeckTexture(
      p.deck,
      this.archetype === 'classic_laker' || this.archetype === 'conning_tower',
    );
    if (deckTex) this.ownedTextures.push(deckTex);

    const mDeck = new THREE.MeshStandardMaterial({
      color: deckTex ? 0xffffff : p.deck,
      ...(deckTex ? { map: deckTex } : {}),
      roughness: 0.78,
      metalness: 0.08,
    });
    const mWingDeck = new THREE.MeshStandardMaterial({
      color: p.wingDeck,
      roughness: 0.84,
      metalness: 0.14,
    });
    const mWall = new THREE.MeshStandardMaterial({
      color: p.lowerWall,
      roughness: this.archetype === 'classic_laker' ? 0.52 : 0.68,
      metalness: this.archetype === 'classic_laker' ? 0.06 : 0.22,
    });
    const mTrim = new THREE.MeshStandardMaterial({
      color: p.upperTrim,
      roughness: 0.62,
      metalness: 0.15,
    });
    const mMullion = new THREE.MeshStandardMaterial({
      color: p.mullion,
      roughness: 0.55,
      metalness: 0.32,
    });
    const mConsoleTop = new THREE.MeshStandardMaterial({
      color: p.consoleTop,
      roughness: this.archetype === 'classic_laker' ? 0.42 : 0.58,
      metalness: 0.18,
    });
    const mConsoleBody = new THREE.MeshStandardMaterial({
      color: p.consoleBody,
      roughness: 0.64,
      metalness: 0.24,
    });
    const mMetal = new THREE.MeshStandardMaterial({
      color: p.metal,
      roughness: 0.28,
      metalness: 0.78,
    });
    const mAccent = new THREE.MeshStandardMaterial({
      color: p.accent,
      roughness: 0.48,
      metalness: 0.3,
    });
    const mRail = new THREE.MeshStandardMaterial({
      color: p.railCap,
      roughness: 0.44,
      metalness: 0.22,
    });
    const mSeat = new THREE.MeshStandardMaterial({
      color: '#1f2328',
      roughness: 0.76,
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

    // Side doorway jambs (z = -0.42..+0.42 stays open for seamless wing slides)
    for (const side of [-1, 1] as const) {
      const x = side * hw;
      const aftLen = Math.max(0.2, s.aftZ - doorAftZ);
      const wallH = s.sillY - s.floorY;
      addBox(this.group, 0.09, wallH, aftLen, mWall, x, s.floorY + wallH * 0.5, doorAftZ + aftLen * 0.5);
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
        addBox(this.group, hw * 2 + 0.12, 0.07, 0.08, mMullion, 0, s.ceilingY - 0.06, bz);
      }
      addBox(this.group, hw * 1.45, 0.12, 0.28, mConsoleBody, 0, s.headerY + 0.1, s.frontZ + 0.22);
      addBox(this.group, 0.56, 0.11, 0.14, mConsoleTop, overheadRudderMount.x, overheadRudderMount.y, overheadRudderMount.z);
      addBox(
        this.group,
        0.46,
        0.05,
        0.02,
        makeGaugeMat(0x5ad8ff),
        overheadRudderMount.x,
        overheadRudderMount.y,
        overheadRudderMount.z + 0.08,
      );
      addBox(this.group, 0.22, 0.12, 0.16, mConsoleBody, -Math.min(hw - 0.4, 0.72), s.ceilingY - 0.1, s.frontZ + 0.42);
    } else if (this.archetype === 'naval_open') {
      addBox(this.group, hw * 1.92, 0.06, 0.52, mTrim, 0, s.headerY + 0.05, s.frontZ + 0.22);
      for (const side of [-1, 1] as const) {
        addStrut(
          this.group,
          new THREE.Vector3(side * (hw * 0.56), s.headerY - 0.01, s.frontZ + 0.36),
          new THREE.Vector3(side * (hw * 0.56), s.headerY - 0.01, s.frontZ + 0.62),
          0.026,
          0.026,
          mMetal,
        );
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

    if (this.archetype === 'classic_laker') {
      addBox(this.group, 0.46, consoleH * 0.86, 0.34, mConsoleBody, 0, s.floorY + consoleH * 0.43, wheelZ);
      helmMount.set(0, topSafeY - 0.18, wheelZ + 0.16);
      // Brass compass binnacle & corrector spheres
      addCyl(this.group, 0.14, 0.19, consoleH * 0.82, mConsoleBody, 0, s.floorY + consoleH * 0.41, frontConsoleZ - 0.16, 14);
      addCyl(this.group, 0.16, 0.14, 0.14, mMetal, 0, topSafeY - 0.12, frontConsoleZ - 0.16, 14);
      const portSphere = new THREE.Mesh(
        new THREE.SphereGeometry(0.07, 10, 8),
        new THREE.MeshStandardMaterial({ color: '#c43228', roughness: 0.35 }),
      );
      portSphere.position.set(-0.22, topSafeY - 0.14, frontConsoleZ - 0.16);
      const stbdSphere = new THREE.Mesh(
        new THREE.SphereGeometry(0.07, 10, 8),
        new THREE.MeshStandardMaterial({ color: '#1f8a48', roughness: 0.35 }),
      );
      stbdSphere.position.set(0.22, topSafeY - 0.14, frontConsoleZ - 0.16);
      const card = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.02, 12), makeGaugeMat(0xffe0a3));
      card.position.set(0, topSafeY - 0.04, frontConsoleZ - 0.16);
      this.group.add(portSphere, stbdSphere, card);

      // Starboard Chadburn pedestal base
      telegraphMount.set(0.84, topSafeY - 0.18, frontConsoleZ + 0.04);
      addCyl(this.group, 0.1, 0.15, consoleH * 0.72, mConsoleBody, telegraphMount.x, s.floorY + consoleH * 0.36, telegraphMount.z, 12);
      const chadHead = addCyl(this.group, 0.15, 0.15, 0.11, mMetal, telegraphMount.x, telegraphMount.y + 0.02, telegraphMount.z, 16);
      chadHead.rotation.z = Math.PI / 2;
      const chadDial = new THREE.Mesh(new THREE.CircleGeometry(0.11, 16), makeGaugeMat(0xffd282));
      chadDial.position.set(telegraphMount.x - 0.06, telegraphMount.y + 0.02, telegraphMount.z);
      chadDial.rotation.y = -Math.PI / 2;
      this.group.add(chadDial);

      // Port radar / MFD stand + thruster base
      addBox(this.group, 0.56, consoleH * 0.82, 0.42, mConsoleBody, -0.92, s.floorY + consoleH * 0.41, frontConsoleZ);
      addBox(this.group, 0.48, 0.05, 0.34, makeGaugeMat(0x3ad98b), -0.92, topSafeY - 0.06, frontConsoleZ);
      mfdLeftMount.set(-0.92, topSafeY - 0.06, frontConsoleZ);
      thrusterMount.set(-0.48, topSafeY - 0.16, frontConsoleZ + 0.06);
      if (this.hasBowThruster) {
        addBox(this.group, 0.22, 0.08, 0.18, mConsoleBody, thrusterMount.x, thrusterMount.y - 0.05, thrusterMount.z);
      }
      apPos.set(0.32, topSafeY - 0.14, wheelZ + 0.06);
    } else if (this.archetype === 'modern_panoramic') {
      const cW = hw * 1.48;
      addBox(this.group, cW, consoleH * 0.84, 0.54, mConsoleBody, 0, s.floorY + consoleH * 0.42, frontConsoleZ);
      addBox(this.group, cW + 0.08, 0.08, 0.62, mConsoleTop, 0, topSafeY - 0.08, frontConsoleZ);
      for (const sx of [-0.95, 0.95]) {
        const bay = addBox(this.group, 0.66, 0.06, 0.36, mMullion, sx, topSafeY - 0.02, frontConsoleZ - 0.02);
        bay.rotation.x = 0.25;
        const scr = addBox(this.group, 0.58, 0.02, 0.28, makeGaugeMat(0x45d6ff), sx, topSafeY + 0.005, frontConsoleZ);
        scr.rotation.x = 0.25;
      }
      mfdLeftMount.set(-0.95, topSafeY, frontConsoleZ);
      mfdRightMount.set(0.95, topSafeY, frontConsoleZ);
      addBox(this.group, 0.36, 0.025, 0.16, makeGaugeMat(0x5ee08a), 0, topSafeY - 0.015, frontConsoleZ - 0.06);
      helmMount.set(0, topSafeY - 0.14, wheelZ + 0.04);
      telegraphMount.set(0.44, topSafeY - 0.18, frontConsoleZ + 0.08);
      thrusterMount.set(-0.44, topSafeY - 0.14, frontConsoleZ + 0.08);
      apPos.set(-0.24, topSafeY - 0.06, frontConsoleZ + 0.08);
      for (const side of [-1, 1] as const) {
        const cx = side * 1.18;
        const cz = 0.28;
        addCyl(this.group, 0.06, 0.09, 0.48, mMetal, cx, s.floorY + 0.24, cz, 8);
        addBox(this.group, 0.48, 0.1, 0.46, mSeat, cx, s.floorY + 0.52, cz);
        addBox(this.group, 0.46, 0.62, 0.1, mSeat, cx, s.floorY + 0.84, cz + 0.2);
      }
    } else if (this.archetype === 'tug_360') {
      addBox(this.group, hw * 1.44, consoleH * 0.82, 0.46, mConsoleBody, 0, s.floorY + consoleH * 0.41, frontConsoleZ);
      addBox(this.group, hw * 1.48, 0.06, 0.5, mConsoleTop, 0, topSafeY - 0.08, frontConsoleZ);
      addBox(this.group, hw * 1.48, 0.03, 0.04, mAccent, 0, topSafeY - 0.04, frontConsoleZ - 0.24);
      for (const sx of [-0.52, 0.52]) {
        addBox(this.group, 0.4, 0.03, 0.24, makeGaugeMat(0x4de3b2), sx, topSafeY - 0.03, frontConsoleZ - 0.04);
      }
      helmMount.set(0, topSafeY - 0.12, wheelZ - 0.02);
      telegraphMount.set(0.32, topSafeY - 0.18, frontConsoleZ + 0.08);
      thrusterMount.set(-0.32, topSafeY - 0.14, frontConsoleZ + 0.08);
      apPos.set(-0.18, topSafeY - 0.05, frontConsoleZ + 0.08);
      mfdLeftMount.set(-0.52, topSafeY - 0.03, frontConsoleZ - 0.04);
      mfdRightMount.set(0.52, topSafeY - 0.03, frontConsoleZ - 0.04);
    } else if (this.archetype === 'naval_open') {
      addBox(this.group, hw * 1.56, consoleH * 0.78, 0.44, mConsoleBody, 0, s.floorY + consoleH * 0.39, frontConsoleZ);
      addBox(this.group, hw * 1.6, 0.06, 0.48, mConsoleTop, 0, topSafeY - 0.08, frontConsoleZ);
      for (const sx of [-0.46, 0.46]) {
        addBox(this.group, 0.36, 0.025, 0.22, makeGaugeMat(0x4df28b), sx, topSafeY - 0.03, frontConsoleZ - 0.03);
      }
      helmMount.set(0, topSafeY - 0.12, wheelZ - 0.06);
      telegraphMount.set(0.32, topSafeY - 0.18, frontConsoleZ + 0.08);
      thrusterMount.set(-0.32, topSafeY - 0.14, frontConsoleZ + 0.08);
      apPos.set(-0.2, topSafeY - 0.05, frontConsoleZ + 0.08);
      for (const side of [-1, 1] as const) {
        addBox(this.group, 0.38, 0.56, 0.34, mSeat, side * 0.74, s.floorY + 0.28, 0.34);
        addBox(this.group, 0.38, 0.44, 0.1, mSeat, side * 0.74, s.floorY + 0.74, 0.46);
      }
    } else {
      // conning_tower
      addCyl(this.group, 0.12, 0.16, consoleH * 0.82, mConsoleBody, 0, s.floorY + consoleH * 0.41, frontConsoleZ + 0.02, 12);
      addCyl(this.group, 0.14, 0.12, 0.12, mMetal, 0, topSafeY - 0.14, frontConsoleZ + 0.02, 12);
      addCyl(this.group, 0.09, 0.09, 0.02, makeGaugeMat(0xff9b54), 0, topSafeY - 0.07, frontConsoleZ + 0.02, 12);
      addCyl(this.group, 0.032, 0.028, consoleH * 0.8, mMetal, -0.34, s.floorY + consoleH * 0.4, frontConsoleZ + 0.12, 10);
      addCyl(this.group, 0.09, 0.11, consoleH * 0.76, mConsoleBody, 0.38, s.floorY + consoleH * 0.38, frontConsoleZ + 0.1, 10);
      addCyl(this.group, 0.08, 0.08, 0.04, makeGaugeMat(0xffb35c), 0.38, topSafeY - 0.12, frontConsoleZ + 0.1, 10);
      for (const side of [-1, 1] as const) {
        addStrut(
          this.group,
          new THREE.Vector3(side * 0.44, s.floorY + 0.2, s.aftZ - 0.12),
          new THREE.Vector3(side * 0.44, s.headerY - 0.08, s.aftZ - 0.12),
          0.028,
          0.028,
          mMetal,
        );
      }
      helmMount.set(0, topSafeY - 0.16, s.frontZ + 0.34);
      telegraphMount.set(0.38, topSafeY - 0.22, frontConsoleZ + 0.1);
      thrusterMount.set(-0.34, topSafeY - 0.16, frontConsoleZ + 0.1);
      apPos.set(-0.2, topSafeY - 0.1, frontConsoleZ + 0.1);
    }

    // 4B. Animated & Raycast-Interactive 3D Helm Controls (Milestone 10B)
    // ------------------------------------------------------------------
    // (1) Helm Wheel / Steering Tiller
    this.helmPivot = new THREE.Group();
    this.helmPivot.position.copy(helmMount);
    const mHelm = makeCtrlMat('helm', this.archetype === 'classic_laker' ? p.consoleTop : p.metal, 0.34, this.archetype === 'classic_laker' ? 0.18 : 0.72);
    const mKingSpoke = makeCtrlMat('helm', '#e8c25a', 0.28, 0.8);
    if (this.archetype === 'tug_360') {
      // Vertical follow-up steering tiller lever
      const shaft = addCyl(this.helmPivot, 0.016, 0.018, 0.18, mHelm, 0, 0.09, 0, 10);
      shaft.rotation.x = -0.2;
      const grip = addBox(this.helmPivot, 0.09, 0.032, 0.036, mAccent, 0, 0.18, -0.02);
      grip.rotation.x = -0.2;
      registerHitBox('helm', 0.28, 0.26, 0.24, helmMount.x, helmMount.y + 0.09, helmMount.z);
    } else {
      const r =
        this.archetype === 'classic_laker'
          ? 0.24
          : this.archetype === 'modern_panoramic'
            ? 0.17
            : this.archetype === 'naval_open'
              ? 0.15
              : 0.13;
      const rim = new THREE.Mesh(new THREE.TorusGeometry(r, 0.02, 8, 22), mHelm);
      const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.055, 10), mMetal);
      hub.rotation.x = Math.PI / 2;
      const spokes = this.archetype === 'classic_laker' ? 6 : 3;
      for (let k = 0; k < spokes; k++) {
        const sp = new THREE.Mesh(
          new THREE.CylinderGeometry(0.01, 0.01, r * (this.archetype === 'classic_laker' ? 2.4 : 2.0), 6),
          k === 0 ? mKingSpoke : mHelm,
        );
        sp.rotation.z = (k * Math.PI) / (spokes === 6 ? 3 : 1.5);
        this.helmPivot.add(sp);
      }
      // Top king-spoke index marker
      const idxMarker = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.045, 0.032), mKingSpoke);
      idxMarker.position.set(0, r, 0);
      this.helmPivot.add(rim, hub, idxMarker);
      this.helmPivot.rotation.x = this.archetype === 'classic_laker' ? -0.22 : -0.35;
      registerHitBox('helm', r * 2.5, r * 2.5, 0.28, helmMount.x, helmMount.y, helmMount.z);
    }
    this.group.add(this.helmPivot);

    // (2) Engine Order Telegraph / Chadburn (single or twin-lever split)
    const buildTeleLever = (id: PilothouseControlId, xOff: number, knobColor: string | number) => {
      const piv = new THREE.Group();
      piv.position.set(telegraphMount.x + xOff, telegraphMount.y, telegraphMount.z);
      const mKnob = makeCtrlMat(id, knobColor, 0.3, 0.45);
      addCyl(piv, 0.012, 0.014, 0.2, mMetal, 0, 0.1, 0, 8);
      const knob = new THREE.Mesh(new THREE.SphereGeometry(0.026, 10, 8), mKnob);
      knob.position.set(0, 0.2, 0);
      piv.add(knob);
      this.group.add(piv);
      return piv;
    };
    if (this.shaftCount >= 2) {
      this.telegraphPortPivot = buildTeleLever('telegraph_port', -0.045, '#d6453a');
      this.telegraphStbdPivot = buildTeleLever('telegraph_stbd', 0.045, '#2db362');
      registerHitBox('telegraph_port', 0.14, 0.32, 0.28, telegraphMount.x - 0.06, telegraphMount.y + 0.1, telegraphMount.z);
      registerHitBox('telegraph_stbd', 0.14, 0.32, 0.28, telegraphMount.x + 0.06, telegraphMount.y + 0.1, telegraphMount.z);
    } else {
      this.telegraphPortPivot = buildTeleLever('telegraph', 0, '#e5b84b');
      this.telegraphStbdPivot = null;
      registerHitBox('telegraph', 0.24, 0.32, 0.3, telegraphMount.x, telegraphMount.y + 0.1, telegraphMount.z);
    }

    // (3) Bow-Thruster Lever (only if vessel has bow thruster)
    if (this.hasBowThruster) {
      this.thrusterPivot = new THREE.Group();
      this.thrusterPivot.position.copy(thrusterMount);
      const mThr = makeCtrlMat('thruster', '#3fa7e0', 0.3, 0.5);
      addCyl(this.thrusterPivot, 0.011, 0.013, 0.14, mMetal, 0, 0.07, 0, 8);
      addBox(this.thrusterPivot, 0.055, 0.028, 0.036, mThr, 0, 0.14, 0);
      this.group.add(this.thrusterPivot);
      // Port red / stbd green backlit indicator strip
      addBox(this.group, 0.07, 0.012, 0.02, new THREE.MeshBasicMaterial({ color: 0xff5a52 }), thrusterMount.x - 0.04, thrusterMount.y + 0.008, thrusterMount.z - 0.05);
      addBox(this.group, 0.07, 0.012, 0.02, new THREE.MeshBasicMaterial({ color: 0x3bd680 }), thrusterMount.x + 0.04, thrusterMount.y + 0.008, thrusterMount.z - 0.05);
      registerHitBox('thruster', 0.26, 0.26, 0.24, thrusterMount.x, thrusterMount.y + 0.07, thrusterMount.z);
    } else {
      this.thrusterPivot = null;
    }

    // (4) Horn / Whistle Lanyard (overhead pull on roofed cabins; dash push-lever on open bridges)
    this.hornHandleGroup = new THREE.Group();
    const mHorn = makeCtrlMat('horn', '#d4a644', 0.26, 0.8);
    if (s.hasRoof) {
      const hx = Math.min(hw - 0.22, 0.52);
      const hz = -0.52;
      this.hornRestY = s.headerY - 0.08;
      this.hornHandleGroup.position.set(hx, this.hornRestY, hz);
      addStrut(this.hornHandleGroup, new THREE.Vector3(0, 0.28, 0), new THREE.Vector3(0, 0.02, 0), 0.016, 0.016, mHorn);
      addCyl(this.hornHandleGroup, 0.034, 0.028, 0.08, mHorn, 0, 0, 0, 10);
      registerHitBox('horn', 0.2, 0.26, 0.2, hx, this.hornRestY + 0.02, hz);
    } else {
      const hx = Math.min(hw - 0.22, 0.52);
      const hz = frontConsoleZ + 0.12;
      this.hornRestY = topSafeY - 0.06;
      this.hornHandleGroup.position.set(hx, this.hornRestY, hz);
      addCyl(this.hornHandleGroup, 0.032, 0.032, 0.045, mHorn, 0, 0.02, 0, 10);
      registerHitBox('horn', 0.2, 0.2, 0.2, hx, this.hornRestY + 0.02, hz);
    }
    this.group.add(this.hornHandleGroup);

    // (5) Searchlight Azimuth/Elevation Crank + ON/OFF LED
    if (this.hasSearchlight) {
      this.searchlightCrankPivot = new THREE.Group();
      this.searchlightLedMat = new THREE.MeshStandardMaterial({
        color: 0x202830,
        emissive: 0xffd257,
        emissiveIntensity: 0.05,
        roughness: 0.25,
      });
      const mSl = makeCtrlMat('searchlight', '#a8b2bc', 0.3, 0.78);
      if (s.hasRoof) {
        const sx = -Math.min(hw - 0.26, 0.52);
        const sy = s.headerY - 0.04;
        const sz = -0.56;
        this.searchlightCrankPivot.position.set(sx, sy, sz);
        addCyl(this.searchlightCrankPivot, 0.02, 0.024, 0.14, mSl, 0, 0.04, 0, 10);
        addBox(this.searchlightCrankPivot, 0.14, 0.026, 0.028, mSl, 0, -0.02, 0);
        const led = new THREE.Mesh(new THREE.SphereGeometry(0.02, 8, 6), this.searchlightLedMat);
        led.position.set(sx + 0.1, sy + 0.06, sz);
        this.group.add(led);
        registerHitBox('searchlight', 0.24, 0.24, 0.22, sx, sy, sz);
      } else {
        const sx = -Math.min(hw - 0.22, 0.54);
        const sy = topSafeY - 0.08;
        const sz = frontConsoleZ + 0.1;
        this.searchlightCrankPivot.position.set(sx, sy, sz);
        addCyl(this.searchlightCrankPivot, 0.018, 0.022, 0.12, mSl, 0, 0.06, 0, 10);
        addBox(this.searchlightCrankPivot, 0.1, 0.024, 0.026, mSl, 0, 0.12, 0);
        const led = new THREE.Mesh(new THREE.SphereGeometry(0.018, 8, 6), this.searchlightLedMat);
        led.position.set(sx + 0.08, sy + 0.02, sz - 0.04);
        this.group.add(led);
        registerHitBox('searchlight', 0.22, 0.24, 0.22, sx, sy + 0.05, sz);
      }
      this.group.add(this.searchlightCrankPivot);
    } else {
      this.searchlightCrankPivot = null;
      this.searchlightLedMat = null;
    }

    // (6) Autopilot 3-Position Mode Switch (STBY / HDG / TRACK) + status LED
    this.apSwitchPivot = new THREE.Group();
    this.apSwitchPivot.position.copy(apPos);
    const mAp = makeCtrlMat('autopilot', '#5ee08a', 0.35, 0.45);
    this.apLedMat = new THREE.MeshStandardMaterial({
      color: 0x20262b,
      emissive: 0x50606b,
      emissiveIntensity: 0.2,
      roughness: 0.25,
    });
    addCyl(this.group, 0.036, 0.042, 0.025, mConsoleTop, apPos.x, apPos.y - 0.01, apPos.z, 10);
    addBox(this.apSwitchPivot, 0.018, 0.065, 0.022, mAp, 0, 0.032, 0);
    this.group.add(this.apSwitchPivot);
    const apLed = new THREE.Mesh(new THREE.SphereGeometry(0.016, 8, 6), this.apLedMat);
    apLed.position.set(apPos.x, apPos.y + 0.012, apPos.z - 0.055);
    this.group.add(apLed);
    registerHitBox('autopilot', 0.18, 0.2, 0.18, apPos.x, apPos.y + 0.02, apPos.z);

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
      const chartTex = makeChartTexture();
      if (chartTex) this.ownedTextures.push(chartTex);
      const chartMat = new THREE.MeshStandardMaterial({
        color: chartTex ? 0xffffff : '#e7e1cc',
        ...(chartTex ? { map: chartTex } : {}),
        roughness: 0.88,
        metalness: 0.0,
      });
      const chartPlane = new THREE.Mesh(new THREE.PlaneGeometry(tblW * 0.72, tblD * 0.68), chartMat);
      chartPlane.rotation.x = -Math.PI / 2;
      chartPlane.position.set(tblX, tblY + 0.036, tblZ);
      this.group.add(chartPlane);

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

    // 6. Exterior Port & Starboard Bridge-Wing Walkways + Pelorus Repeater Stands
    const wingOuter = Math.max(hw + 0.75, wingHalfSpanM + 0.55);
    const wingSpanLen = wingOuter - hw;
    const wingDepth = 1.64;
    const railH = 1.05;
    const standZ = -0.58;
    const standX = Math.max(hw + 0.38, wingHalfSpanM + 0.14);

    for (const side of [-1, 1] as const) {
      const cx = side * (hw + wingSpanLen * 0.5);
      addBox(this.group, wingSpanLen, 0.1, wingDepth, mWingDeck, cx, s.floorY - 0.05, 0);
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
      addCyl(this.group, 0.12, 0.12, 0.02, makeGaugeMat(0x5ad8ff), px, s.floorY + 1.09, standZ, 14);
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
      portWingStand: new THREE.Vector3(-standX, s.floorY + 1.09, standZ),
      stbdWingStand: new THREE.Vector3(standX, s.floorY + 1.09, standZ),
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
    }
    return lighting;
  }

  dispose(): void {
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
