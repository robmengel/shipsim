// Collapsible Bridge Helm Console: houses EngineTelegraph, GyroTape, Autopilot strip,
// bow thruster panel, RudderIndicator, bridge-wing station controls, and night dimming.

import type { ArpaEvaluationResult } from '@shipsim/sim-core/sim/nav/Arpa';
import type { SounderSnapshot } from '@shipsim/sim-core/sim/nav/DepthSounderModel';
import type { VhfChannel, VhfSnapshot } from '@shipsim/sim-core/sim/nav/VhfRadioModel';
import { formatEtaShort, type RouteGuidanceSnapshot } from '@shipsim/sim-core/sim/nav/RoutePlanner';
import type { AutopilotMode, AutopilotSnapshot } from '@shipsim/sim-core/sim/nav/Autopilot';
import type { VesselSnapshot, WorldSnapshot } from '@shipsim/sim-core/shared/types';
import { mToFt, msToKn, radToDeg } from '@shipsim/sim-core/shared/units';
import type { Geo, LakeId } from '@shipsim/sim-core/sim/world/Geo';
import type { BridgeStation, CameraMode } from '../render/camera/CameraRig';
import type { ShorelineData } from '../render/terrain/ShorelineMesh';
import type { WiperMode } from '../render/vessels/pilothouseWeather';
import { EngineTelegraph } from './controls/EngineTelegraph';
import { getHelmPalette, resolveHelmNightBlend, type HelmDimMode } from './helmTheme';
import { DepthSounder } from './instruments/DepthSounder';
import { GyroTape } from './instruments/GyroTape';
import { RadarPpi } from './instruments/RadarPpi';
import { RudderIndicator } from './instruments/RudderIndicator';
import { VhfRadio } from './instruments/VhfRadio';

export type HelmTab = 'helm' | 'radar' | 'sounder' | 'vhf';

export interface HelmConsoleCallbacks {
  onThrottle: (val: number) => void;
  onRudder: (rad: number) => void;
  onThruster: (val: number | null) => void;
  onApSetMode: (mode: AutopilotMode) => void;
  onApNudge: (deltaDeg: number) => void;
  onApSync: () => void;
  onOpenRoutePlanner: () => void;
  onBridgeStation: (station: BridgeStation) => void;
  onBridgeRecenter: () => void;
  onCycleWiper?: () => void;
  onToggleHorizonStab?: () => void;
  onOpenChanged: (open: boolean) => void;
  onTabChanged?: (tab: HelmTab) => void;
  onRadarToggleAcquire: (id: string) => void;
  onRadarAckAlarm: () => void;
  onRadarAutoGuardChanged?: (enabled: boolean) => void;
  onSounderCycleRange: () => void;
  onSounderStepThreshold: (dir: -1 | 1) => void;
  onSounderAck: () => void;
  onSounderClear: () => void;
  onVhfSelectChannel: (ch: VhfChannel) => void;
  onVhfToggleDualWatch: () => void;
  onVhfToggleSquelchMute: () => void;
  onVhfTransmitSecurity: () => void;
  onVhfTransmitPassing: () => void;
  onVhfTransmitLockHail: () => void;
  onVhfRequestWeather: () => void;
  onVhfClearLog: () => void;
}

