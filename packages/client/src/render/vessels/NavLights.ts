// COLREGs Rules 21–25 navigation light billboards with GPU horizontal sector cutouts,
// angular size floor for multi-mile range legibility, and Rule 24 towing configurations.

import * as THREE from 'three';

export type NavLightRole =
  | 'mastFore'
  | 'mastAft'
  | 'mastTow1'
  | 'mastTow2'
  | 'port'
  | 'stbd'
  | 'stern'
  | 'towYellow'
  | 'anchorFore'
  | 'anchorAft';

export type TowingLightMode = 'none' | 'notch_tug' | 'hawser_tug' | 'long_tow' | 'coupled_barge' | 'barge';

export interface NavLightDef {
  role: NavLightRole;
  group: 'fore' | 'aft';
  pos: [number, number, number];
  /** Local horizontal emission direction in vessel space (bow = [0, 0, -1], stbd = [1, 0, 0]). */
  dirLocal: [number, number, number];
  /** cos(halfSectorAngle); -2.0 for 360° all-round. */
  halfConeCos: number;
  color: string;
  sizeM: number;
}

const COS_PORT_STBD = Math.cos((56.25 * Math.PI) / 180);
const SIN_56_25 = Math.sin((56.25 * Math.PI) / 180);
const COS_56_25 = Math.cos((56.25 * Math.PI) / 180);
const COS_MAST = Math.cos((112.5 * Math.PI) / 180);
const COS_STERN = Math.cos((67.5 * Math.PI) / 180);

const NAV_VERTEX = /* glsl */ `
attribute vec2 aCorner;
attribute vec3 aLocalDir;
attribute float aHalfConeCos;
attribute vec3 aColor;
attribute float aSizeM;
attribute float aEnabled;

uniform float uIntensity;
uniform float uFogDensity;

varying vec2 vUv;
varying vec3 vColor;
varying float vVis;

void main() {
  vUv = aCorner * 0.5 + 0.5;
  vColor = aColor;

  if (aEnabled < 0.5 || uIntensity <= 0.01) {
    vVis = 0.0;
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }

  vec3 worldCenter = (modelMatrix * vec4(position, 1.0)).xyz;
  vec3 toCam = cameraPosition - worldCenter;
  float dist = length(toCam);

  float sectorVis = 1.0;
  if (aHalfConeCos > -1.5) {
    vec3 upWorld = normalize(mat3(modelMatrix) * vec3(0.0, 1.0, 0.0));
    vec3 dirWorld = normalize(mat3(modelMatrix) * aLocalDir);
    vec3 dirHoriz = normalize(dirWorld - upWorld * dot(dirWorld, upWorld));
    vec3 viewHorizRaw = toCam - upWorld * dot(toCam, upWorld);
    float vhLen = length(viewHorizRaw);
    if (vhLen > 1e-4) {
      float c = dot(viewHorizRaw / vhLen, dirHoriz);
      // ~2.2 deg Fresnel cutoff around COLREGs sector boundary.
      sectorVis = smoothstep(aHalfConeCos - 0.038, aHalfConeCos + 0.038, c);
    }
  }

  float fogVis = exp(-uFogDensity * uFogDensity * dist * dist * 0.65);
  vVis = sectorVis * fogVis * uIntensity;
  if (vVis <= 0.01) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }

  // Billboard in camera space with minimum angular floor (~4.2 mrad) so lights stay visible at distance.
  float worldSize = min(max(aSizeM, dist * 0.0042), 18.0);
  vec4 mvCenter = viewMatrix * vec4(worldCenter, 1.0);
  mvCenter.xy += aCorner * worldSize;
  gl_Position = projectionMatrix * mvCenter;
}
`;

const NAV_FRAGMENT = /* glsl */ `
varying vec2 vUv;
varying vec3 vColor;
varying float vVis;

void main() {
  if (vVis <= 0.01) discard;
  vec2 d = vUv * 2.0 - 1.0;
  float r2 = dot(d, d);
  if (r2 > 1.0) discard;
  float halo = exp(-r2 * 5.2);
  float core = exp(-r2 * 22.0);
  vec3 col = mix(vColor, vec3(1.0, 0.99, 0.96), core * 0.72) * (1.15 * halo + 1.45 * core);
  float alpha = clamp((halo * 0.85 + core * 0.95) * vVis, 0.0, 1.0);
  gl_FragColor = vec4(col * vVis, alpha);
}
`;

