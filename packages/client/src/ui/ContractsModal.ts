// Freight Dispatch & Contracts modal: seeded contract board, active voyage progress, and S/A/B/C settlement receipt.

import {
  DEFAULT_BERTHS,
  computeCapacityTonsForDraftFactor,
  getCommoditySpec,
  getVesselCargoSpec,
  type ActiveContractState,
  type CargoContractSpec,
  type ContractSettlementReceipt,
  type ContractsSnapshot,
} from '@shipsim/sim-core';
import { CONFIG, LAKE_LABELS } from '../app/config';
import { mToFt, msToKn } from '@shipsim/sim-core/shared/units';

const MODAL_CSS = `
.ctr-backdrop{position:absolute;inset:0;z-index:42;display:none;align-items:center;justify-content:center;background:rgba(4,11,18,.68);backdrop-filter:blur(5px);-webkit-backdrop-filter:blur(5px);pointer-events:auto;font:12.5px/1.35 ui-monospace,SFMono-Regular,Menlo,monospace;color:#e8f1f7}
.ctr-backdrop.open{display:flex}
.ctr-modal{width:min(92vw,760px);max-height:min(86vh,680px);display:flex;flex-direction:column;background:rgba(8,20,31,.96);border:1px solid rgba(160,205,235,.32);border-radius:10px;box-shadow:0 20px 54px rgba(0,0,0,.62);overflow:hidden}
.ctr-head{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 14px;border-bottom:1px solid rgba(160,205,235,.18);background:rgba(5,14,22,.82)}
.ctr-title{font-size:12px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:#9fc6e0}
.ctr-close{background:rgba(20,42,62,.85);color:#dcebf5;border:1px solid rgba(160,200,230,.3);border-radius:5px;padding:3px 9px;font:inherit;font-weight:700;cursor:pointer}
.ctr-body{flex:1;min-height:0;overflow-y:auto;padding:12px 14px;display:flex;flex-direction:column;gap:12px}
.ctr-card{background:rgba(12,27,40,.82);border:1px solid rgba(160,205,235,.22);border-radius:8px;padding:10px 12px;display:flex;flex-direction:column;gap:6px}
.ctr-card.active{border-color:rgba(255,207,74,.7);background:rgba(28,36,24,.72)}
.ctr-card.receipt{border-color:rgba(75,227,138,.75);background:rgba(12,34,30,.85)}
.ctr-row{display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap}
.ctr-name{font-size:13px;font-weight:700;color:#fff}
.ctr-sub{font-size:11px;color:#96b8ce}
.ctr-badges{display:flex;gap:5px;flex-wrap:wrap;align-items:center}
.ctr-badge{font-size:10px;font-weight:700;padding:2px 6px;border-radius:4px;border:1px solid rgba(160,205,235,.28);background:rgba(18,40,60,.8);color:#cbe4f5;text-transform:uppercase}
.ctr-badge.heavy{border-color:rgba(255,210,87,.7);background:rgba(76,52,14,.85);color:#ffd257}
.ctr-badge.comm{color:#fff}
.ctr-badge.lock{border-color:rgba(110,195,240,.55);color:#8ad4ff}
.ctr-actions{display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end}
.ctr-btn{padding:6px 10px;border-radius:5px;border:1px solid rgba(160,200,230,.36);background:rgba(22,52,78,.92);color:#e8f1f7;font:inherit;font-size:11px;font-weight:700;cursor:pointer}
.ctr-btn.primary{background:rgba(36,138,76,.9);border-color:rgba(120,245,165,.75);color:#fff}
.ctr-btn.warn{background:rgba(155,62,48,.88);border-color:rgba(255,115,96,.7);color:#fff}
.ctr-btn:disabled{opacity:.55;cursor:default}
.ctr-grid{display:grid;grid-template-columns:1fr 1fr;gap:4px 12px;font-size:11.5px;border-top:1px solid rgba(160,205,235,.15);padding-top:6px}
.ctr-grade{font-size:20px;font-weight:800;padding:3px 11px;border-radius:6px;background:rgba(255,207,74,.2);border:1px solid #ffcf4a;color:#ffcf4a}
.ctr-grade.A{background:rgba(75,227,138,.18);border-color:#4be38a;color:#4be38a}
.ctr-grade.B{background:rgba(63,167,224,.18);border-color:#3fa7e0;color:#3fa7e0}
.ctr-grade.C{background:rgba(255,107,99,.18);border-color:#ff6b63;color:#ff6b63}
.ctr-empty{padding:16px;text-align:center;color:#93b4ca}
@media (max-width:600px){
  .ctr-grid{grid-template-columns:1fr}
}
`;