const HELM_CSS = `
.helm-console{position:absolute;bottom:max(14px,env(safe-area-inset-bottom));left:max(12px,env(safe-area-inset-left));right:calc(max(12px,env(safe-area-inset-right)) + var(--helm-right-pad,212px));max-width:740px;z-index:12;display:none;flex-direction:column;gap:7px;padding:8px 10px;border-radius:10px;background:rgba(8,18,28,.88);border:1px solid rgba(140,196,232,.3);box-shadow:0 12px 32px rgba(0,0,0,.46);backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);pointer-events:auto;font:12px/1.3 ui-monospace,SFMono-Regular,Menlo,monospace;color:#e8f1f7;transition:background .25s ease,border-color .25s ease,color .25s ease}
.helm-console.open{display:flex}
.helm-console.helm-night{background:rgba(18,6,8,.94);border-color:rgba(205,76,58,.44);color:#ffa68a}
.helm-console .hc-head{display:flex;align-items:center;justify-content:space-between;gap:8px;padding-bottom:5px;border-bottom:1px solid rgba(140,196,232,.18);flex-wrap:wrap}
.helm-console.helm-night .hc-head{border-bottom-color:rgba(205,76,58,.28)}
.helm-console .hc-tabs{display:flex;align-items:center;gap:5px;min-width:0}
.helm-console .hc-tab{font:inherit;font-size:10.5px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;padding:3px 8px;border-radius:5px;background:rgba(16,34,50,.75);border:1px solid rgba(140,196,232,.24);color:#9fc3dc;white-space:nowrap;cursor:pointer}
.helm-console .hc-tab.active{background:rgba(63,167,224,.28);border-color:rgba(140,210,250,.68);color:#fff}
.helm-console .hc-tab.danger{border-color:rgba(255,95,85,.85);color:#ffb3ad;background:rgba(92,22,20,.78)}
.helm-console.helm-night .hc-tab{background:rgba(32,10,10,.82);border-color:rgba(205,76,58,.32);color:#c87260}
.helm-console.helm-night .hc-tab.active{background:rgba(180,52,36,.36);border-color:rgba(255,112,84,.72);color:#ffd0be}
.helm-console .hc-radar-pane{display:none}
.helm-console .hc-radar-pane.show{display:block}
.helm-console .hc-sounder-pane{display:none}
.helm-console .hc-sounder-pane.show{display:block}
.helm-console .hc-sounder{display:grid;grid-template-columns:minmax(260px,1fr) 168px;gap:8px;align-items:stretch}
.helm-console .hc-snd-chart-wrap{min-width:0;border-radius:6px;overflow:hidden;border:1px solid rgba(140,196,232,.24);background:#06131f}
.helm-console.helm-night .hc-snd-chart-wrap{border-color:rgba(205,76,58,.36);background:#120406}
.helm-console .hc-snd-canvas{display:block;width:100%;height:178px}
.helm-console .hc-snd-side{display:flex;flex-direction:column;gap:5px;min-width:0}
.helm-console .hc-snd-bigcard{padding:5px 7px;border-radius:6px;background:rgba(11,24,38,.82);border:1px solid rgba(140,196,232,.22)}
.helm-console.helm-night .hc-snd-bigcard{background:rgba(26,8,10,.88);border-color:rgba(205,76,58,.32)}
.helm-console .hc-snd-lbl{font-size:9px;font-weight:700;letter-spacing:.08em;color:#8fb0c6}
.helm-console.helm-night .hc-snd-lbl{color:#be604e}
.helm-console .hc-snd-bigrow{display:flex;align-items:baseline;gap:5px;margin-top:1px}
.helm-console .hc-snd-big{font-size:24px;font-weight:700;line-height:1.05}
.helm-console .hc-snd-unit{font-size:10px;color:#8fb0c6}
.helm-console.helm-night .hc-snd-unit{color:#be604e}
.helm-console .hc-snd-stats{display:flex;flex-direction:column;gap:2px;padding:5px 7px;border-radius:6px;background:rgba(11,24,38,.78);border:1px solid rgba(140,196,232,.2);font-size:10px}
.helm-console.helm-night .hc-snd-stats{background:rgba(26,8,10,.86);border-color:rgba(205,76,58,.32)}
.helm-console .hc-snd-row{display:flex;justify-content:space-between;gap:5px}
.helm-console .hc-snd-row span{color:#8fb0c6}
.helm-console.helm-night .hc-snd-row span{color:#be604e}
.helm-console .hc-snd-row b.warn{color:#ffd257}
.helm-console .hc-snd-row b.bad{color:#ff5d55}
.helm-console .hc-snd-rng{width:100%;text-align:center}
.helm-console .hc-snd-ctrl-row{display:flex;align-items:center;justify-content:space-between;gap:4px}
.helm-console .hc-snd-ctrl-lbl{font-size:9.5px;font-weight:700;color:#8fb0c6;letter-spacing:.05em}
.helm-console.helm-night .hc-snd-ctrl-lbl{color:#be604e}
.helm-console .hc-snd-alm-val{font-size:11px;font-weight:700;min-width:32px;text-align:center}
.helm-console .hc-snd-act-row{display:grid;grid-template-columns:1fr 1fr;gap:4px;margin-top:auto}
.helm-console .hc-vhf-pane{display:none}
.helm-console .hc-vhf-pane.show{display:block}
.helm-console .hc-vhf{display:grid;grid-template-columns:minmax(280px,1fr) 172px;gap:8px;align-items:stretch}
.helm-console .hc-vhf-left{display:flex;flex-direction:column;gap:5px;min-width:0}
.helm-console .hc-vhf-bar{display:flex;align-items:center;justify-content:space-between;gap:6px;padding:4px 7px;border-radius:6px;background:rgba(11,24,38,.86);border:1px solid rgba(140,196,232,.24);flex-wrap:wrap}
.helm-console.helm-night .hc-vhf-bar{background:rgba(26,8,10,.92);border-color:rgba(205,76,58,.36)}
.helm-console .hc-vhf-lcd-grp{display:flex;align-items:center;gap:4px;min-width:0}
.helm-console .hc-vhf-lcd{font-size:11px;font-weight:700;letter-spacing:.04em;color:#7ef2c8}
.helm-console.helm-night .hc-vhf-lcd{color:#ffb074}
.helm-console .hc-vhf-badge,.helm-console .hc-vhf-led{font-size:8.5px;font-weight:700;padding:1px 4px;border-radius:3px;border:1px solid rgba(140,196,232,.26);color:#6e8fa6;letter-spacing:.05em}
.helm-console .hc-vhf-badge.on{border-color:rgba(94,224,138,.65);color:#8df2b2;background:rgba(24,96,60,.4)}
.helm-console.helm-night .hc-vhf-badge.on{border-color:rgba(255,179,92,.7);color:#ffd29c;background:rgba(110,44,18,.45)}
.helm-console .hc-vhf-led.rx{border-color:rgba(94,224,138,.85);color:#062111;background:#5ee08a}
.helm-console .hc-vhf-led.tx{border-color:rgba(255,112,96,.9);color:#2b0604;background:#ff7060}
.helm-console .hc-vhf-zone{font-size:9.5px;color:#9fc3dc;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:210px}
.helm-console.helm-night .hc-vhf-zone{color:#cf7460}
.helm-console .hc-vhf-log{height:146px;overflow-y:auto;padding:5px 6px;border-radius:6px;background:rgba(6,15,24,.9);border:1px solid rgba(140,196,232,.2);display:flex;flex-direction:column;gap:4px}
.helm-console.helm-night .hc-vhf-log{background:rgba(16,4,6,.94);border-color:rgba(205,76,58,.3)}
.helm-console .hc-vhf-empty{margin:auto;font-size:10px;color:#7292a8;text-align:center}
.helm-console.helm-night .hc-vhf-empty{color:#9a5244}
.helm-console .hc-vhf-msg{padding:4px 6px;border-radius:4px;background:rgba(14,30,46,.76);border-left:2px solid rgba(120,185,228,.48);font-size:10px;line-height:1.28}
.helm-console.helm-night .hc-vhf-msg{background:rgba(32,10,12,.8);border-left-color:rgba(210,92,72,.52)}
.helm-console .hc-vhf-msg.self{background:rgba(18,42,58,.78);border-left-color:#3fa7e0}
.helm-console .hc-vhf-msg.security{border-left-color:#ffd257}
.helm-console .hc-vhf-msg.urgent,.helm-console .hc-vhf-msg.distress{border-left-color:#ff5d55;background:rgba(68,18,20,.72)}
.helm-console .hc-vhf-msg-head{display:flex;align-items:center;gap:5px;margin-bottom:2px;font-size:9px}
.helm-console .hc-vhf-time{color:#7da0b8}
.helm-console.helm-night .hc-vhf-time{color:#a85848}
.helm-console .hc-vhf-ch{font-weight:700;padding:0 4px;border-radius:3px;font-size:8.5px;border:1px solid rgba(140,196,232,.35)}
.helm-console .hc-vhf-ch.ch16{color:#ffb3ad;border-color:rgba(255,95,85,.72);background:rgba(110,20,20,.55)}
.helm-console .hc-vhf-ch.ch13{color:#a6e3ff;border-color:rgba(63,167,224,.65);background:rgba(22,68,96,.5)}
.helm-console .hc-vhf-ch.ch14{color:#ffe599;border-color:rgba(255,210,87,.65);background:rgba(92,68,16,.5)}
.helm-console .hc-vhf-ch.chwx{color:#9ff7d0;border-color:rgba(94,224,138,.65);background:rgba(20,82,58,.5)}
.helm-console .hc-vhf-sender{font-weight:700;color:#dcebf5;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.helm-console.helm-night .hc-vhf-sender{color:#ffc2a8}
.helm-console .hc-vhf-text{color:#cfe2ee;word-break:break-word}
.helm-console.helm-night .hc-vhf-text{color:#f2a88c}
.helm-console .hc-vhf-side{display:flex;flex-direction:column;gap:5px;min-width:0}
.helm-console .hc-vhf-keypad{display:grid;grid-template-columns:repeat(3,1fr);gap:3px}
.helm-console .hc-vhf-chbtn{text-align:center;padding:4px 2px}
.helm-console .hc-vhf-util{display:grid;grid-template-columns:1.25fr 1fr .8fr;gap:3px}
.helm-console .hc-vhf-ptt{display:grid;grid-template-columns:1fr 1fr;gap:3px}
.helm-console .hc-radar{display:grid;grid-template-columns:214px minmax(220px,1fr);gap:8px;align-items:stretch}
.helm-console .hc-radar-ppi{display:flex;align-items:center;justify-content:center}
.helm-console .hc-radar-canvas{display:block;border-radius:50%;cursor:crosshair}
.helm-console .hc-radar-side{display:flex;flex-direction:column;gap:5px;min-width:0}
.helm-console .hc-radar-row{display:flex;align-items:center;gap:4px;flex-wrap:wrap}
.helm-console .hc-radar-rng{min-width:44px;text-align:center;font-size:10px;font-weight:700}
.helm-console .hc-radar-knob{display:inline-flex;align-items:center;gap:3px;font-size:9.5px;color:#9fc3dc}
.helm-console.helm-night .hc-radar-knob{color:#d07460}
.helm-console .hc-radar-knob input{width:54px;accent-color:#35f27a}
.helm-console.helm-night .hc-radar-knob input{accent-color:#ff7840}
.helm-console .hc-btn.danger-pulse{background:rgba(155,32,26,.92);border-color:#ff7a70;color:#fff}
.helm-console .hc-radar-card{padding:5px 7px;border-radius:6px;background:rgba(11,24,38,.82);border:1px solid rgba(140,196,232,.2);display:flex;flex-direction:column;gap:4px}
.helm-console.helm-night .hc-radar-card{background:rgba(26,8,10,.88);border-color:rgba(205,76,58,.32)}
.helm-console .hc-radar-card-head{display:flex;align-items:center;justify-content:space-between;gap:5px}
.helm-console .hc-radar-card-title{font-size:10.5px;font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
.helm-console .hc-radar-card-btns{display:flex;gap:2px;flex-shrink:0}
.helm-console .hc-radar-grid{display:grid;grid-template-columns:1fr 1fr;gap:2px 8px;font-size:10px}
.helm-console .hc-radar-grid>div{display:flex;justify-content:space-between;gap:4px}
.helm-console .hc-radar-grid>div.wide{grid-column:1 / -1}
.helm-console .hc-radar-grid span{color:#8fb0c6}
.helm-console.helm-night .hc-radar-grid span{color:#be604e}
.helm-console .hc-radar-grid .warn b{color:#ffd257}
.helm-console .hc-radar-grid .bad b{color:#ff5d55}
.helm-console .hc-radar-list{display:flex;flex-direction:column;gap:2px;max-height:76px;overflow-y:auto}
.helm-console .hc-radar-item{display:flex;justify-content:space-between;gap:6px;padding:3px 6px;border-radius:4px;border:1px solid rgba(140,196,232,.16);background:rgba(12,27,40,.72);color:inherit;font:inherit;font-size:9.5px;cursor:pointer;text-align:left}
.helm-console .hc-radar-item .name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
.helm-console .hc-radar-item.sel{border-color:rgba(255,255,255,.65);background:rgba(32,64,86,.82)}
.helm-console .hc-radar-item.warn{border-color:rgba(255,210,87,.58);color:#ffe494}
.helm-console .hc-radar-item.bad{border-color:rgba(255,93,85,.72);color:#ffaaa6}
.helm-console .hc-radar-ebl{font-size:9.5px;color:#9fc3dc;text-align:right;margin-top:auto}
.helm-console.helm-night .hc-radar-ebl{color:#d07460}
.helm-console .hc-chip{font-size:10.5px;color:#9fc3dc;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.helm-console.helm-night .hc-chip{color:#cf6f58}
.helm-console .hc-tools{display:flex;align-items:center;gap:4px;flex-wrap:wrap;justify-content:flex-end}
.helm-console .hc-wings{display:none;align-items:center;gap:2px;margin-right:4px}
.helm-console .hc-wings.show{display:inline-flex}
.helm-console .hc-btn{pointer-events:auto;background:rgba(16,34,50,.9);color:#dcebf5;border:1px solid rgba(160,200,230,.3);border-radius:4px;padding:3px 7px;font:inherit;font-size:10.5px;font-weight:700;line-height:1.2;cursor:pointer;touch-action:manipulation;white-space:nowrap}
.helm-console .hc-btn:hover{background:rgba(36,78,108,.92)}
.helm-console .hc-btn.active{background:rgba(63,167,224,.36);border-color:rgba(155,216,250,.75);color:#fff}
.helm-console .hc-btn.ap-on{background:rgba(28,120,76,.48);border-color:rgba(94,224,138,.78);color:#e9fff2}
.helm-console .hc-btn:disabled{opacity:.45;cursor:default}
.helm-console .hc-btn-mini{padding:2px 5px;font-size:10px}
.helm-console.helm-night .hc-btn{background:rgba(42,12,12,.92);color:#ffaa8e;border-color:rgba(205,76,58,.42)}
.helm-console.helm-night .hc-btn:hover{background:rgba(68,18,16,.95)}
.helm-console.helm-night .hc-btn.active{background:rgba(190,56,38,.42);border-color:rgba(255,130,96,.78);color:#ffd8c8}
.helm-console.helm-night .hc-btn.ap-on{background:rgba(180,82,22,.46);border-color:rgba(255,179,92,.8);color:#ffe4be}
.helm-console .hc-sec-title{font-size:9.5px;font-weight:700;letter-spacing:.08em;color:#8fb0c6;text-transform:uppercase;text-align:center}
.helm-console.helm-night .hc-sec-title{color:#be604e}
.helm-console .hc-deck{display:grid;grid-template-columns:126px minmax(240px,1fr) 172px;gap:9px;align-items:stretch}
.helm-console .hc-center{display:flex;flex-direction:column;justify-content:space-between;gap:6px;min-width:0}
.helm-console .hc-gyro-wrap{width:100%;border:1px solid rgba(140,196,232,.22);border-radius:6px;overflow:hidden;background:rgba(11,24,38,.9)}
.helm-console.helm-night .hc-gyro-wrap{border-color:rgba(205,76,58,.34);background:rgba(26,8,10,.95)}
.helm-console .hc-gyro-canvas{display:block;width:100%;height:60px}
.helm-console .hc-tele{display:flex;flex-direction:column;gap:4px;padding:5px 6px;border-radius:6px;background:rgba(11,24,38,.78);border:1px solid rgba(140,196,232,.2)}
.helm-console.helm-night .hc-tele{background:rgba(26,8,10,.86);border-color:rgba(205,76,58,.32)}
.helm-console .hc-tele-body{display:flex;gap:6px;align-items:stretch;flex:1;min-height:92px}
.helm-console .hc-tele-track{position:relative;width:24px;border-radius:4px;background:rgba(255,255,255,.09);cursor:pointer;touch-action:none;flex-shrink:0}
.helm-console .hc-tele-zero{position:absolute;top:50%;left:0;right:0;height:1px;background:rgba(255,255,255,.35)}
.helm-console .hc-tele-fill{position:absolute;left:2px;right:2px;border-radius:2px;background:#3fa7e0}
.helm-console .hc-tele-cmd{position:absolute;left:-3px;right:-3px;height:4px;border-radius:2px;background:#ffd257}
.helm-console .hc-tele-ladder{display:flex;flex-direction:column;justify-content:space-between;gap:2px;flex:1;min-width:0}
.helm-console .hc-detent{padding:2px 4px;font-size:9.5px;text-align:center;width:100%}
.helm-console .hc-detent-ast{opacity:.9}
.helm-console .hc-tele-foot{text-align:center;line-height:1.15}
.helm-console .hc-tele-order{font-size:10.5px;font-weight:700}
.helm-console .hc-tele-rpm{font-size:9.5px;color:#8fb0c6}
.helm-console.helm-night .hc-tele-rpm{color:#be604e}
.helm-console .hc-ap{display:flex;flex-direction:column;gap:4px;padding:5px 7px;border-radius:6px;background:rgba(11,24,38,.78);border:1px solid rgba(140,196,232,.2)}
.helm-console.helm-night .hc-ap{background:rgba(26,8,10,.86);border-color:rgba(205,76,58,.32)}
.helm-console .hc-ap-row{display:flex;align-items:center;justify-content:space-between;gap:4px;flex-wrap:wrap}
.helm-console .hc-ap-grp{display:flex;align-items:center;gap:3px}
.helm-console .hc-ap-target{font-size:12px;font-weight:700;min-width:44px;text-align:center}
.helm-console .hc-ap-status{font-size:9.5px;font-weight:700;letter-spacing:.05em;color:#8fb0c6;text-align:right}
.helm-console.helm-night .hc-ap-status{color:#be604e}
.helm-console .hc-thr{display:flex;align-items:center;gap:5px;padding:4px 7px;border-radius:6px;background:rgba(11,24,38,.78);border:1px solid rgba(140,196,232,.2);font-size:10px}
.helm-console .hc-route{display:none;align-items:center;justify-content:space-between;gap:6px;padding:4px 8px;border-radius:6px;background:rgba(28,14,34,.72);border:1px solid rgba(228,75,184,.42);font-size:10px;color:#ffd0f4}
.helm-console .hc-route.show{display:flex}
.helm-console.helm-night .hc-route{background:rgba(30,8,12,.9);border-color:rgba(220,92,72,.45);color:#ffb8a0}
.helm-console .hc-route-txt{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
.helm-console.helm-night .hc-thr{background:rgba(26,8,10,.86);border-color:rgba(205,76,58,.32)}
.helm-console .hc-thr-bar{position:relative;flex:1;height:14px;background:rgba(255,255,255,.1);border-radius:3px;cursor:pointer;touch-action:none;min-width:54px}
.helm-console .hc-thr-c{position:absolute;left:50%;top:0;bottom:0;width:1px;background:rgba(255,255,255,.35)}
.helm-console .hc-thr-fill{position:absolute;top:0;bottom:0;background:#3fa7e0;border-radius:2px}
.helm-console.helm-night .hc-thr-fill{background:#ff684a}
.helm-console .hc-thr-val{min-width:62px;text-align:right;font-size:9.5px;color:#b8d5e8}
.helm-console.helm-night .hc-thr-val{color:#e0866e}
.helm-console .hc-rai{display:flex;flex-direction:column;align-items:center;justify-content:space-between;gap:2px;padding:5px 4px;border-radius:6px;background:rgba(11,24,38,.78);border:1px solid rgba(140,196,232,.2)}
.helm-console.helm-night .hc-rai{background:rgba(26,8,10,.86);border-color:rgba(205,76,58,.32)}
.helm-console .hc-rai-canvas{display:block;cursor:ew-resize;touch-action:none}
.helm-console .hc-rai-foot{width:100%;display:flex;align-items:center;justify-content:space-between;gap:4px;padding:0 3px}
.helm-console .hc-rai-readout{display:flex;flex-direction:column;line-height:1.15}
.helm-console .hc-rai-val{font-size:10.5px;font-weight:700}
.helm-console .hc-rai-tag{font-size:9px;color:#8fb0c6}

@media (max-width:759px){
  .helm-console{left:max(8px,env(safe-area-inset-left));right:max(8px,env(safe-area-inset-right));bottom:max(8px,env(safe-area-inset-bottom));max-width:none;padding:6px 8px;gap:5px}
  .helm-console .hc-deck{grid-template-columns:1fr 1fr;gap:6px}
  .helm-console .hc-radar{grid-template-columns:1fr;gap:6px}
  .helm-console .hc-sounder{grid-template-columns:1fr;gap:6px}
  .helm-console .hc-vhf{grid-template-columns:1fr;gap:6px}
  .helm-console .hc-center{grid-column:1 / -1;order:-1}
  .helm-console .hc-tele-body{min-height:76px}
  .helm-console .hc-btn{padding:4px 7px;font-size:10.5px}
}
`;

