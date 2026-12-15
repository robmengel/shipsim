// Vessel, spawn location, weather, cargo load, and water-level selectors in the top-left HUD panel.

import type { FogVisibilityId, TimeOfDayId } from '@shipsim/sim-core';
import { LAKE_LABELS, type VesselChoice } from '../app/config';
import type { WeatherPreset } from '@shipsim/sim-core/sim/environment/Weather';
import type { LoadPreset, WaterLevelPreset } from '@shipsim/sim-core/sim/vessel/Loading';
import type { LakeId } from '@shipsim/sim-core/sim/world/Geo';
import type { PortSpawn } from '@shipsim/sim-core/sim/world/Ports';

export interface MenuCallbacks {
  onSelectVessel: (vessel: VesselChoice) => void;
  onSelectSpawn: (spawn: PortSpawn) => void;
  onSelectWeather: (weather: WeatherPreset) => void;
  onSelectTimeOfDay?: (id: TimeOfDayId) => void;
  onSelectFog?: (id: FogVisibilityId) => void;
  onSelectLoad: (load: LoadPreset) => void;
  onSelectWaterLevel: (waterLevel: WaterLevelPreset) => void;
  onReset: () => void;
}

const TIME_OF_DAY_OPTIONS: readonly { id: TimeOfDayId; label: string }[] = [
  { id: 'auto', label: 'Time: Auto Cycle' },
  { id: 'day', label: 'Time: Day' },
  { id: 'dusk', label: 'Time: Dusk' },
  { id: 'night', label: 'Time: Night' },
];

const FOG_OPTIONS: readonly { id: FogVisibilityId; label: string }[] = [
  { id: 'auto', label: 'Vis: Auto' },
  { id: 'clear', label: 'Vis: Clear' },
  { id: 'haze', label: 'Vis: Haze' },
  { id: 'dense_fog', label: 'Vis: Dense Fog' },
];

function makeSelect<T extends { id: string }>(
  slot: HTMLElement,
  cls: string,
  ariaLabel: string,
  items: readonly T[],
  labelOf: (item: T) => string,
  initialId: string,
  onPick: (item: T) => void,
  groupOf?: (item: T) => string,
): HTMLSelectElement {
  const select = document.createElement('select');
  select.className = `hud-select ${cls}`;
  select.setAttribute('aria-label', ariaLabel);

  const groups = new Map<string, HTMLOptGroupElement>();
  for (const item of items) {
    let parent: HTMLElement = select;
    if (groupOf) {
      const gLabel = groupOf(item);
      let optgroup = groups.get(gLabel);
      if (!optgroup) {
        optgroup = document.createElement('optgroup');
        optgroup.label = gLabel;
        groups.set(gLabel, optgroup);
        select.appendChild(optgroup);
      }
      parent = optgroup;
    }
    const opt = document.createElement('option');
    opt.value = item.id;
    opt.textContent = labelOf(item);
    if (item.id === initialId) opt.selected = true;
    parent.appendChild(opt);
  }

  const releaseFocus = () => {
    select.blur();
    const canvas = document.querySelector('canvas');
    if (canvas instanceof HTMLElement) canvas.focus({ preventScroll: true });
  };

  select.addEventListener('change', () => {
    const chosen = items.find((i) => i.id === select.value);
    releaseFocus();
    requestAnimationFrame(releaseFocus);
    setTimeout(releaseFocus, 0);
    if (chosen) onPick(chosen);
  });

  slot.appendChild(select);
  return select;
}

export class Menu {
  readonly vesselSelect: HTMLSelectElement;
  readonly spawnSelect: HTMLSelectElement;
  readonly weatherSelect: HTMLSelectElement;
  readonly timeOfDaySelect: HTMLSelectElement;
  readonly fogSelect: HTMLSelectElement;
  readonly loadSelect: HTMLSelectElement;
  readonly waterLevelSelect: HTMLSelectElement;
  private readonly resetBtn: HTMLButtonElement;
  private exitChallengeBtn: HTMLButtonElement | null = null;
  private readonly atmoRow: HTMLElement;
  private readonly pairRow: HTMLElement;
  private readonly spawnGroups = new Map<LakeId, HTMLOptGroupElement>();
  private onlineMode = false;
  private loadSupported = true;

