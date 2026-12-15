// Top-center live Challenge HUD pill: stage objective, distance/bearing, hold meter, timer, and target delta.

import type { ChallengeBestRecord, ChallengeSnapshot, ShareTargetRecord } from '@shipsim/sim-core';

const CSS = `
.ch-hud{position:absolute;top:max(14px,env(safe-area-inset-top));left:50%;transform:translateX(-50%);z-index:16;display:none;flex-direction:column;align-items:center;gap:4px;min-width:290px;max-width:min(92vw,460px);padding:8px 14px;border-radius:9px;background:rgba(7,18,28,.86);border:1px solid rgba(255,208,90,.48);box-shadow:0 10px 28px rgba(0,0,0,.45);backdrop-filter:blur(5px);-webkit-backdrop-filter:blur(5px);pointer-events:none;font:12px/1.3 ui-monospace,SFMono-Regular,Menlo,monospace;color:#eef6fb}
.ch-hud.active{display:flex}
.ch-hud-top{width:100%;display:flex;justify-content:space-between;align-items:center;gap:12px}
.ch-hud-stage{font-size:10.5px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:#ffd257}
.ch-hud-timer{font-size:13px;font-weight:700;color:#fff}
.ch-hud-obj{width:100%;font-size:12.5px;font-weight:700;color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ch-hud-sub{width:100%;display:flex;justify-content:space-between;align-items:center;gap:10px;font-size:11px;color:#9fc6df}
.ch-hud-bar{width:100%;height:5px;border-radius:3px;background:rgba(255,255,255,.12);overflow:hidden;display:none}
.ch-hud-bar.show{display:block}
.ch-hud-fill{height:100%;background:linear-gradient(90deg,#ffd257,#58efaa);width:0%}
@media (max-width:680px){
  .ch-hud{top:max(54px,calc(env(safe-area-inset-top) + 46px));min-width:240px;padding:6px 10px}
}
`;

function fmtClock(sec: number): string {
  const s = Math.max(0, sec);
  const mm = String(Math.floor(s / 60)).padStart(2, '0');
  const ss = (s % 60).toFixed(1).padStart(4, '0');
  return `${mm}:${ss}`;
}

export class ChallengeHud {
  private readonly root: HTMLDivElement;
  private readonly stageEl: HTMLDivElement;
  private readonly timerEl: HTMLDivElement;
  private readonly objEl: HTMLDivElement;
  private readonly subLeft: HTMLSpanElement;
  private readonly subRight: HTMLSpanElement;
  private readonly barEl: HTMLDivElement;
  private readonly fillEl: HTMLDivElement;

  constructor(parent: HTMLElement) {
    if (!document.getElementById('ch-hud-style')) {
      const style = document.createElement('style');
      style.id = 'ch-hud-style';
      style.textContent = CSS;
      document.head.appendChild(style);
    }

    this.root = document.createElement('div');
    this.root.className = 'ch-hud';

    const top = document.createElement('div');
    top.className = 'ch-hud-top';
    this.stageEl = document.createElement('div');
    this.stageEl.className = 'ch-hud-stage';
    this.timerEl = document.createElement('div');
    this.timerEl.className = 'ch-hud-timer';
    top.append(this.stageEl, this.timerEl);

    this.objEl = document.createElement('div');
    this.objEl.className = 'ch-hud-obj';

    const sub = document.createElement('div');
    sub.className = 'ch-hud-sub';
    this.subLeft = document.createElement('span');
    this.subRight = document.createElement('span');
    sub.append(this.subLeft, this.subRight);

    this.barEl = document.createElement('div');
    this.barEl.className = 'ch-hud-bar';
    this.fillEl = document.createElement('div');
    this.fillEl.className = 'ch-hud-fill';
    this.barEl.appendChild(this.fillEl);

    this.root.append(top, this.objEl, sub, this.barEl);
    parent.appendChild(this.root);
  }

  update(
    snap: ChallengeSnapshot | undefined,
    target: ShareTargetRecord | null,
    personalBest: ChallengeBestRecord | undefined,
  ): void {
    if (!snap) {
      this.root.classList.remove('active');
      return;
    }
    this.root.classList.add('active');
    this.stageEl.textContent = `STAGE ${snap.stageIndex + 1}/${snap.stageCount} · ${snap.title}`;
    this.timerEl.textContent = `${fmtClock(snap.elapsedS)} / Par ${fmtClock(snap.parTimeS)}`;
    this.objEl.textContent = snap.objectiveLabel;

    const distTxt =
      snap.distanceToTargetM >= 1852
        ? `${(snap.distanceToTargetM / 1852).toFixed(2)} nm`
        : `${snap.distanceToTargetM} m`;
    this.subLeft.textContent = `Target ${distTxt} @ ${String(snap.bearingToTargetDeg).padStart(3, '0')}° · Hull ${snap.minHullIntegrity.toFixed(0)}%`;

    if (target) {
      const delta = snap.elapsedS - target.elapsedS;
      const sign = delta >= 0 ? '+' : '-';
      this.subRight.textContent = `vs ${target.callsign} (${sign}${fmtClock(Math.abs(delta))})`;
      this.subRight.style.color = delta <= 0 ? '#66efb0' : '#ffd257';
    } else if (personalBest?.bestScore !== null && personalBest?.bestScore !== undefined) {
      this.subRight.textContent = `PB ${personalBest.bestScore} pts (${personalBest.bestGrade ?? '-'})`;
      this.subRight.style.color = '#9fc6df';
    } else {
      this.subRight.textContent = `Stress ${(snap.peakStressRatio * 100).toFixed(0)}%`;
      this.subRight.style.color = '#9fc6df';
    }

    if (snap.holdProgressFrac > 0) {
      this.barEl.classList.add('show');
      this.fillEl.style.width = `${Math.round(snap.holdProgressFrac * 100)}%`;
    } else {
      this.barEl.classList.remove('show');
    }
  }
}