function bindHoldBtn(btn: HTMLButtonElement, onPress: () => void, onRelease: () => void): void {
  const end = (e: PointerEvent) => {
    if (btn.hasPointerCapture(e.pointerId)) btn.releasePointerCapture(e.pointerId);
    btn.classList.remove('active');
    onRelease();
  };
  btn.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    e.stopPropagation();
    btn.setPointerCapture(e.pointerId);
    btn.classList.add('active');
    onPress();
  });
  btn.addEventListener('pointerup', end);
  btn.addEventListener('pointercancel', end);
  btn.addEventListener('lostpointercapture', () => {
    btn.classList.remove('active');
    onRelease();
  });
}

const DIM_CYCLE: readonly HelmDimMode[] = ['auto', 'day', 'night'];

export class HelmConsole {
  private readonly root: HTMLDivElement;
  private readonly helmTabBtn: HTMLButtonElement;
  private readonly radarTabBtn: HTMLButtonElement;
  private readonly sounderTabBtn: HTMLButtonElement;
  private readonly vhfTabBtn: HTMLButtonElement;
  private readonly chipEl: HTMLSpanElement;
  private readonly deckEl: HTMLDivElement;
  private readonly radarPaneEl: HTMLDivElement;
  private readonly radarPpi: RadarPpi;
  private readonly sounderPaneEl: HTMLDivElement;
  private readonly depthSounder: DepthSounder;
  private readonly vhfPaneEl: HTMLDivElement;
  private readonly vhfRadio: VhfRadio;
  private readonly wingsEl: HTMLDivElement;
  private readonly wingBtns = new Map<BridgeStation, HTMLButtonElement>();
  private readonly wiperBtn: HTMLButtonElement;
  private readonly stabBtn: HTMLButtonElement;
  private readonly dimBtn: HTMLButtonElement;
  private readonly telegraph: EngineTelegraph;
  private readonly gyroTape: GyroTape;
  private readonly rudderIndicator: RudderIndicator;
  private readonly apStbyBtn: HTMLButtonElement;
  private readonly apHdgBtn: HTMLButtonElement;
  private readonly apTrackBtn: HTMLButtonElement;
  private readonly apTargetEl: HTMLSpanElement;
  private readonly apStatusEl: HTMLSpanElement;
  private readonly routeBarEl: HTMLDivElement;
  private readonly routeBarTxtEl: HTMLSpanElement;
  private readonly thrWrap: HTMLDivElement;
  private readonly thrFill: HTMLDivElement;
  private readonly thrVal: HTMLSpanElement;

