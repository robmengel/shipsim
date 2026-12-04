// Spawn selector dropdown mounted inside the top-left HUD panel.

import type { PortSpawn } from '../sim/world/Ports';

export class Menu {
  readonly select: HTMLSelectElement;

  constructor(
    slot: HTMLElement,
    spawns: PortSpawn[],
    initialId: string,
    onSelect: (spawn: PortSpawn) => void,
  ) {
    this.select = document.createElement('select');
    this.select.className = 'spawn-select';
    this.select.setAttribute('aria-label', 'Spawn location');

    for (const s of spawns) {
      const opt = document.createElement('option');
      opt.value = s.id;
      opt.textContent = s.name;
      if (s.id === initialId) opt.selected = true;
      this.select.appendChild(opt);
    }

    const releaseFocus = () => {
      this.select.blur();
      const canvas = document.querySelector('canvas');
      if (canvas instanceof HTMLElement) canvas.focus({ preventScroll: true });
    };

    this.select.addEventListener('change', () => {
      const chosen = spawns.find((s) => s.id === this.select.value);
      releaseFocus();
      requestAnimationFrame(releaseFocus);
      setTimeout(releaseFocus, 0);
      if (chosen) onSelect(chosen);
    });

    slot.appendChild(this.select);
  }
}