export interface ContractsModalCallbacks {
  onAcceptHere: (contractId: string) => void;
  onAcceptAndDispatch: (spec: CargoContractSpec) => void;
  onAbandon: () => void;
  onDismissReceipt: () => void;
}

const fmtUsd = (n: number) => `$${Math.round(n).toLocaleString()}`;

function berthLabel(berthId: string): string {
  const b = DEFAULT_BERTHS.find((x) => x.id === berthId);
  return b ? `${b.portName} (${b.berthName})` : berthId;
}

function statusLabel(status: ActiveContractState['status']): string {
  switch (status) {
    case 'accepted':
      return 'Proceed to Origin Berth & Moor';
    case 'loading':
      return 'Loading Cargo at Origin';
    case 'in_transit':
      return 'In Transit to Destination Berth';
    case 'unloading':
      return 'Unloading Cargo at Destination';
    case 'failed':
      return 'Failed (Vessel Lost / Broken)';
    default:
      return status.toUpperCase();
  }
}

export class ContractsModal {
  private readonly backdrop: HTMLDivElement;
  private readonly bodyEl: HTMLDivElement;
  private readonly titleEl: HTMLSpanElement;
  private isOpen = false;
  private lastSig = '';
  private lastShownReceiptId: string | null = null;
  private currentVesselDefId: string = CONFIG.defaultVesselId;

  constructor(
    parent: HTMLElement,
    private readonly cb: ContractsModalCallbacks,
  ) {
    if (!document.getElementById('ctr-modal-style')) {
      const style = document.createElement('style');
      style.id = 'ctr-modal-style';
      style.textContent = MODAL_CSS;
      document.head.appendChild(style);
    }

    this.backdrop = document.createElement('div');
    this.backdrop.className = 'ctr-backdrop';
    this.backdrop.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.backdrop.addEventListener('click', (e) => {
      if (e.target === this.backdrop) this.close();
    });

    const modal = document.createElement('div');
    modal.className = 'ctr-modal';
    const head = document.createElement('div');
    head.className = 'ctr-head';
    this.titleEl = document.createElement('span');
    this.titleEl.className = 'ctr-title';
    this.titleEl.textContent = 'Great Lakes Freight Dispatch & Contracts';

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'ctr-close';
    closeBtn.textContent = '✕ Close (K)';
    closeBtn.addEventListener('click', () => this.close());
    head.append(this.titleEl, closeBtn);

    this.bodyEl = document.createElement('div');
    this.bodyEl.className = 'ctr-body';
    modal.append(head, this.bodyEl);
    this.backdrop.appendChild(modal);
    parent.appendChild(this.backdrop);

    window.addEventListener('keydown', (e) => {
      if (e.code === 'Escape' && this.isOpen) {
        this.close();
      }
    });
  }

  open(): void {
    this.isOpen = true;
    this.backdrop.classList.add('open');
    this.lastSig = '';
  }

  close(): void {
    this.isOpen = false;
    this.backdrop.classList.remove('open');
  }

  toggle(): void {
    if (this.isOpen) this.close();
    else this.open();
  }

  setVesselDefId(defId: string): void {
    if (this.currentVesselDefId !== defId) {
      this.currentVesselDefId = defId;
      this.lastSig = '';
    }
  }