  private open = false;
  private activeTab: HelmTab = 'helm';
  private openedByAuto = false;
  private userOverride: 'open' | 'closed' | null = null;
  private dimMode: HelmDimMode = 'auto';
  private hasBowThruster = true;
  private lastChipText = '';
  private lastApTargetText = '';
  private lastApStatusText = '';
  private lastRouteBarText = '';
  private lastThrText = '';
  private lastNightClass = false;
  private lastChartVisible = true;
  private lastRadarTabTxt = 'RADAR';
  private lastSounderTabTxt = 'DEPTH';
  private lastVhfTabTxt = 'VHF';
  private lastWiperTxt = 'WPR';

  constructor(
    parent: HTMLElement,
    maxRudderRad: number,
    maxRpm: number,
    hasBowThruster: boolean,
    private readonly cb: HelmConsoleCallbacks,
  ) {
    if (!document.getElementById('helm-console-style')) {
      const style = document.createElement('style');
      style.id = 'helm-console-style';
      style.textContent = HELM_CSS;
      document.head.appendChild(style);
    }

    this.hasBowThruster = hasBowThruster;

    this.root = document.createElement('div');
    this.root.className = 'helm-console';
    this.root.addEventListener('pointerdown', (e) => e.stopPropagation());

    // Header
    const head = document.createElement('div');
    head.className = 'hc-head';

    const tabs = document.createElement('div');
    tabs.className = 'hc-tabs';
    this.helmTabBtn = document.createElement('button');
    this.helmTabBtn.type = 'button';
    this.helmTabBtn.className = 'hc-tab active';
    this.helmTabBtn.textContent = 'HELM';
    this.helmTabBtn.title = 'Bridge Helm controls (N)';
    this.helmTabBtn.addEventListener('click', () => {
      this.helmTabBtn.blur();
      this.openTab('helm');
    });
    this.radarTabBtn = document.createElement('button');
    this.radarTabBtn.type = 'button';
    this.radarTabBtn.className = 'hc-tab';
    this.radarTabBtn.textContent = 'RADAR';
    this.radarTabBtn.title = 'Marine Radar / ARPA PPI (Shift+N)';
    this.radarTabBtn.addEventListener('click', () => {
      this.radarTabBtn.blur();
      this.openTab('radar');
    });
    this.sounderTabBtn = document.createElement('button');
    this.sounderTabBtn.type = 'button';
    this.sounderTabBtn.className = 'hc-tab';
    this.sounderTabBtn.textContent = 'DEPTH';
    this.sounderTabBtn.title = 'Depth-Sounder Echogram & Shoal Alarm (Y)';
    this.sounderTabBtn.addEventListener('click', () => {
      this.sounderTabBtn.blur();
      this.openTab('sounder');
    });
    this.vhfTabBtn = document.createElement('button');
    this.vhfTabBtn.type = 'button';
    this.vhfTabBtn.className = 'hc-tab';
    this.vhfTabBtn.textContent = 'VHF';
    this.vhfTabBtn.title = 'Marine VHF Radio & Security Calls (Shift+V)';
    this.vhfTabBtn.addEventListener('click', () => {
      this.vhfTabBtn.blur();
      this.openTab('vhf');
    });
    this.chipEl = document.createElement('span');
    this.chipEl.className = 'hc-chip';
    this.chipEl.textContent = '0.0 kn · UKC --';
    tabs.append(this.helmTabBtn, this.radarTabBtn, this.sounderTabBtn, this.vhfTabBtn, this.chipEl);

    const tools = document.createElement('div');
    tools.className = 'hc-tools';

    this.wingsEl = document.createElement('div');
    this.wingsEl.className = 'hc-wings';
    for (const [station, label, keyHint] of [
      ['port', 'PORT', '1'],
      ['center', 'CTR', '2'],
      ['stbd', 'STBD', '3'],
    ] as const) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'hc-btn hc-btn-mini';
      b.textContent = label;
      b.title = `Bridge wing: ${label} (${keyHint})`;
      b.addEventListener('click', () => {
        b.blur();
        this.cb.onBridgeStation(station);
      });
      this.wingsEl.appendChild(b);
      this.wingBtns.set(station, b);
    }
    const recenterBtn = document.createElement('button');
    recenterBtn.type = 'button';
    recenterBtn.className = 'hc-btn hc-btn-mini';
    recenterBtn.textContent = '⌖';
    recenterBtn.title = 'Recenter bridge look (double-click canvas)';
    recenterBtn.addEventListener('click', () => {
      recenterBtn.blur();
      this.cb.onBridgeRecenter();
    });
    this.wingsEl.appendChild(recenterBtn);