  constructor(
    slot: HTMLElement,
    vessels: readonly VesselChoice[],
    initialVesselId: string,
    spawns: readonly PortSpawn[],
    initialSpawnId: string,
    weathers: readonly WeatherPreset[],
    initialWeatherId: string,
    loads: readonly LoadPreset[],
    initialLoadId: string,
    waterLevels: readonly WaterLevelPreset[],
    initialWaterLevelId: string,
    cb: MenuCallbacks,
    initialTimeOfDayId: TimeOfDayId = 'day',
    initialFogId: FogVisibilityId = 'clear',
  ) {
    this.vesselSelect = makeSelect(
      slot,
      'vessel-select',
      'Vessel',
      vessels,
      (v) => v.label,
      initialVesselId,
      cb.onSelectVessel,
    );
    this.spawnSelect = makeSelect(
      slot,
      'spawn-select',
      'Spawn location',
      spawns,
      (s) => s.name,
      initialSpawnId,
      cb.onSelectSpawn,
      (s) => LAKE_LABELS[s.lake] ?? s.lake,
    );
    const labelToLake = new Map<string, LakeId>();
    for (const s of spawns) {
      const baseLabel = LAKE_LABELS[s.lake] ?? s.lake;
      if (!labelToLake.has(baseLabel)) {
        labelToLake.set(baseLabel, s.lake);
      }
    }
    for (const grp of Array.from(this.spawnSelect.querySelectorAll('optgroup'))) {
      const lake = labelToLake.get(grp.label);
      if (lake) {
        this.spawnGroups.set(lake, grp);
      }
    }
    this.weatherSelect = makeSelect(
      slot,
      'weather-select',
      'Sea & weather condition',
      weathers,
      (w) => `Seas: ${w.label}`,
      initialWeatherId,
      cb.onSelectWeather,
    );

    const atmoRow = document.createElement('div');
    atmoRow.className = 'select-pair';
    slot.appendChild(atmoRow);
    this.atmoRow = atmoRow;

    this.timeOfDaySelect = makeSelect(
      atmoRow,
      'tod-select',
      'Time of day',
      TIME_OF_DAY_OPTIONS,
      (t) => t.label,
      initialTimeOfDayId,
      (t) => cb.onSelectTimeOfDay?.(t.id),
    );
    this.fogSelect = makeSelect(
      atmoRow,
      'fog-select',
      'Atmospheric visibility',
      FOG_OPTIONS,
      (f) => f.label,
      initialFogId,
      (f) => cb.onSelectFog?.(f.id),
    );

    const pair = document.createElement('div');
    pair.className = 'select-pair';
    slot.appendChild(pair);
    this.pairRow = pair;

    this.loadSelect = makeSelect(
      pair,
      'load-select',
      'Load condition',
      loads,
      (l) => `Load: ${l.shortLabel}`,
      initialLoadId,
      cb.onSelectLoad,
    );
    this.waterLevelSelect = makeSelect(
      pair,
      'water-level-select',
      'Water level relative to chart datum',
      waterLevels,
      (w) => `LWD ${w.shortLabel.replace(/ LWD$/, '')}`,
      initialWaterLevelId,
      cb.onSelectWaterLevel,
    );

    const resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.className = 'btn btn-mini reset-voyage-btn';
    resetBtn.textContent = '↺ Reset Voyage (R)';
    resetBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
    resetBtn.addEventListener('click', () => {
      resetBtn.blur();
      cb.onReset();
    });
    slot.appendChild(resetBtn);
    this.resetBtn = resetBtn;
  }

  setChallengeLocked(locked: boolean, onExit?: () => void): void {
    this.vesselSelect.disabled = locked;
    this.spawnSelect.disabled = locked;
    this.weatherSelect.disabled = locked;
    this.timeOfDaySelect.disabled = locked;
    this.fogSelect.disabled = locked;
    this.loadSelect.disabled = locked;
    this.waterLevelSelect.disabled = locked;
    this.resetBtn.textContent = locked ? '↺ Retry Challenge (R)' : '↺ Reset Voyage (R)';

    if (this.exitChallengeBtn) {
      this.exitChallengeBtn.remove();
      this.exitChallengeBtn = null;
    }
    if (locked && onExit && this.resetBtn.parentElement) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn btn-mini warn-btn reset-voyage-btn';
      btn.textContent = '✕ Exit Challenge';
      btn.addEventListener('pointerdown', (e) => e.stopPropagation());
      btn.addEventListener('click', () => {
        btn.blur();
        onExit();
      });
      this.resetBtn.parentElement.appendChild(btn);
      this.exitChallengeBtn = btn;
    }
  }

  setSelectedSpawn(spawnId: string): void {
    this.spawnSelect.value = spawnId;
  }

  setLakePlayerCounts(counts: Partial<Record<LakeId, number>>): void {
    for (const [lake, grp] of this.spawnGroups) {
      const baseLabel = LAKE_LABELS[lake] ?? lake;
      const n = counts[lake] ?? 0;
      grp.label = n > 0 ? `${baseLabel} · ● ${n} online` : baseLabel;
    }
  }

  setOnlineMode(online: boolean): void {
    this.onlineMode = online;
    this.syncRowVisibility();
  }

  setLoadSupported(supported: boolean): void {
    this.loadSupported = supported;
    this.syncRowVisibility();
  }

  setLoadLocked(locked: boolean): void {
    this.loadSelect.disabled = locked;
    this.loadSelect.title = locked ? 'Load condition is locked during an active cargo contract' : '';
  }

  private syncRowVisibility(): void {
    const showWater = !this.onlineMode;
    const showLoad = this.loadSupported;
    this.weatherSelect.style.display = this.onlineMode ? 'none' : '';
    this.atmoRow.style.display = this.onlineMode ? 'none' : '';
    this.waterLevelSelect.style.display = showWater ? '' : 'none';
    this.loadSelect.style.display = showLoad ? '' : 'none';
    if (!showWater && !showLoad) {
      this.pairRow.style.display = 'none';
    } else {
      this.pairRow.style.display = '';
      this.pairRow.style.gridTemplateColumns = showWater && showLoad ? '' : '1fr';
    }
  }
}