  update(contracts: ContractsSnapshot | undefined, isOnline: boolean): void {
    const receipt = contracts?.latestReceipt ?? null;
    if (receipt && receipt.contractId !== this.lastShownReceiptId) {
      this.lastShownReceiptId = receipt.contractId;
      this.open();
    }

    if (!this.isOpen) return;

    const active = contracts?.active ?? null;
    const boardSig = (contracts?.board ?? []).map((b) => b.id).join(',');
    const sig = `${isOnline ? 1 : 0}|${this.currentVesselDefId}|${contracts?.eligible ? 1 : 0}|${active?.spec.id ?? ''}|${active?.status ?? ''}|${Math.round(active?.loadedTons ?? 0)}|${Math.round(active?.distanceSailedNm ?? 0)}|${receipt?.contractId ?? ''}|${boardSig}`;
    if (sig === this.lastSig) return;
    this.lastSig = sig;

    this.bodyEl.innerHTML = '';

    if (!contracts || !contracts.eligible) {
      const empty = document.createElement('div');
      empty.className = 'ctr-empty';
      empty.textContent =
        'Your current vessel has no bulk cargo hold (select a bulk laker or tug-barge unit to haul freight contracts).';
      this.bodyEl.appendChild(empty);
      return;
    }

    if (receipt) {
      this.bodyEl.appendChild(this.renderReceipt(receipt));
    }

    if (active) {
      this.bodyEl.appendChild(this.renderActive(active));
    }

    const boardHdr = document.createElement('div');
    boardHdr.className = 'ctr-sub';
    boardHdr.textContent = isOnline
      ? 'Available Freight Contracts (Sail in ballast to origin berth to load):'
      : 'Available Freight Contracts (Dispatch directly to origin in ballast, or sail from your current berth):';
    this.bodyEl.appendChild(boardHdr);

    const cargoSpec = getVesselCargoSpec(this.currentVesselDefId);
    for (const spec of contracts.board) {
      this.bodyEl.appendChild(this.renderBoardItem(spec, cargoSpec.eligible ? cargoSpec : null, active, isOnline));
    }
  }

  private renderReceipt(r: ContractSettlementReceipt): HTMLElement {
    const card = document.createElement('div');
    card.className = 'ctr-card receipt';
    const comm = getCommoditySpec(r.commodityId);

    card.innerHTML = `
      <div class="ctr-row">
        <div>
          <div class="ctr-name">Voyage Complete · ${r.title}</div>
          <div class="ctr-sub">${r.deliveredTons.toLocaleString()} t ${comm.label} · ${r.distanceNm} nm · Touch ${msToKn(r.maxDockTouchSpeedMs).toFixed(2)} kt · Min UKC ${mToFt(r.minUkcM).toFixed(1)} ft</div>
        </div>
        <div class="ctr-grade ${r.grade}">${r.grade}</div>
      </div>
      <div class="ctr-grid">
        <div>Base Freight: <strong>${fmtUsd(r.basePayoutUsd - r.heavyDraftBonusUsd)}</strong></div>
        <div>Heavy-Draft (+45%): <strong>${fmtUsd(r.heavyDraftBonusUsd)}</strong></div>
        <div>Zero-Scrape Seamanship: <strong>${fmtUsd(r.zeroScrapeBonusUsd)}</strong></div>
        <div>Precision Docking: <strong>${fmtUsd(r.dockingBonusUsd)}</strong></div>
        <div>Hull Damage Deduction: <strong>-${fmtUsd(r.damagePenaltyUsd)}</strong></div>
        <div>Total Settlement: <strong style="color:#5ee08a">${fmtUsd(r.totalPayoutUsd)}</strong></div>
      </div>`;

    const actions = document.createElement('div');
    actions.className = 'ctr-actions';
    const dismiss = document.createElement('button');
    dismiss.type = 'button';
    dismiss.className = 'ctr-btn primary';
    dismiss.textContent = 'Dismiss Receipt';
    dismiss.addEventListener('click', () => {
      this.cb.onDismissReceipt();
    });
    actions.appendChild(dismiss);
    card.appendChild(actions);
    return card;
  }

