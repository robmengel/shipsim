// 4-tab Persistent Captain's Log modal (Career, Fleet, Challenges, Ledger & Cloud Sync).

import {
  DEFAULT_BERTHS,
  encodeChallengeShareToken,
  getTotalNm,
  type CaptainsLog,
  type ChallengeSpec,
  type VesselMilestoneId,
} from '@shipsim/sim-core';
import { CONFIG, LAKE_LABELS } from '../app/config';
import { generateSyncKey, type LogbookStore } from '../app/LogbookStore';

const MILESTONE_LABELS: Record<VesselMilestoneId, string> = {
  first_watch: 'First Watch',
  '100_nm': '100 nm',
  '500_nm': '500 nm',
  clean_lock: 'Clean Lock',
  silk_touch: 'Silk Touch',
  gale_master: 'Gale Master',
};

const CSS = `
.lb-backdrop{position:fixed;inset:0;z-index:140;display:none;align-items:center;justify-content:center;padding:16px;background:rgba(4,11,18,.74);backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);pointer-events:auto;font:12.5px/1.38 ui-monospace,SFMono-Regular,Menlo,monospace;color:#e8f1f7}
.lb-backdrop.open{display:flex}
.lb-modal{width:min(94vw,860px);max-height:min(88vh,740px);display:flex;flex-direction:column;background:rgba(8,20,31,.97);border:1px solid rgba(160,205,235,.32);border-radius:11px;box-shadow:0 24px 64px rgba(0,0,0,.68);overflow:hidden}
.lb-head{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:11px 16px;border-bottom:1px solid rgba(160,205,235,.18);background:rgba(5,14,22,.86)}
.lb-title{font-size:12.5px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:#9fc6e0}
.lb-sub{font-size:11px;color:#82a7bf}
.lb-close{background:rgba(20,42,62,.85);color:#dcebf5;border:1px solid rgba(160,200,230,.3);border-radius:5px;padding:4px 10px;font:inherit;font-weight:700;cursor:pointer}
.lb-tabs{display:flex;gap:4px;padding:8px 14px 0;border-bottom:1px solid rgba(160,205,235,.16);background:rgba(7,16,25,.65);flex-wrap:wrap}
.lb-tab{background:transparent;color:#8fb0c6;border:1px solid transparent;border-bottom:none;border-radius:6px 6px 0 0;padding:7px 12px;font:inherit;font-size:11.5px;font-weight:700;letter-spacing:.04em;cursor:pointer}
.lb-tab.active{background:rgba(12,28,44,.95);color:#fff;border-color:rgba(160,205,235,.26)}
.lb-body{flex:1;min-height:0;overflow-y:auto;padding:14px 16px;display:flex;flex-direction:column;gap:12px}
.lb-kpi-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:10px}
.lb-card{background:rgba(12,27,40,.84);border:1px solid rgba(160,205,235,.2);border-radius:8px;padding:11px 12px;display:flex;flex-direction:column;gap:5px}
.lb-kpi-lbl{font-size:10.5px;text-transform:uppercase;letter-spacing:.07em;color:#8fb0c6}
.lb-kpi-val{font-size:19px;font-weight:700;color:#fff}
.lb-kpi-sub{font-size:11px;color:#9ab8cc}
.lb-list{display:flex;flex-direction:column;gap:8px}
.lb-row{display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap}
.lb-badges{display:flex;gap:5px;flex-wrap:wrap;margin-top:3px}
.lb-pill{font-size:10px;font-weight:700;padding:2px 7px;border-radius:999px;border:1px solid rgba(120,205,245,.38);background:rgba(20,52,78,.72);color:#bae5ff}
.lb-pill.gold{border-color:rgba(255,210,87,.6);background:rgba(76,56,16,.7);color:#ffd257}
.lb-grade{font-size:15px;font-weight:800;padding:2px 9px;border-radius:5px;border:1px solid rgba(160,205,235,.3);color:#dcebf5}
.lb-grade.S{border-color:#ffd257;color:#ffd257;background:rgba(74,56,14,.55)}
.lb-grade.A{border-color:#58efaa;color:#58efaa;background:rgba(14,56,36,.55)}
.lb-grade.B{border-color:#4fb6f0;color:#4fb6f0;background:rgba(14,44,68,.55)}
.lb-grade.C{border-color:#ff8478;color:#ff8478;background:rgba(68,22,20,.55)}
.lb-btn{padding:6px 10px;border-radius:5px;border:1px solid rgba(160,200,230,.34);background:rgba(20,48,72,.92);color:#e8f1f7;font:inherit;font-size:11px;font-weight:700;cursor:pointer}
.lb-btn.primary{background:rgba(36,126,184,.92);border-color:rgba(130,210,255,.68);color:#fff}
.lb-btn.warn{background:rgba(128,48,40,.85);border-color:rgba(255,115,96,.65);color:#fff}
.lb-btn:disabled{opacity:.48;cursor:not-allowed}
.lb-input{flex:1;min-width:180px;background:rgba(7,16,25,.92);color:#e8f1f7;border:1px solid rgba(160,200,230,.28);border-radius:5px;padding:6px 8px;font:inherit;font-size:11.5px;-webkit-user-select:text;user-select:text}
.lb-ledger-row{display:flex;justify-content:space-between;align-items:baseline;gap:10px;padding:7px 10px;background:rgba(10,22,33,.72);border:1px solid rgba(160,205,235,.14);border-radius:6px;font-size:11.5px}
.lb-muted{color:#83a4ba}
@media (max-width:700px){
  .lb-kpi-grid{grid-template-columns:1fr 1fr}
}
@media (max-width:480px){
  .lb-kpi-grid{grid-template-columns:1fr}
}
`;

