// Marine VHF Radio panel instrument: Great Lakes channel keypad, dual-watch/squelch controls,
// live transcript log with RX/TX indicators, and quick-transmit PTT actions.

import {
  VHF_CHANNELS,
  VHF_CHANNEL_META,
  type VhfChannel,
  type VhfMessage,
  type VhfSnapshot,
} from '@shipsim/sim-core/sim/nav/VhfRadioModel';
import type { HelmPalette } from '../helmTheme';

export interface VhfRadioCallbacks {
  onSelectChannel: (ch: VhfChannel) => void;
  onToggleDualWatch: () => void;
  onToggleSquelchMute: () => void;
  onTransmitSecurity: () => void;
  onTransmitPassing: () => void;
  onTransmitLockHail: () => void;
  onRequestWeather: () => void;
  onClearLog: () => void;
}

function makeBtn(
  label: string,
  cls: string,
  title: string,
  onClick: () => void,
): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = cls;
  b.textContent = label;
  b.title = title;
  b.addEventListener('pointerdown', (e) => e.stopPropagation());
  b.addEventListener('click', () => {
    b.blur();
    onClick();
  });
  return b;
}

function fmtSimTime(s: number): string {
  const total = Math.max(0, Math.floor(s));
  const mm = String(Math.floor(total / 60)).padStart(2, '0');
  const ss = String(total % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

function chPillClass(ch: VhfChannel): string {
  if (ch === 16) return 'ch16';
  if (ch === 13) return 'ch13';
  if (ch === 14) return 'ch14';
  if (ch === 'WX') return 'chwx';
  return 'ch12';
}

export class VhfRadio {
  readonly element: HTMLDivElement;
  private readonly chLcdEl: HTMLSpanElement;
  private readonly dwBadgeEl: HTMLSpanElement;
  private readonly rxLedEl: HTMLSpanElement;
  private readonly txLedEl: HTMLSpanElement;
  private readonly zoneChipEl: HTMLSpanElement;
  private readonly logEl: HTMLDivElement;
  private readonly chBtns = new Map<VhfChannel, HTMLButtonElement>();
  private readonly dwBtn: HTMLButtonElement;
  private readonly sqlBtn: HTMLButtonElement;

  private lastRenderedId = -1;
  private lastRenderedCount = -1;
  private lastActiveCh: VhfChannel | null = null;
  private lastDw: boolean | null = null;
  private lastSql: boolean | null = null;
  private lastRx: boolean | null = null;
  private lastTx: boolean | null = null;
  private lastZoneTxt = '';

  constructor(private readonly cb: VhfRadioCallbacks) {
    this.element = document.createElement('div');
    this.element.className = 'hc-vhf';

    // Left pane: LCD status strip + transcript log
    const left = document.createElement('div');
    left.className = 'hc-vhf-left';

    const bar = document.createElement('div');
    bar.className = 'hc-vhf-bar';
    const lcdGrp = document.createElement('div');
    lcdGrp.className = 'hc-vhf-lcd-grp';
    this.chLcdEl = document.createElement('span');
    this.chLcdEl.className = 'hc-vhf-lcd';
    this.chLcdEl.textContent = 'CH 13 · 156.650';
    this.dwBadgeEl = document.createElement('span');
    this.dwBadgeEl.className = 'hc-vhf-badge on';
    this.dwBadgeEl.textContent = 'DW';
    this.rxLedEl = document.createElement('span');
    this.rxLedEl.className = 'hc-vhf-led';
    this.rxLedEl.textContent = 'RX';
    this.txLedEl = document.createElement('span');
    this.txLedEl.className = 'hc-vhf-led';
    this.txLedEl.textContent = 'TX';
    lcdGrp.append(this.chLcdEl, this.dwBadgeEl, this.rxLedEl, this.txLedEl);

    this.zoneChipEl = document.createElement('span');
    this.zoneChipEl.className = 'hc-vhf-zone';
    this.zoneChipEl.textContent = '--';
    bar.append(lcdGrp, this.zoneChipEl);

    this.logEl = document.createElement('div');
    this.logEl.className = 'hc-vhf-log';
    left.append(bar, this.logEl);

    // Right pane: channel keypad + utility + PTT quick transmit
    const side = document.createElement('div');
    side.className = 'hc-vhf-side';

    const keypad = document.createElement('div');
    keypad.className = 'hc-vhf-keypad';
    for (const ch of VHF_CHANNELS) {
      const meta = VHF_CHANNEL_META[ch];
      const lbl = ch === 'WX' ? 'WX' : `CH ${ch}`;
      const b = makeBtn(lbl, 'hc-btn hc-btn-mini hc-vhf-chbtn', `${meta.label} (${meta.freqMhz} MHz) — ${meta.desc}`, () =>
        this.cb.onSelectChannel(ch),
      );
      keypad.appendChild(b);
      this.chBtns.set(ch, b);
    }

    const utilRow = document.createElement('div');
    utilRow.className = 'hc-vhf-util';
    this.dwBtn = makeBtn(
      'DW: ON',
      'hc-btn hc-btn-mini active',
      'Toggle Dual-Watch scan across all marine working channels',
      () => this.cb.onToggleDualWatch(),
    );
    this.sqlBtn = makeBtn(
      'SQL',
      'hc-btn hc-btn-mini',
      'Mute / unmute VHF squelch and attention tones',
      () => this.cb.onToggleSquelchMute(),
    );
    const clrBtn = makeBtn('CLR', 'hc-btn hc-btn-mini', 'Clear VHF radio log', () =>
      this.cb.onClearLog(),
    );
    utilRow.append(this.dwBtn, this.sqlBtn, clrBtn);

    const pttLbl = document.createElement('div');
    pttLbl.className = 'hc-sec-title';
    pttLbl.textContent = 'TRANSMIT (PTT)';
    const pttGrid = document.createElement('div');
    pttGrid.className = 'hc-vhf-ptt';
    pttGrid.append(
      makeBtn('SÉCURITÉ', 'hc-btn hc-btn-mini', 'Broadcast Channel 13 security call', () =>
        this.cb.onTransmitSecurity(),
      ),
      makeBtn('1-WHISTLE', 'hc-btn hc-btn-mini', 'Propose passing arrangement on Ch 13', () =>
        this.cb.onTransmitPassing(),
      ),
      makeBtn('LOCK/PORT', 'hc-btn hc-btn-mini', 'Hail lock control, dockmaster, or VTS', () =>
        this.cb.onTransmitLockHail(),
      ),
      makeBtn('WX RPT', 'hc-btn hc-btn-mini', 'Request live NOAA marine weather broadcast', () =>
        this.cb.onRequestWeather(),
      ),
    );

    side.append(keypad, utilRow, pttLbl, pttGrid);
    this.element.append(left, side);
  }

  update(snap: VhfSnapshot, _palette: HelmPalette): void {
    if (snap.activeChannel !== this.lastActiveCh) {
      this.lastActiveCh = snap.activeChannel;
      const meta = VHF_CHANNEL_META[snap.activeChannel];
      this.chLcdEl.textContent = `${meta.label} · ${meta.freqMhz}`;
      for (const [ch, btn] of this.chBtns) {
        btn.classList.toggle('active', ch === snap.activeChannel);
      }
    }

    if (snap.dualWatch !== this.lastDw) {
      this.lastDw = snap.dualWatch;
      this.dwBadgeEl.classList.toggle('on', snap.dualWatch);
      this.dwBtn.classList.toggle('active', snap.dualWatch);
      this.dwBtn.textContent = snap.dualWatch ? 'DW: ON' : 'DW: OFF';
    }

    if (snap.squelchMuted !== this.lastSql) {
      this.lastSql = snap.squelchMuted;
      this.sqlBtn.classList.toggle('active', snap.squelchMuted);
      this.sqlBtn.textContent = snap.squelchMuted ? 'SQL MUTE' : 'SQL';
    }

    if (snap.rxActive !== this.lastRx) {
      this.lastRx = snap.rxActive;
      this.rxLedEl.classList.toggle('rx', snap.rxActive);
    }

    if (snap.txActive !== this.lastTx) {
      this.lastTx = snap.txActive;
      this.txLedEl.classList.toggle('tx', snap.txActive);
    }

    const zoneTxt =
      snap.nearestZoneName && snap.nearestZoneDistNm !== null
        ? `${snap.nearestZoneName} · ${snap.nearestZoneDistNm.toFixed(1)}nm`
        : '--';
    if (zoneTxt !== this.lastZoneTxt) {
      this.lastZoneTxt = zoneTxt;
      this.zoneChipEl.textContent = zoneTxt;
    }

    if (snap.lastMessageId !== this.lastRenderedId || snap.messages.length !== this.lastRenderedCount) {
      this.lastRenderedId = snap.lastMessageId;
      this.lastRenderedCount = snap.messages.length;
      this.renderLog(snap.messages);
    }
  }

  private renderLog(messages: readonly VhfMessage[]): void {
    const nearBottom =
      this.logEl.scrollHeight - this.logEl.scrollTop - this.logEl.clientHeight <= 28;
    this.logEl.textContent = '';

    if (messages.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'hc-vhf-empty';
      empty.textContent = 'Standing by on Great Lakes marine VHF...';
      this.logEl.appendChild(empty);
      return;
    }

    for (const m of messages) {
      const row = document.createElement('div');
      row.className = `hc-vhf-msg ${m.priority}`;
      if (m.fromSelf) row.classList.add('self');

      const meta = document.createElement('div');
      meta.className = 'hc-vhf-msg-head';

      const t = document.createElement('span');
      t.className = 'hc-vhf-time';
      t.textContent = fmtSimTime(m.simTime);

      const ch = document.createElement('span');
      ch.className = `hc-vhf-ch ${chPillClass(m.channel)}`;
      ch.textContent = VHF_CHANNEL_META[m.channel].label;

      const sender = document.createElement('span');
      sender.className = 'hc-vhf-sender';
      sender.textContent = m.fromSelf ? `YOU · ${m.sender}` : m.sender;

      meta.append(t, ch, sender);

      const body = document.createElement('div');
      body.className = 'hc-vhf-text';
      body.textContent = m.text;

      row.append(meta, body);
      this.logEl.appendChild(row);
    }

    if (nearBottom) {
      this.logEl.scrollTop = this.logEl.scrollHeight;
    }
  }
}
