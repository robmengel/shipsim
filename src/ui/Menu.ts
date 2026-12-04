// Vessel, spawn location, and weather preset selectors mounted inside the top-left HUD panel.

import type { VesselChoice } from '../app/config';
import type { WeatherPreset } from '../sim/environment/Weather';
import type { PortSpawn } from '../sim/world/Ports';

export interface MenuCallbacks {
  onSelectVessel: (vessel: VesselChoice) => void;
  onSelectSpawn: (spawn: PortSpawn) => void;
  onSelectWeather: (weather: WeatherPreset) => void;
}

function makeSelect<T extends { id: string }>(
  slot: HTMLElement,
  cls: string,
  ariaLabel: string,
  items: readonly T[],
  labelOf: (item: T) => string,
  initialId: string,
  onPick: (item: T) => void,
): HTMLSelectElement {
  const select = document.createElement('select');
  select.className = `hud-select ${cls}`;
  select.setAttribute('aria-label', ariaLabel);

  for (const item of items) {
    const opt = document.createElement('option');
    opt.value = item.id;
    opt.textContent = labelOf(item);
    if (item.id === initialId) opt.selected = true;
    select.appendChild(opt);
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

  constructor(
    slot: HTMLElement,
    vessels: readonly VesselChoice[],
    initialVesselId: string,
    spawns: readonly PortSpawn[],
    initialSpawnId: string,
    weathers: readonly WeatherPreset[],
    initialWeatherId: string,
    cb: MenuCallbacks,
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
    );
    this.weatherSelect = makeSelect(
      slot,
      'weather-select',
      'Sea & weather condition',
      weathers,
      (w) => `Seas: ${w.label}`,
      initialWeatherId,
      cb.onSelectWeather,
    );
  }
}