export interface LogbookModalOptions {
  challenges: readonly ChallengeSpec[];
  onLaunchChallenge?: (spec: ChallengeSpec) => void;
  onNotice?: (text: string) => void;
}

type LogbookTab = 'career' | 'fleet' | 'challenges' | 'sync';

function fmtTimeS(sec: number): string {
  const s = Math.max(0, sec);
  const mm = String(Math.floor(s / 60)).padStart(2, '0');
  const ss = (s % 60).toFixed(1).padStart(4, '0');
  return `${mm}:${ss}`;
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  cls?: string,
  text?: string,
  parent?: HTMLElement,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  parent?.appendChild(node);
  return node;
}

export class LogbookModal {
  private readonly backdrop: HTMLDivElement;
  private readonly titleSub: HTMLDivElement;
  private readonly bodyEl: HTMLDivElement;
  private readonly tabBtns = new Map<LogbookTab, HTMLButtonElement>();
  private activeTab: LogbookTab = 'career';
  private isOpen = false;
  private challenges: readonly ChallengeSpec[];
  private unsub: (() => void) | null = null;

  constructor(
    parent: HTMLElement,
    private readonly store: LogbookStore,
    private opts: LogbookModalOptions,
  ) {
    this.challenges = opts.challenges;
    if (!document.getElementById('lb-modal-style')) {
      const style = document.createElement('style');
      style.id = 'lb-modal-style';
      style.textContent = CSS;
      document.head.appendChild(style);
    }

    this.backdrop = el('div', 'lb-backdrop', undefined, parent);
    this.backdrop.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.backdrop.addEventListener('click', (e) => {
      if (e.target === this.backdrop) this.close();
    });

    const modal = el('div', 'lb-modal', undefined, this.backdrop);
    const head = el('div', 'lb-head', undefined, modal);
    const titleWrap = el('div', '', undefined, head);
    el('div', 'lb-title', "Captain's Log & Seamanship Record", titleWrap);
    this.titleSub = el('div', 'lb-sub', '', titleWrap);

    const closeBtn = el('button', 'lb-close', '✕ Close (J)', head);
    closeBtn.type = 'button';
    closeBtn.addEventListener('click', () => this.close());

    const tabsRow = el('div', 'lb-tabs', undefined, modal);
    const defs: [LogbookTab, string][] = [
      ['career', 'Career'],
      ['fleet', 'Fleet'],
      ['challenges', 'Challenges'],
      ['sync', 'Ledger & Sync'],
    ];
    for (const [id, label] of defs) {
      const btn = el('button', 'lb-tab', label, tabsRow);
      btn.type = 'button';
      btn.addEventListener('click', () => {
        this.activeTab = id;
        this.render();
      });
      this.tabBtns.set(id, btn);
    }

    this.bodyEl = el('div', 'lb-body', undefined, modal);

    this.unsub = this.store.subscribe(() => {
      if (this.isOpen) this.render();
    });

    window.addEventListener('keydown', (e) => {
      if (e.code === 'Escape' && this.isOpen) {
        this.close();
      }
    });
  }

  setChallenges(challenges: readonly ChallengeSpec[]): void {
    this.challenges = challenges;
    if (this.isOpen) this.render();
  }