function buildBillboardGeometry(defs: readonly NavLightDef[]): {
  geo: THREE.BufferGeometry;
  enabledAttr: THREE.BufferAttribute;
  roles: NavLightRole[];
} {
  const count = defs.length;
  const positions = new Float32Array(count * 4 * 3);
  const corners = new Float32Array(count * 4 * 2);
  const localDirs = new Float32Array(count * 4 * 3);
  const halfCones = new Float32Array(count * 4);
  const colors = new Float32Array(count * 4 * 3);
  const sizes = new Float32Array(count * 4);
  const enabled = new Float32Array(count * 4);
  const indices: number[] = [];
  const roles: NavLightRole[] = [];
  const tmpColor = new THREE.Color();
  const quadCorners: readonly [number, number][] = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ];

  for (let i = 0; i < count; i++) {
    const def = defs[i]!;
    roles.push(def.role);
    tmpColor.set(def.color);
    const baseV = i * 4;
    for (let k = 0; k < 4; k++) {
      const vi = baseV + k;
      positions[vi * 3] = def.pos[0];
      positions[vi * 3 + 1] = def.pos[1];
      positions[vi * 3 + 2] = def.pos[2];

      corners[vi * 2] = quadCorners[k]![0];
      corners[vi * 2 + 1] = quadCorners[k]![1];

      localDirs[vi * 3] = def.dirLocal[0];
      localDirs[vi * 3 + 1] = def.dirLocal[1];
      localDirs[vi * 3 + 2] = def.dirLocal[2];

      halfCones[vi] = def.halfConeCos;
      colors[vi * 3] = tmpColor.r;
      colors[vi * 3 + 1] = tmpColor.g;
      colors[vi * 3 + 2] = tmpColor.b;
      sizes[vi] = def.sizeM;
      enabled[vi] = 1;
    }
    indices.push(baseV, baseV + 1, baseV + 2, baseV, baseV + 2, baseV + 3);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('aCorner', new THREE.BufferAttribute(corners, 2));
  geo.setAttribute('aLocalDir', new THREE.BufferAttribute(localDirs, 3));
  geo.setAttribute('aHalfConeCos', new THREE.BufferAttribute(halfCones, 1));
  geo.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
  geo.setAttribute('aSizeM', new THREE.BufferAttribute(sizes, 1));
  const enabledAttr = new THREE.BufferAttribute(enabled, 1);
  geo.setAttribute('aEnabled', enabledAttr);
  geo.setIndex(indices);
  geo.computeBoundingSphere();
  if (geo.boundingSphere) {
    geo.boundingSphere.radius += 24;
  }
  return { geo, enabledAttr, roles };
}

function isRoleActive(role: NavLightRole, moored: boolean, mode: TowingLightMode): boolean {
  if (moored) {
    return role === 'anchorFore' || role === 'anchorAft';
  }
  switch (mode) {
    case 'coupled_barge':
      // Uninhabited barge pushed ahead carries bow sidelights only.
      return role === 'port' || role === 'stbd';
    case 'barge':
      return role === 'port' || role === 'stbd' || role === 'stern';
    case 'notch_tug':
      // Pushing ahead: 2 vertical masthead lights + sternlight; sidelights reside on pushed barge bow.
      return role === 'mastFore' || role === 'mastTow1' || role === 'stern' || role === 'towYellow';
    case 'hawser_tug':
      return (
        role === 'mastFore' ||
        role === 'mastTow1' ||
        role === 'port' ||
        role === 'stbd' ||
        role === 'stern' ||
        role === 'towYellow'
      );
    case 'long_tow':
      return (
        role === 'mastFore' ||
        role === 'mastTow1' ||
        role === 'mastTow2' ||
        role === 'port' ||
        role === 'stbd' ||
        role === 'stern' ||
        role === 'towYellow'
      );
    case 'none':
      return role === 'mastFore' || role === 'mastAft' || role === 'port' || role === 'stbd' || role === 'stern';
  }
}