  private renderActive(a: ActiveContractState): HTMLElement {
    const card = document.createElement('div');
    card.className = 'ctr-card active';
    const comm = getCommoditySpec(a.spec.commodityId);
    const lakesTxt = a.spec.routeLakes.map((l) => LAKE_LABELS[l] ?? l).join(' → ');

    card.innerHTML = `
      <div class="ctr-row">
        <div>
          <div class="ctr-name">★ Active Contract: ${a.spec.title}</div>
          <div class="ctr-sub">${statusLabel(a.status)} · Route: ${lakesTxt}</div>
        </div>
        <span class="ctr-badge comm" style="background:${comm.colorHex}">${comm.shortLabel}</span>
      </div>
      <div class="ctr-grid">
        <div>Origin: <strong>${berthLabel(a.spec.originBerthId)}</strong></div>
        <div>Dest: <strong>${berthLabel(a.spec.destBerthId)}</strong></div>
        <div>Cargo: <strong>${a.loadedTons.toLocaleString()} / ${a.contractedTons.toLocaleString()} t</strong></div>
        <div>Distance Sailed: <strong>${a.distanceSailedNm.toFixed(1)} / ${a.spec.distanceNm} nm</strong></div>
      </div>`;

    const actions = document.createElement('div');
    actions.className = 'ctr-actions';
    const abandonBtn = document.createElement('button');
    abandonBtn.type = 'button';
    abandonBtn.className = 'ctr-btn warn';
    abandonBtn.textContent = 'Abandon Contract';
    abandonBtn.addEventListener('click', () => this.cb.onAbandon());
    actions.appendChild(abandonBtn);
    card.appendChild(actions);
    return card;
  }

  private renderBoardItem(
    spec: CargoContractSpec,
    cargoSpec: ReturnType<typeof getVesselCargoSpec> | null,
    active: ActiveContractState | null,
    isOnline: boolean,
  ): HTMLElement {
    const card = document.createElement('div');
    card.className = 'ctr-card';
    const comm = getCommoditySpec(spec.commodityId);
    const estTons = cargoSpec ? computeCapacityTonsForDraftFactor(cargoSpec, spec.targetDraftFactor) : 0;
    const estPay = Math.round(estTons * spec.ratePerTonUsd);
    const lakesTxt = spec.routeLakes.map((l) => LAKE_LABELS[l] ?? l).join(' → ');

    const header = document.createElement('div');
    header.className = 'ctr-row';
    header.innerHTML = `
      <div>
        <div class="ctr-name">${spec.title}</div>
        <div class="ctr-sub">${berthLabel(spec.originBerthId)} → ${berthLabel(spec.destBerthId)} · ${spec.distanceNm} nm (${lakesTxt})</div>
      </div>
      <div class="ctr-badges">
        <span class="ctr-badge comm" style="background:${comm.colorHex}">${comm.shortLabel}</span>
        ${spec.draftTier === 'heavy_draft' ? `<span class="ctr-badge heavy">Heavy ${spec.targetDraftFactor.toFixed(2)}× (+45%)</span>` : ''}
        ${spec.requiresLockage.length > 0 ? `<span class="ctr-badge lock">${spec.requiresLockage.join('+').toUpperCase()} LOCK</span>` : ''}
      </div>`;
    card.appendChild(header);

    const footer = document.createElement('div');
    footer.className = 'ctr-row';
    const advisory =
      spec.advisoryMinWaterFt > 0
        ? ` · Rec. Water >= +${spec.advisoryMinWaterFt.toFixed(1)} ft LWD`
        : '';
    footer.innerHTML = `<div class="ctr-sub">Est. ${estTons.toLocaleString()} t · Est. Base ${fmtUsd(estPay)}${advisory}</div>`;

    const actions = document.createElement('div');
    actions.className = 'ctr-actions';

    if (!isOnline) {
      const dispatchBtn = document.createElement('button');
      dispatchBtn.type = 'button';
      dispatchBtn.className = 'ctr-btn primary';
      dispatchBtn.textContent = 'Accept & Dispatch';
      dispatchBtn.disabled = Boolean(active && active.spec.id === spec.id);
      dispatchBtn.addEventListener('click', () => {
        this.cb.onAcceptAndDispatch(spec);
        this.close();
      });
      actions.appendChild(dispatchBtn);
    }

    const acceptBtn = document.createElement('button');
    acceptBtn.type = 'button';
    acceptBtn.className = isOnline ? 'ctr-btn primary' : 'ctr-btn';
    acceptBtn.textContent = isOnline ? 'Accept Contract' : 'Accept Here';
    acceptBtn.disabled = Boolean(active && active.spec.id === spec.id);
    acceptBtn.addEventListener('click', () => {
      this.cb.onAcceptHere(spec.id);
      if (isOnline) this.close();
    });
    actions.appendChild(acceptBtn);

    footer.appendChild(actions);
    card.appendChild(footer);
    return card;
  }
}