  open(tab?: LogbookTab): void {
    if (tab) this.activeTab = tab;
    this.isOpen = true;
    this.backdrop.classList.add('open');
    this.render();
  }

  close(): void {
    this.isOpen = false;
    this.backdrop.classList.remove('open');
  }

  toggle(): void {
    if (this.isOpen) this.close();
    else this.open();
  }

  dispose(): void {
    this.unsub?.();
    this.unsub = null;
    this.backdrop.remove();
  }

  private render(): void {
    const log = this.store.getLog();
    for (const [id, btn] of this.tabBtns) {
      btn.classList.toggle('active', id === this.activeTab);
    }
    const callsign = log.callsign || 'Local Captain';
    this.titleSub.textContent = `${callsign} · ${getTotalNm(log).toFixed(1)} nm · rev ${log.revision}`;

    this.bodyEl.innerHTML = '';
    if (this.activeTab === 'career') this.renderCareer(log);
    else if (this.activeTab === 'fleet') this.renderFleet(log);
    else if (this.activeTab === 'challenges') this.renderChallenges(log);
    else this.renderLedgerAndSync(log);
  }

  private renderCareer(log: CaptainsLog): void {
    const s = log.stats;
    const grid = el('div', 'lb-kpi-grid', undefined, this.bodyEl);

    const kpis: [string, string, string][] = [
      [
        'Lifetime Distance',
        `${getTotalNm(log).toFixed(1)} nm`,
        `Solo ${s.nmSolo.toFixed(1)} · Online ${s.nmOnline.toFixed(1)} · <=2x ${s.nmUnwarped.toFixed(1)}`,
      ],
      [
        'Helm Hours',
        `${s.helmHours.toFixed(1)} hrs`,
        `${s.visitedLakes.length} / 8 Regions visited · ${s.lakePassages} passages`,
      ],
      [
        'Freight & Contracts',
        `${s.cargoTonnesHauled.toLocaleString()} t`,
        `${s.contractsCompleted} contracts · $${Math.round(s.contractCredits).toLocaleString()} credits`,
      ],
      [
        'Lockages',
        `${s.cleanLockages.soo + s.cleanLockages.chicago + s.cleanLockages.welland} clean`,
        `Soo ${s.cleanLockages.soo} · Chicago ${s.cleanLockages.chicago} · Welland ${s.cleanLockages.welland} (${s.totalLockages} total)`,
      ],
      [
        'Berth Seamanship',
        `${s.precisionBerthings} precision`,
        `${s.visitedBerthIds.length} / ${DEFAULT_BERTHS.length} berths · Best touch ${
          s.bestBerthTouchKn !== null ? `${s.bestBerthTouchKn.toFixed(2)} kn` : '--'
        }`,
      ],
      [
        'Storms & Casualties',
        `${s.stormsSurvived} storms`,
        `Groundings ${s.casualties.groundings} · Breakups ${s.casualties.hullBreakups} · Parted ${s.casualties.partedCouplings}`,
      ],
    ];

    for (const [label, val, sub] of kpis) {
      const card = el('div', 'lb-card', undefined, grid);
      el('div', 'lb-kpi-lbl', label, card);
      el('div', 'lb-kpi-val', val, card);
      el('div', 'lb-kpi-sub', sub, card);
    }

    const stormCard = el('div', 'lb-card', undefined, this.bodyEl);
    el('div', 'lb-kpi-lbl', 'Worst Storm Survived', stormCard);
    if (s.worstStormSurvived) {
      const w = s.worstStormSurvived;
      const ship = CONFIG.vessels.find((v) => v.id === w.vesselChoiceId)?.label.split(' (')[0] ?? w.vesselChoiceId;
      el(
        'div',
        'lb-kpi-sub',
        `Hs ${(w.hsM * 3.28084).toFixed(1)} ft (${w.hsM.toFixed(1)} m) · Wind ${w.windKn.toFixed(0)} kn · Stress ${(
          w.peakGirderStress * 100
        ).toFixed(0)}% · ${LAKE_LABELS[w.lake] ?? w.lake} on ${ship}`,
        stormCard,
      );
    } else {
      el('div', 'lb-kpi-sub', 'Weather 6.6+ ft seas for 3+ min and reach harbor intact to record.', stormCard);
    }
  }