    this.wiperBtn = document.createElement('button');
    this.wiperBtn.type = 'button';
    this.wiperBtn.className = 'hc-btn hc-btn-mini';
    this.wiperBtn.textContent = 'WPR';
    this.wiperBtn.title = 'Cycle windshield wiper / spin screen (Off / Int / On)';
    this.wiperBtn.addEventListener('click', () => {
      this.wiperBtn.blur();
      this.cb.onCycleWiper?.();
    });
    this.stabBtn = document.createElement('button');
    this.stabBtn.type = 'button';
    this.stabBtn.className = 'hc-btn hc-btn-mini';
    this.stabBtn.textContent = 'STAB';
    this.stabBtn.title = 'Toggle bridge horizon pitch stabilization';
    this.stabBtn.addEventListener('click', () => {
      this.stabBtn.blur();
      this.cb.onToggleHorizonStab?.();
    });
    this.wingsEl.append(this.wiperBtn, this.stabBtn);

    this.dimBtn = document.createElement('button');
    this.dimBtn.type = 'button';
    this.dimBtn.className = 'hc-btn hc-btn-mini';
    this.dimBtn.textContent = 'DIM: AUTO';
    this.dimBtn.title = 'Cycle bridge night illumination (Auto / Day / Night)';
    this.dimBtn.addEventListener('click', () => {
      this.dimBtn.blur();
      const idx = DIM_CYCLE.indexOf(this.dimMode);
      this.dimMode = DIM_CYCLE[(idx + 1) % DIM_CYCLE.length]!;
      this.dimBtn.textContent = `DIM: ${this.dimMode.toUpperCase()}`;
    });

    const routeBtn = document.createElement('button');
    routeBtn.type = 'button';
    routeBtn.className = 'hc-btn hc-btn-mini';
    routeBtn.textContent = 'ROUTE';
    routeBtn.title = 'Open ECDIS-lite route planner on chart';
    routeBtn.addEventListener('click', () => {
      routeBtn.blur();
      this.cb.onOpenRoutePlanner();
    });

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'hc-btn hc-btn-mini';
    closeBtn.textContent = '▾';
    closeBtn.title = 'Collapse Bridge Helm Console (N)';
    closeBtn.addEventListener('click', () => {
      closeBtn.blur();
      this.setOpen(false, 'user');
    });

    tools.append(this.wingsEl, routeBtn, this.dimBtn, closeBtn);
    head.append(tabs, tools);

    // 3-column instrument deck
    const deck = document.createElement('div');
    deck.className = 'hc-deck';
    this.deckEl = deck;

    this.telegraph = new EngineTelegraph(maxRpm, (val) => this.cb.onThrottle(val));

    const center = document.createElement('div');
    center.className = 'hc-center';
    this.gyroTape = new GyroTape();

    // Autopilot strip
    const apBox = document.createElement('div');
    apBox.className = 'hc-ap';
    const apTop = document.createElement('div');
    apTop.className = 'hc-ap-row';

    const modeGrp = document.createElement('div');
    modeGrp.className = 'hc-ap-grp';
    this.apStbyBtn = document.createElement('button');
    this.apStbyBtn.type = 'button';
    this.apStbyBtn.className = 'hc-btn hc-btn-mini';
    this.apStbyBtn.textContent = 'STBY';
    this.apStbyBtn.title = 'Standby — manual helm (O)';
    this.apStbyBtn.addEventListener('click', () => {
      this.apStbyBtn.blur();
      this.cb.onApSetMode('stby');
    });