export function createStandardNavLightDefs(opts: {
  beamM: number;
  lengthM: number;
  sideZ: number;
  sideY: number;
  mastForeY: number;
  mastForeZ: number;
  mastAftY?: number;
  mastAftZ?: number;
  sternY: number;
  sternZ: number;
  isBarge?: boolean;
  sizeScale?: number;
}): NavLightDef[] {
  const halfB = opts.beamM * 0.48;
  const lightSize = clampScale(opts.lengthM) * (opts.sizeScale ?? 1);
  const defs: NavLightDef[] = [
    {
      role: 'port',
      group: opts.sideZ < 0 ? 'fore' : 'aft',
      pos: [-halfB, opts.sideY, opts.sideZ],
      dirLocal: [-SIN_56_25, 0, -COS_56_25],
      halfConeCos: COS_PORT_STBD,
      color: '#ff2b2b',
      sizeM: lightSize,
    },
    {
      role: 'stbd',
      group: opts.sideZ < 0 ? 'fore' : 'aft',
      pos: [halfB, opts.sideY, opts.sideZ],
      dirLocal: [SIN_56_25, 0, -COS_56_25],
      halfConeCos: COS_PORT_STBD,
      color: '#29ff6e',
      sizeM: lightSize,
    },
    {
      role: 'stern',
      group: 'aft',
      pos: [0, opts.sternY, opts.sternZ],
      dirLocal: [0, 0, 1],
      halfConeCos: COS_STERN,
      color: '#fff5d6',
      sizeM: lightSize,
    },
    {
      role: 'anchorFore',
      group: 'fore',
      pos: [0, opts.isBarge ? opts.sideY + 1.4 : opts.mastForeY, -opts.lengthM * 0.44],
      dirLocal: [0, 0, -1],
      halfConeCos: -2,
      color: '#fff5d6',
      sizeM: lightSize * 0.95,
    },
    {
      role: 'anchorAft',
      group: 'aft',
      pos: [0, opts.sternY + 1.6, opts.sternZ * 0.92],
      dirLocal: [0, 0, 1],
      halfConeCos: -2,
      color: '#fff5d6',
      sizeM: lightSize * 0.95,
    },
  ];

  if (!opts.isBarge) {
    const mastGroup = opts.mastForeZ < 0 ? 'fore' : 'aft';
    defs.push(
      {
        role: 'mastFore',
        group: mastGroup,
        pos: [0, opts.mastForeY, opts.mastForeZ],
        dirLocal: [0, 0, -1],
        halfConeCos: COS_MAST,
        color: '#fff5d6',
        sizeM: lightSize * 1.15,
      },
      {
        role: 'mastTow1',
        group: mastGroup,
        pos: [0, opts.mastForeY + 1.6, opts.mastForeZ],
        dirLocal: [0, 0, -1],
        halfConeCos: COS_MAST,
        color: '#fff5d6',
        sizeM: lightSize * 1.05,
      },
      {
        role: 'mastTow2',
        group: mastGroup,
        pos: [0, opts.mastForeY + 3.2, opts.mastForeZ],
        dirLocal: [0, 0, -1],
        halfConeCos: COS_MAST,
        color: '#fff5d6',
        sizeM: lightSize * 1.05,
      },
      {
        role: 'towYellow',
        group: 'aft',
        pos: [0, opts.sternY + 1.4, opts.sternZ],
        dirLocal: [0, 0, 1],
        halfConeCos: COS_STERN,
        color: '#ffb82e',
        sizeM: lightSize * 1.0,
      },
    );
    if (opts.lengthM >= 50 && opts.mastAftY !== undefined && opts.mastAftZ !== undefined) {
      defs.push({
        role: 'mastAft',
        group: opts.mastAftZ < 0 ? 'fore' : 'aft',
        pos: [0, opts.mastAftY, opts.mastAftZ],
        dirLocal: [0, 0, -1],
        halfConeCos: COS_MAST,
        color: '#fff5d6',
        sizeM: lightSize * 1.15,
      });
    }
  }
  return defs;
}

function clampScale(lengthM: number): number {
  return Math.max(0.55, Math.min(1.35, 0.5 + lengthM / 280));
}

export class NavLightRig {
  private readonly mat: THREE.ShaderMaterial;
  private readonly slices: {
    mesh: THREE.Mesh;
    enabledAttr: THREE.BufferAttribute;
    roles: NavLightRole[];
  }[] = [];
  private lastMoored: boolean | null = null;
  private lastMode: TowingLightMode | null = null;

  constructor(defs: readonly NavLightDef[], foreGroup: THREE.Group, aftGroup: THREE.Group) {
    this.mat = new THREE.ShaderMaterial({
      vertexShader: NAV_VERTEX,
      fragmentShader: NAV_FRAGMENT,
      uniforms: {
        uIntensity: { value: 0 },
        uFogDensity: { value: 0.00007 },
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    const foreDefs = defs.filter((d) => d.group === 'fore');
    const aftDefs = defs.filter((d) => d.group === 'aft');
    for (const [grp, subset] of [
      [foreGroup, foreDefs],
      [aftGroup, aftDefs],
    ] as const) {
      if (subset.length === 0) continue;
      const built = buildBillboardGeometry(subset);
      const mesh = new THREE.Mesh(built.geo, this.mat);
      mesh.frustumCulled = false;
      mesh.renderOrder = 6;
      grp.add(mesh);
      this.slices.push({
        mesh,
        enabledAttr: built.enabledAttr,
        roles: built.roles,
      });
    }
  }

  setOperatingState(opts: {
    intensity: number;
    fogDensity: number;
    moored: boolean;
    towingMode: TowingLightMode;
  }): void {
    this.mat.uniforms.uIntensity!.value = opts.intensity;
    this.mat.uniforms.uFogDensity!.value = opts.fogDensity;
    if (this.lastMoored !== opts.moored || this.lastMode !== opts.towingMode) {
      this.lastMoored = opts.moored;
      this.lastMode = opts.towingMode;
      for (const s of this.slices) {
        const arr = s.enabledAttr.array as Float32Array;
        for (let i = 0; i < s.roles.length; i++) {
          const on = isRoleActive(s.roles[i]!, opts.moored, opts.towingMode) ? 1 : 0;
          const base = i * 4;
          arr[base] = on;
          arr[base + 1] = on;
          arr[base + 2] = on;
          arr[base + 3] = on;
        }
        s.enabledAttr.needsUpdate = true;
      }
    }
  }
}