  private renderFleet(log: CaptainsLog): void {
    const list = el('div', 'lb-list', undefined, this.bodyEl);
    for (const choice of CONFIG.vessels) {
      const stats = log.vessels[choice.id];
      const card = el('div', 'lb-card', undefined, list);
      const top = el('div', 'lb-row', undefined, card);
      el('strong', '', choice.label, top);
      el(
        'span',
        'lb-kpi-sub',
        stats ? `${stats.nmSailed.toFixed(1)} nm · ${stats.helmHours.toFixed(1)} hrs` : 'No logged sea time',
        top,
      );
      if (stats) {
        el(
          'div',
          'lb-kpi-sub',
          `Cargo ${stats.tonnesHauled.toLocaleString()} t · Clean Locks ${stats.cleanLockages} · Peak ${stats.peakSogKn.toFixed(1)} kn · Best Touch ${
            stats.bestTouchKn !== null ? `${stats.bestTouchKn.toFixed(2)} kn` : '--'
          }`,
          card,
        );
        if (stats.milestones.length > 0) {
          const badges = el('div', 'lb-badges', undefined, card);
          for (const m of stats.milestones) {
            el('span', `lb-pill${m === 'gale_master' || m === 'silk_touch' ? ' gold' : ''}`, MILESTONE_LABELS[m], badges);
          }
        }
      }
    }
  }

  private renderChallenges(log: CaptainsLog): void {
    const list = el('div', 'lb-list', undefined, this.bodyEl);
    if (this.challenges.length === 0) {
      el('div', 'lb-card lb-muted', 'Challenges catalog is still loading...', list);
      return;
    }

    for (const spec of this.challenges) {
      const rec = log.challenges[spec.id];
      const card = el('div', 'lb-card', undefined, list);
      const top = el('div', 'lb-row', undefined, card);

      const left = el('div', '', undefined, top);
      el('strong', '', `${spec.title} `, left);
      el('div', 'lb-kpi-sub', `${spec.subtitle} · Difficulty ${'★'.repeat(spec.difficulty)} · Par ${fmtTimeS(spec.parTimeS)}`, left);

      const right = el('div', 'lb-row', undefined, top);
      if (rec?.bestGrade) {
        el('span', `lb-grade ${rec.bestGrade}`, rec.bestGrade, right);
        el(
          'span',
          'lb-kpi-sub',
          `${rec.bestScore ?? 0} pts · ${rec.bestElapsedS !== null ? fmtTimeS(rec.bestElapsedS) : '--'}`,
          right,
        );
      } else {
        el('span', 'lb-muted', 'Unattempted', right);
      }

      el('div', 'lb-kpi-sub', spec.briefing, card);

      const actions = el('div', 'lb-row', undefined, card);
      el(
        'span',
        'lb-muted',
        rec ? `${rec.completions}/${rec.attempts} completed` : `Vessel: ${spec.vesselChoiceId}`,
        actions,
      );
      const btnGroup = el('div', 'lb-badges', undefined, actions);

      if (rec?.bestGrade && rec.bestScore !== null && rec.bestElapsedS !== null) {
        const shareBtn = el('button', 'lb-btn', 'Copy "Beat My Run"', btnGroup);
        shareBtn.type = 'button';
        shareBtn.addEventListener('click', () => {
          const token =
            rec.bestShareToken ??
            encodeChallengeShareToken({
              challengeId: spec.id,
              totalScore: rec.bestScore!,
              elapsedS: rec.bestElapsedS!,
              grade: rec.bestGrade!,
              touchKn: rec.bestTouchKn,
              minHullPct: rec.bestHullIntegrity ?? 100,
              cleanRun: (rec.bestHullIntegrity ?? 100) >= 99.5,
              callsign: log.callsign || 'Captain',
            });
          const url = `${window.location.origin}${window.location.pathname}?challenge=${encodeURIComponent(spec.id)}&target=${token}`;
          if (navigator.clipboard?.writeText) {
            void navigator.clipboard.writeText(url).then(() => {
              this.opts.onNotice?.(`Copied Beat-My-Run link for ${spec.title}`);
              shareBtn.textContent = 'Copied!';
              setTimeout(() => {
                shareBtn.textContent = 'Copy "Beat My Run"';
              }, 1600);
            });
          } else {
            this.opts.onNotice?.(url);
          }
        });
      }

      if (this.opts.onLaunchChallenge) {
        const launchBtn = el('button', 'lb-btn primary', 'Launch', btnGroup);
        launchBtn.type = 'button';
        launchBtn.addEventListener('click', () => {
          this.close();
          this.opts.onLaunchChallenge?.(spec);
        });
      }
    }
  }