    this.apHdgBtn = document.createElement('button');
    this.apHdgBtn.type = 'button';
    this.apHdgBtn.className = 'hc-btn hc-btn-mini';
    this.apHdgBtn.textContent = 'HDG';
    this.apHdgBtn.title = 'Engage Heading-Hold Autopilot (O)';
    this.apHdgBtn.addEventListener('click', () => {
      this.apHdgBtn.blur();
      this.cb.onApSetMode('hdg');
    });

    this.apTrackBtn = document.createElement('button');
    this.apTrackBtn.type = 'button';
    this.apTrackBtn.className = 'hc-btn hc-btn-mini';
    this.apTrackBtn.textContent = 'TRK';
    this.apTrackBtn.title = 'Engage TRACK route-follow autopilot (Shift+O)';
    this.apTrackBtn.disabled = true;
    this.apTrackBtn.addEventListener('click', () => {
      this.apTrackBtn.blur();
      this.cb.onApSetMode('track');
    });
    modeGrp.append(this.apStbyBtn, this.apHdgBtn, this.apTrackBtn);

    const apLbl = document.createElement('span');
    apLbl.className = 'hc-ap-status';
    this.apStatusEl = apLbl;
    this.apStatusEl.textContent = 'STANDBY';
    apTop.append(modeGrp, this.apStatusEl);

    const apCtrl = document.createElement('div');
    apCtrl.className = 'hc-ap-row';
    const nudgeGrp = document.createElement('div');
    nudgeGrp.className = 'hc-ap-grp';

