// End-of-run 4-pillar Seamanship Report Card modal with 1-click "Beat My Run" share link generator.

import {
  encodeChallengeShareToken,
  type ChallengeReportCard,
  type ChallengeSpec,
  type ShareTargetRecord,
} from '@shipsim/sim-core';

const CSS = `
.rc-backdrop{position:fixed;inset:0;z-index:130;display:none;align-items:center;justify-content:center;padding:16px;background:rgba(4,11,18,.78);backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);pointer-events:auto;font:12.5px/1.4 ui-monospace,SFMono-Regular,Menlo,monospace;color:#e8f1f7}
.rc-backdrop.open{display:flex}
.rc-modal{width:min(92vw,580px);background:rgba(8,20,31,.97);border:1px solid rgba(160,205,235,.34);border-radius:11px;padding:18px 20px;box-shadow:0 24px 64px rgba(0,0,0,.7);display:flex;flex-direction:column;gap:12px}
.rc-head{display:flex;justify-content:space-between;align-items:center;gap:12px}
.rc-kicker{font-size:10.5px;font-weight:700;letter-spacing:.1em;text-transform:uppercase;color:#6fbbe8}
.rc-title{font-size:17px;font-weight:700;color:#fff;margin:2px 0}
.rc-stamp{font-size:28px;font-weight:800;padding:6px 14px;border-radius:8px;border:2px solid rgba(160,205,235,.35)}
.rc-stamp.S{border-color:#ffd257;color:#ffd257;background:rgba(76,56,14,.55)}
.rc-stamp.A{border-color:#58efaa;color:#58efaa;background:rgba(16,58,38,.55)}
.rc-stamp.B{border-color:#4fb6f0;color:#4fb6f0;background:rgba(16,44,68,.55)}
.rc-stamp.C{border-color:#ff8478;color:#ff8478;background:rgba(68,22,20,.55)}
.rc-stamp.fail{border-color:#ff6b63;color:#ff6b63;background:rgba(72,20,20,.65);font-size:16px}
.rc-pb{display:inline-block;padding:2px 8px;border-radius:999px;font-size:10.5px;font-weight:700;background:rgba(82,227,154,.2);border:1px solid rgba(82,227,154,.6);color:#66efb0}
.rc-pillars{display:flex;flex-direction:column;gap:8px;background:rgba(12,26,40,.78);border:1px solid rgba(160,205,235,.18);border-radius:8px;padding:11px 12px}
.rc-pillar{display:flex;flex-direction:column;gap:3px}
.rc-prow{display:flex;justify-content:space-between;font-size:11.5px}
.rc-track{height:6px;border-radius:3px;background:rgba(255,255,255,.1);overflow:hidden}
.rc-fill{height:100%;background:linear-gradient(90deg,#3fa7e0,#66efb0)}
.rc-summary{display:grid;grid-template-columns:1fr 1fr;gap:6px 12px;font-size:11.5px;color:#b8d4e6}
.rc-compare{padding:9px 11px;border-radius:7px;background:rgba(18,38,58,.72);border:1px solid rgba(130,210,255,.32);font-size:11.5px}
.rc-actions{display:flex;gap:8px;flex-wrap:wrap;justify-content:flex-end}
.rc-btn{padding:8px 12px;border-radius:6px;border:1px solid rgba(160,200,230,.34);background:rgba(20,46,70,.92);color:#eef6fb;font:inherit;font-size:11.5px;font-weight:700;cursor:pointer}
.rc-btn.primary{background:linear-gradient(180deg,rgba(45,138,196,.95),rgba(26,98,148,.95));border-color:rgba(130,210,255,.7);color:#fff}
.rc-btn.amber{background:rgba(76,56,16,.88);border-color:rgba(255,210,87,.65);color:#ffe28a}
.rc-btn:disabled{opacity:.48;cursor:not-allowed}
`;

export interface ReportCardCallbacks {
  onRetry: () => void;
  onOpenLogbook: () => void;
  onExit: () => void;
  onNotice?: (text: string) => void;
}