  private renderLedgerAndSync(log: CaptainsLog): void {
    const backupCard = el('div', 'lb-card', undefined, this.bodyEl);
    el('div', 'lb-kpi-lbl', 'JSON Backup & Cloud Sync (Opt-In)', backupCard);

    const backupBtns = el('div', 'lb-row', undefined, backupCard);
    const fileInput = el('input', '', undefined, backupCard);
    fileInput.type = 'file';
    fileInput.accept = 'application/json,.json';
    fileInput.style.display = 'none';

    let importStrategy: 'merge' | 'replace' = 'merge';
    fileInput.addEventListener('change', () => {
      const file = fileInput.files?.[0];
      if (!file) return;
      void file.text().then((txt) => {
        const res = this.store.importCaptainsLogJson(txt, importStrategy);
        this.opts.onNotice?.(res.ok ? `Captain's Log imported (${importStrategy})` : res.error ?? 'Import failed');
        this.render();
      });
    });

    const leftBtns = el('div', 'lb-badges', undefined, backupBtns);
    const expBtn = el('button', 'lb-btn', 'Export JSON', leftBtns);
    expBtn.type = 'button';
    expBtn.addEventListener('click', () => {
      const json = this.store.exportCaptainsLogJson();
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `shipsim-logbook-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
    });

    const mergeBtn = el('button', 'lb-btn', 'Merge JSON', leftBtns);
    mergeBtn.type = 'button';
    mergeBtn.addEventListener('click', () => {
      importStrategy = 'merge';
      fileInput.value = '';
      fileInput.click();
    });

    const replaceBtn = el('button', 'lb-btn warn', 'Replace JSON', leftBtns);
    replaceBtn.type = 'button';
    replaceBtn.addEventListener('click', () => {
      importStrategy = 'replace';
      fileInput.value = '';
      fileInput.click();
    });

    const syncRow = el('div', 'lb-row', undefined, backupCard);
    const curKey = this.store.getSyncKey();
    const keyInput = el('input', 'lb-input', undefined, syncRow);
    keyInput.type = 'text';
    keyInput.value = curKey ?? '';
    keyInput.placeholder = 'Sync key (SS-XXXX-XXXX-XXXX-XXXX) or click Generate';

    const syncBtns = el('div', 'lb-badges', undefined, syncRow);
    const genBtn = el('button', 'lb-btn', 'Generate Key', syncBtns);
    genBtn.type = 'button';
    genBtn.addEventListener('click', () => {
      const fresh = generateSyncKey();
      keyInput.value = fresh;
      this.store.setSyncKey(fresh);
      this.render();
    });

    const saveSyncBtn = el('button', 'lb-btn primary', 'Sync Now', syncBtns);
    saveSyncBtn.type = 'button';
    saveSyncBtn.addEventListener('click', () => {
      if (keyInput.value.trim().length >= 16) {
        this.store.setSyncKey(keyInput.value.trim());
      }
      saveSyncBtn.disabled = true;
      saveSyncBtn.textContent = 'Syncing...';
      void this.store.syncWithCloud(true).then((res) => {
        this.opts.onNotice?.(res.message);
        this.render();
      });
    });

    if (curKey) {
      const disableBtn = el('button', 'lb-btn warn', 'Disable Sync', syncBtns);
      disableBtn.type = 'button';
      disableBtn.addEventListener('click', () => {
        this.store.setSyncKey(null);
        this.render();
      });
    }

    const syncInfo = this.store.getLastSyncMessage() || (curKey ? 'Cloud sync enabled (auto-coalesced 10m).' : 'Local-only mode.');
    el('div', 'lb-kpi-sub', syncInfo, backupCard);

    el('div', 'lb-kpi-lbl', `Chronological Ledger (${log.ledger.length} entries)`, this.bodyEl);
    if (log.ledger.length === 0) {
      el('div', 'lb-card lb-muted', 'No voyage milestones logged yet. Complete lockages, dockings, or contracts to fill your log.', this.bodyEl);
      return;
    }

    const list = el('div', 'lb-list', undefined, this.bodyEl);
    for (const entry of log.ledger) {
      const row = el('div', 'lb-ledger-row', undefined, list);
      el('span', '', entry.summary, row);
      const dt = new Date(entry.recordedAtMs).toLocaleDateString();
      el('span', 'lb-muted', `${LAKE_LABELS[entry.lake] ?? entry.lake} · ${dt}`, row);
    }
  }
}