    const makeNudge = (txt: string, delta: number, title: string) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'hc-btn hc-btn-mini';
      b.textContent = txt;
      b.title = title;
      b.addEventListener('click', () => {
        b.blur();
        this.cb.onApNudge(delta);
      });
      return b;
    };

    this.apTargetEl = document.createElement('span');
    this.apTargetEl.className = 'hc-ap-target';
    this.apTargetEl.textContent = '000°';
    nudgeGrp.append(
      makeNudge('-10°', -10, 'Adjust AP heading -10° (Shift+,)'),
      makeNudge('-1°', -1, 'Adjust AP heading -1° (,)'),
      this.apTargetEl,
      makeNudge('+1°', 1, 'Adjust AP heading +1° (.)'),
      makeNudge('+10°', 10, 'Adjust AP heading +10° (Shift+.)'),
    );

    const syncBtn = document.createElement('button');
    syncBtn.type = 'button';
    syncBtn.className = 'hc-btn hc-btn-mini';
    syncBtn.textContent = 'SYNC';
    syncBtn.title = 'Match AP heading bug to current ship heading';
    syncBtn.addEventListener('click', () => {
      syncBtn.blur();
      this.cb.onApSync();
    });
    apCtrl.append(nudgeGrp, syncBtn);
    apBox.append(apTop, apCtrl);

    // Bow thruster strip
    this.thrWrap = document.createElement('div');
    this.thrWrap.className = 'hc-thr';
    this.thrWrap.style.display = this.hasBowThruster ? '' : 'none';
    const thrLbl = document.createElement('span');
    thrLbl.className = 'hc-sec-title';
    thrLbl.textContent = 'THR';

    const pBtn = document.createElement('button');
    pBtn.type = 'button';
    pBtn.className = 'hc-btn hc-btn-mini';
    pBtn.textContent = '◄';
    bindHoldBtn(
      pBtn,
      () => this.cb.onThruster(-1),
      () => this.cb.onThruster(null),
    );

    const tbar = document.createElement('div');
    tbar.className = 'hc-thr-bar';
    const tc = document.createElement('div');
    tc.className = 'hc-thr-c';
    this.thrFill = document.createElement('div');
    this.thrFill.className = 'hc-thr-fill';
    tbar.append(tc, this.thrFill);
    const applyThrAt = (rect: DOMRect, e: PointerEvent) => {
      const norm = (2 * (e.clientX - rect.left)) / Math.max(rect.width, 1) - 1;
      this.cb.onThruster(Math.max(-1, Math.min(1, norm)));
    };
    tbar.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      tbar.setPointerCapture(e.pointerId);
      applyThrAt(tbar.getBoundingClientRect(), e);
    });
    tbar.addEventListener('pointermove', (e) => {
      if (!tbar.hasPointerCapture(e.pointerId)) return;
      applyThrAt(tbar.getBoundingClientRect(), e);
    });
    const endThr = (e: PointerEvent) => {
      if (tbar.hasPointerCapture(e.pointerId)) tbar.releasePointerCapture(e.pointerId);
      this.cb.onThruster(null);
    };
    tbar.addEventListener('pointerup', endThr);
    tbar.addEventListener('pointercancel', endThr);

    const sBtn = document.createElement('button');
    sBtn.type = 'button';
    sBtn.className = 'hc-btn hc-btn-mini';
    sBtn.textContent = '►';
    bindHoldBtn(
      sBtn,
      () => this.cb.onThruster(1),
      () => this.cb.onThruster(null),
    );

    this.thrVal = document.createElement('span');
    this.thrVal.className = 'hc-thr-val';
    this.thrVal.textContent = 'OFF';
    this.thrWrap.append(thrLbl, pBtn, tbar, sBtn, this.thrVal);

    center.append(this.gyroTape.element, apBox, this.thrWrap);

    this.rudderIndicator = new RudderIndicator(maxRudderRad, (rad) => this.cb.onRudder(rad));

    deck.append(this.telegraph.element, center, this.rudderIndicator.element);

    this.routeBarEl = document.createElement('div');
    this.routeBarEl.className = 'hc-route';
    this.routeBarTxtEl = document.createElement('span');
    this.routeBarTxtEl.className = 'hc-route-txt';
    const routeEditBtn = document.createElement('button');
    routeEditBtn.type = 'button';
    routeEditBtn.className = 'hc-btn hc-btn-mini';
    routeEditBtn.textContent = 'ROUTE';
    routeEditBtn.title = 'Edit route on chart';
    routeEditBtn.addEventListener('click', () => {
      routeEditBtn.blur();
      this.cb.onOpenRoutePlanner();
    });
    this.routeBarEl.append(this.routeBarTxtEl, routeEditBtn);

    this.radarPaneEl = document.createElement('div');
    this.radarPaneEl.className = 'hc-radar-pane';
    this.radarPpi = new RadarPpi({
      onToggleAcquire: (id) => this.cb.onRadarToggleAcquire(id),
      onAckAlarm: () => this.cb.onRadarAckAlarm(),
      onAutoGuardChanged: (enabled) => this.cb.onRadarAutoGuardChanged?.(enabled),
    });
    this.radarPaneEl.appendChild(this.radarPpi.element);

    this.sounderPaneEl = document.createElement('div');
    this.sounderPaneEl.className = 'hc-sounder-pane';
    this.depthSounder = new DepthSounder({
      onCycleRange: () => this.cb.onSounderCycleRange(),
      onStepThreshold: (dir) => this.cb.onSounderStepThreshold(dir),
      onAckAlarm: () => this.cb.onSounderAck(),
      onClearTrace: () => this.cb.onSounderClear(),
    });
    this.sounderPaneEl.appendChild(this.depthSounder.element);

    this.vhfPaneEl = document.createElement('div');
    this.vhfPaneEl.className = 'hc-vhf-pane';
    this.vhfRadio = new VhfRadio({
      onSelectChannel: (ch) => this.cb.onVhfSelectChannel(ch),
      onToggleDualWatch: () => this.cb.onVhfToggleDualWatch(),
      onToggleSquelchMute: () => this.cb.onVhfToggleSquelchMute(),
      onTransmitSecurity: () => this.cb.onVhfTransmitSecurity(),
      onTransmitPassing: () => this.cb.onVhfTransmitPassing(),
      onTransmitLockHail: () => this.cb.onVhfTransmitLockHail(),
      onRequestWeather: () => this.cb.onVhfRequestWeather(),
      onClearLog: () => this.cb.onVhfClearLog(),
    });
    this.vhfPaneEl.appendChild(this.vhfRadio.element);

    this.root.append(head, this.routeBarEl, deck, this.radarPaneEl, this.sounderPaneEl, this.vhfPaneEl);
    parent.appendChild(this.root);
    this.syncTabDom();
    this.setChartVisible(true);
  }

  isOpen(): boolean {
    return this.open;
  }

  getActiveTab(): HelmTab {
    return this.activeTab;
  }

  private syncTabDom(): void {
    const isHelm = this.activeTab === 'helm';
    const isRadar = this.activeTab === 'radar';
    const isSounder = this.activeTab === 'sounder';
    const isVhf = this.activeTab === 'vhf';
    this.helmTabBtn.classList.toggle('active', isHelm);
    this.radarTabBtn.classList.toggle('active', isRadar);
    this.sounderTabBtn.classList.toggle('active', isSounder);
    this.vhfTabBtn.classList.toggle('active', isVhf);
    this.deckEl.style.display = isHelm ? '' : 'none';
    this.radarPaneEl.classList.toggle('show', isRadar);
    this.sounderPaneEl.classList.toggle('show', isSounder);
    this.vhfPaneEl.classList.toggle('show', isVhf);
    if (!isHelm) {
      this.routeBarEl.classList.remove('show');
    }
  }

  openTab(tab: HelmTab): void {
    const changed = this.activeTab !== tab;
    this.activeTab = tab;
    this.syncTabDom();
    if (!this.open) {
      this.setOpen(true, 'user');
    }
    if (changed) {
      this.cb.onTabChanged?.(tab);
    }
  }

  toggleTab(tab: HelmTab): void {
    if (this.open && this.activeTab === tab) {
      this.setOpen(false, 'user');
      return;
    }
    this.openTab(tab);
  }

  setShoreline(data: ShorelineData | null, geo: Geo): void {
    this.radarPpi.setShoreline(data, geo);
  }

  setBridges(lake: LakeId, geo: Geo): void {
    this.radarPpi.setBridges(lake, geo);
  }

  setDefaultRadarRange(lake: LakeId): void {
    this.radarPpi.setDefaultRange(lake);
  }

  resetRadarState(): void {
    this.radarPpi.resetState();
  }

  getInstrumentCanvases(): { radar: HTMLCanvasElement; sounder: HTMLCanvasElement } {
    return {
      radar: this.radarPpi.getCanvas(),
      sounder: this.depthSounder.getCanvas(),
    };
  }

  updateBridgeMfds(params: {
    world: WorldSnapshot;
    player: VesselSnapshot;
    arpaResult: ArpaEvaluationResult;
    unackedDanger: boolean;
    sounderSnap: SounderSnapshot;
    realDt: number;
  }): void {
    const nightBlend = resolveHelmNightBlend(this.dimMode, params.world.atmosphere?.nightFactor ?? 0);
    const pal = getHelmPalette(nightBlend);
    const skipRadar = this.open && this.activeTab === 'radar';
    const skipSounder = this.open && this.activeTab === 'sounder';
    if (!skipRadar) {
      this.radarPpi.update({
        world: params.world,
        player: params.player,
        arpa: params.arpaResult,
        unackedDanger: params.unackedDanger,
        palette: pal,
        realDt: params.realDt,
      });
    }
    if (!skipSounder) {
      this.depthSounder.update(params.sounderSnap, params.world.waterLevelM, pal);
    }
  }

  setOpen(open: boolean, source: 'user' | 'auto' = 'user'): void {
    if (source === 'user') {
      this.userOverride = open ? 'open' : 'closed';
      this.openedByAuto = false;
    } else {
      this.openedByAuto = open;
    }
    if (this.open === open) return;
    this.open = open;
    this.root.classList.toggle('open', open);
    this.cb.onOpenChanged(open);
  }

  toggle(): void {
    this.setOpen(!this.open, 'user');
  }

  onCameraModeChange(mode: CameraMode): void {
    if (mode === 'bridge') {
      if (this.userOverride !== 'closed' && !this.open) {
        this.setOpen(true, 'auto');
      }
    } else if (this.openedByAuto && this.open) {
      this.setOpen(false, 'auto');
    }
  }

  setVesselSpecs(maxRudderRad: number, maxRpm: number, hasBowThruster: boolean): void {
    this.hasBowThruster = hasBowThruster;
    this.thrWrap.style.display = hasBowThruster ? '' : 'none';
    this.telegraph.setMaxRpm(maxRpm);
    this.rudderIndicator.setMaxRudder(maxRudderRad);
  }

  setChartVisible(visible: boolean): void {
    this.lastChartVisible = visible;
    this.root.style.setProperty('--helm-right-pad', visible ? '212px' : '12px');
  }

  update(params: {
    world: WorldSnapshot | null;
    player: VesselSnapshot | undefined;
    apSnap: AutopilotSnapshot;
    routeSnap: RouteGuidanceSnapshot;
    arpaResult: ArpaEvaluationResult;
    unackedDanger: boolean;
    sounderSnap: SounderSnapshot;
    vhfSnap: VhfSnapshot;
    realDt: number;
    cameraMode: CameraMode;
    bridgeStation: BridgeStation;
    bridgeLookYawDeg: number;
    wiperMode?: WiperMode;
    horizonStabilized?: boolean;
  }): void {
    if (!this.open || !params.world || !params.player) return;
    const {
      world,
      player,
      apSnap,
      routeSnap,
      arpaResult,
      unackedDanger,
      sounderSnap,
      vhfSnap,
      realDt,
      cameraMode,
      bridgeStation,
    } = params;

    const rTabTxt = arpaResult.dangerCount > 0 ? 'RADAR ⚠' : 'RADAR';
    if (rTabTxt !== this.lastRadarTabTxt) {
      this.lastRadarTabTxt = rTabTxt;
      this.radarTabBtn.textContent = rTabTxt;
    }
    this.radarTabBtn.classList.toggle('danger', arpaResult.dangerCount > 0);

    const sIsAlert = sounderSnap.alarmState === 'alarm' || sounderSnap.alarmState === 'grounded';
    const sTabTxt = sIsAlert ? 'DEPTH ⚠' : 'DEPTH';
    if (sTabTxt !== this.lastSounderTabTxt) {
      this.lastSounderTabTxt = sTabTxt;
      this.sounderTabBtn.textContent = sTabTxt;
    }
    this.sounderTabBtn.classList.toggle('danger', sIsAlert);

    const vTabTxt = vhfSnap.hasUrgentUnread
      ? 'VHF ⚠'
      : vhfSnap.unreadCount > 0
        ? `VHF (${Math.min(9, vhfSnap.unreadCount)})`
        : 'VHF';
    if (vTabTxt !== this.lastVhfTabTxt) {
      this.lastVhfTabTxt = vTabTxt;
      this.vhfTabBtn.textContent = vTabTxt;
    }
    this.vhfTabBtn.classList.toggle('danger', vhfSnap.hasUrgentUnread);

    const nightBlend = resolveHelmNightBlend(this.dimMode, world.atmosphere?.nightFactor ?? 0);
    const pal = getHelmPalette(nightBlend);
    if (pal.isNight !== this.lastNightClass) {
      this.lastNightClass = pal.isNight;
      this.root.classList.toggle('helm-night', pal.isNight);
    }

    // Header chip
    const ukcTxt = player.damage.isGrounded
      ? 'AGROUND'
      : player.ukc === null
        ? '--'
        : `${mToFt(player.ukc).toFixed(1)}ft`;
    const chip = `${msToKn(player.sog).toFixed(1)} kn · UKC ${ukcTxt}`;
    if (chip !== this.lastChipText) {
      this.lastChipText = chip;
      this.chipEl.textContent = chip;
    }

    // Bridge-wing station controls
    this.wingsEl.classList.toggle('show', cameraMode === 'bridge');
    if (cameraMode === 'bridge') {
      for (const [st, btn] of this.wingBtns) {
        btn.classList.toggle('active', st === bridgeStation);
      }
      const wMode = params.wiperMode ?? 'off';
      const wTxt = wMode === 'off' ? 'WPR' : wMode === 'intermittent' ? 'WPR:INT' : 'WPR:ON';
      if (wTxt !== this.lastWiperTxt) {
        this.lastWiperTxt = wTxt;
        this.wiperBtn.textContent = wTxt;
      }
      this.wiperBtn.classList.toggle('active', wMode !== 'off');
      this.stabBtn.classList.toggle('active', Boolean(params.horizonStabilized));
    }

    // Keep chart padding valid if responsive resize hides chart externally
    this.root.style.setProperty('--helm-right-pad', this.lastChartVisible ? '212px' : '12px');

    if (this.activeTab === 'radar') {
      this.radarPpi.update({
        world,
        player,
        arpa: arpaResult,
        unackedDanger,
        palette: pal,
        realDt,
      });
      return;
    }
    if (this.activeTab === 'sounder') {
      this.depthSounder.update(sounderSnap, world.waterLevelM, pal);
      return;
    }
    if (this.activeTab === 'vhf') {
      this.vhfRadio.update(vhfSnap, pal);
      return;
    }

    // Instruments
    this.telegraph.update(player.input.throttle, player.rpm, pal);
    this.gyroTape.update({
      headingRad: player.heading,
      cogRad: player.cog,
      sogMs: player.sog,
      yawRateRadS: player.r,
      apSnap,
      palette: pal,
    });

    const rAct = player.rudder.reduce((a, b) => a + b, 0) / Math.max(player.rudder.length, 1);
    const apEngaged = apSnap.mode !== 'stby';
    this.rudderIndicator.update(rAct, player.input.rudder, apEngaged, pal);

    // Autopilot controls
    this.apStbyBtn.classList.toggle('active', !apEngaged);
    this.apHdgBtn.classList.toggle('ap-on', apSnap.mode === 'hdg');
    this.apTrackBtn.disabled = !routeSnap.active && apSnap.mode !== 'track';
    this.apTrackBtn.classList.toggle('ap-on', apSnap.mode === 'track');
    const tgtTxt = `${String(Math.round(apSnap.targetHeadingDeg) % 360).padStart(3, '0')}°`;
    if (tgtTxt !== this.lastApTargetText) {
      this.lastApTargetText = tgtTxt;
      this.apTargetEl.textContent = tgtTxt;
    }
    this.apTargetEl.style.color = apEngaged ? pal.stbd : pal.muted;

    let statusTxt: string;
    let statusColor = pal.muted;
    switch (apSnap.status) {
      case 'engaged': {
        if (apSnap.mode === 'track' && routeSnap.active) {
          const xte = `${Math.abs(routeSnap.xteM).toFixed(0)}m${routeSnap.xteM >= 0 ? 'R' : 'L'}`;
          statusTxt = `TRACK W${routeSnap.activeIndex + 1}/${routeSnap.waypointCount} · XTE ${xte}`;
        } else {
          const trimDeg = Math.abs(radToDeg(apSnap.trimRad));
          const trimTag = trimDeg >= 1 ? ` · TRIM ${apSnap.trimRad > 0 ? 'S' : 'P'}${trimDeg.toFixed(0)}°` : '';
          statusTxt = `HOLDING${trimTag}`;
        }
        statusColor = pal.stbd;
        break;
      }
      case 'low_speed':
        statusTxt = 'LOW SPD';
        statusColor = pal.warn;
        break;
      case 'astern':
        statusTxt = 'ASTERN';
        statusColor = pal.warn;
        break;
      case 'unavailable':
        statusTxt = 'UNAVAIL';
        statusColor = pal.danger;
        break;
      default:
        statusTxt = 'STANDBY';
        statusColor = pal.muted;
        break;
    }
    if (statusTxt !== this.lastApStatusText) {
      this.lastApStatusText = statusTxt;
      this.apStatusEl.textContent = statusTxt;
    }
    this.apStatusEl.style.color = statusColor;

    // ECDIS route summary strip
    const showRoute = routeSnap.active || routeSnap.completed;
    this.routeBarEl.classList.toggle('show', showRoute);
    if (showRoute) {
      const rTxt = routeSnap.active
        ? `W${routeSnap.activeIndex + 1}/${routeSnap.waypointCount} ${routeSnap.activeWaypointName} · BRG ${String(Math.round(routeSnap.bearingToWptDeg) % 360).padStart(3, '0')}° · ${routeSnap.distToWptNm.toFixed(2)} nm · XTE ${Math.abs(routeSnap.xteM).toFixed(0)}m${routeSnap.xteM >= 0 ? 'R' : 'L'} · ETA ${formatEtaShort(routeSnap.eteTotalS)}`
        : `ROUTE COMPLETE · ${routeSnap.waypointCount} WPT`;
      if (rTxt !== this.lastRouteBarText) {
        this.lastRouteBarText = rTxt;
        this.routeBarTxtEl.textContent = rTxt;
      }
    }

    // Bow thruster bar
    if (this.hasBowThruster) {
      const coupling = world.couplings?.find((c) => c.tugId === player.id);
      const linked =
        !coupling ||
        ((coupling.type === 'itb' || coupling.type === 'atb') &&
          (coupling.status === 'coupled' || coupling.status === 'warning'));
      const th = linked ? player.thruster * 50 : 0;
      this.thrFill.style.left = `${50 + Math.min(0, th)}%`;
      this.thrFill.style.width = `${Math.abs(th)}%`;
      const thrTxt = !linked
        ? 'NO LINK'
        : Math.abs(player.thruster) < 0.02
          ? 'OFF'
          : `${Math.round(Math.abs(player.thruster) * 100)}% ${player.thruster > 0 ? 'STBD' : 'PORT'}`;
      if (thrTxt !== this.lastThrText) {
        this.lastThrText = thrTxt;
        this.thrVal.textContent = thrTxt;
      }
    }
  }
}