function fmtClock(sec: number): string {
  const s = Math.max(0, sec);
  const mm = String(Math.floor(s / 60)).padStart(2, '0');
  const ss = (s % 60).toFixed(1).padStart(4, '0');
  return `${mm}:${ss}`;
}

export class ReportCardModal {
  private readonly backdrop: HTMLDivElement;
  private readonly modal: HTMLDivElement;
  private isOpen = false;

  constructor(
    parent: HTMLElement,
    private readonly cb: ReportCardCallbacks,
  ) {
    if (!document.getElementById('rc-modal-style')) {
      const style = document.createElement('style');
      style.id = 'rc-modal-style';
      style.textContent = CSS;
      document.head.appendChild(style);
    }

    this.backdrop = document.createElement('div');
    this.backdrop.className = 'rc-backdrop';
    this.backdrop.addEventListener('pointerdown', (e) => e.stopPropagation());

    this.modal = document.createElement('div');
    this.modal.className = 'rc-modal';
    this.backdrop.appendChild(this.modal);
    parent.appendChild(this.backdrop);
  }

  close(): void {
    this.isOpen = false;
    this.backdrop.classList.remove('open');
  }

  getIsOpen(): boolean {
    return this.isOpen;
  }

  show(
    card: ChallengeReportCard,
    spec: ChallengeSpec,
    callsign: string,
    isPersonalBest: boolean,
    target: ShareTargetRecord | null,
  ): void {
    this.isOpen = true;
    this.backdrop.classList.add('open');
    this.modal.innerHTML = '';

    const head = document.createElement('div');
    head.className = 'rc-head';
    const titleBox = document.createElement('div');
    const kicker = document.createElement('div');
    kicker.className = 'rc-kicker';
    kicker.textContent = card.passed ? 'Challenge Complete' : 'Challenge Disqualified';
    const title = document.createElement('div');
    title.className = 'rc-title';
    title.textContent = spec.title;
    titleBox.append(kicker, title);
    if (isPersonalBest && card.passed) {
      const pb = document.createElement('span');
      pb.className = 'rc-pb';
      pb.textContent = '★ NEW PERSONAL BEST';
      titleBox.appendChild(pb);
    }

    const stamp = document.createElement('div');
    stamp.className = `rc-stamp ${card.passed ? card.grade : 'fail'}`;
    stamp.textContent = card.passed ? card.grade : 'FAIL';
    head.append(titleBox, stamp);
    this.modal.appendChild(head);

    if (!card.passed && card.failReason) {
      const reason = document.createElement('div');
      reason.className = 'rc-compare';
      reason.style.borderColor = 'rgba(255,107,99,0.55)';
      reason.style.color = '#ffb2ad';
      reason.textContent = `Reason: ${card.failReason}`;
      this.modal.appendChild(reason);
    }

    const pillars = document.createElement('div');
    pillars.className = 'rc-pillars';
    const rows: [string, number, number][] = [
      ['1. Time vs Par', card.pillars.timeScore, 300],
      ['2. Hull Integrity', card.pillars.hullScore, 300],
      ['3. Structural & Line Stress', card.pillars.stressScore, 200],
      ['4. Seamanship / Execution', card.pillars.executionScore, 200],
    ];
    for (const [label, pts, max] of rows) {
      const wrap = document.createElement('div');
      wrap.className = 'rc-pillar';
      const prow = document.createElement('div');
      prow.className = 'rc-prow';
      const l = document.createElement('span');
      l.textContent = label;
      const r = document.createElement('strong');
      r.textContent = `${pts} / ${max}`;
      prow.append(l, r);
      const track = document.createElement('div');
      track.className = 'rc-track';
      const fill = document.createElement('div');
      fill.className = 'rc-fill';
      fill.style.width = `${Math.round((pts / max) * 100)}%`;
      track.appendChild(fill);
      wrap.append(prow, track);
      pillars.appendChild(wrap);
    }
    const totalRow = document.createElement('div');
    totalRow.className = 'rc-prow';
    totalRow.style.borderTop = '1px solid rgba(160,205,235,0.18)';
    totalRow.style.paddingTop = '6px';
    totalRow.style.fontSize = '13px';
    const tL = document.createElement('strong');
    tL.textContent = 'Total Seamanship Score';
    const tR = document.createElement('strong');
    tR.textContent = `${card.totalScore} / 1000`;
    totalRow.append(tL, tR);
    pillars.appendChild(totalRow);
    this.modal.appendChild(pillars);

    const summary = document.createElement('div');
    summary.className = 'rc-summary';
    const statsList: [string, string][] = [
      ['Elapsed', `${fmtClock(card.elapsedS)} (Par ${fmtClock(spec.parTimeS)})`],
      ['Min Hull', `${card.minHullIntegrity.toFixed(1)}%`],
      ['Peak Stress', `${(card.peakStressRatio * 100).toFixed(0)}%`],
      ['Docking Touch', card.touchSpeedKn !== null ? `${card.touchSpeedKn.toFixed(2)} kn` : 'N/A'],
    ];
    for (const [k, v] of statsList) {
      const cell = document.createElement('div');
      cell.textContent = `${k}: ${v}`;
      summary.appendChild(cell);
    }
    this.modal.appendChild(summary);

    if (target) {
      const cmp = document.createElement('div');
      cmp.className = 'rc-compare';
      const beatScore = card.passed && card.totalScore > target.totalScore;
      const tiedFaster = card.passed && card.totalScore === target.totalScore && card.elapsedS < target.elapsedS;
      const won = beatScore || tiedFaster;
      const diffPts = card.totalScore - target.totalScore;
      const diffTxt = `${diffPts >= 0 ? '+' : ''}${diffPts} pts`;
      cmp.textContent = won
        ? `VICTORY vs Capt. ${target.callsign} (${target.totalScore} pts · ${fmtClock(target.elapsedS)}) [${diffTxt}]`
        : `Target: Capt. ${target.callsign} (${target.totalScore} pts · ${fmtClock(target.elapsedS)}) [${diffTxt}]`;
      cmp.style.borderColor = won ? 'rgba(102,239,176,0.55)' : 'rgba(255,210,87,0.48)';
      this.modal.appendChild(cmp);
    }

    const actions = document.createElement('div');
    actions.className = 'rc-actions';

    const retryBtn = document.createElement('button');
    retryBtn.type = 'button';
    retryBtn.className = 'rc-btn primary';
    retryBtn.textContent = 'Retry (R)';
    retryBtn.addEventListener('click', () => {
      this.close();
      this.cb.onRetry();
    });

    const shareBtn = document.createElement('button');
    shareBtn.type = 'button';
    shareBtn.className = 'rc-btn amber';
    shareBtn.textContent = 'Copy "Beat My Run" Link';
    shareBtn.disabled = !card.passed;
    shareBtn.addEventListener('click', () => {
      const token = encodeChallengeShareToken({
        challengeId: spec.id,
        totalScore: card.totalScore,
        elapsedS: card.elapsedS,
        grade: card.grade,
        touchKn: card.touchSpeedKn,
        minHullPct: card.minHullIntegrity,
        cleanRun: card.minHullIntegrity >= 99.5 && !card.hadGrounding,
        callsign: callsign || 'Captain',
      });
      const url = `${window.location.origin}${window.location.pathname}?challenge=${encodeURIComponent(spec.id)}&target=${token}`;
      if (navigator.clipboard?.writeText) {
        void navigator.clipboard.writeText(url).then(() => {
          shareBtn.textContent = 'Link Copied!';
          this.cb.onNotice?.('Copied "Beat My Run" challenge link');
        });
      } else {
        this.cb.onNotice?.(url);
      }
    });

    const logBtn = document.createElement('button');
    logBtn.type = 'button';
    logBtn.className = 'rc-btn';
    logBtn.textContent = "Captain's Log";
    logBtn.addEventListener('click', () => {
      this.close();
      this.cb.onOpenLogbook();
    });

    const exitBtn = document.createElement('button');
    exitBtn.type = 'button';
    exitBtn.className = 'rc-btn';
    exitBtn.textContent = 'Exit Challenge';
    exitBtn.addEventListener('click', () => {
      this.close();
      this.cb.onExit();
    });

    actions.append(retryBtn, shareBtn, logBtn, exitBtn);
    this.modal.appendChild(actions);
  }
}
