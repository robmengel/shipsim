// Pre-voyage landing screen for choosing Single-Player vs. Live Multiplayer,
// probing self-hosted Quick Tunnel /health status, and selecting vessel/harbor/load.

import {
  countGoldMedals,
  decodeChallengeShareToken,
  getTotalNm,
  type ChallengeSpec,
  type ChallengesFile,
  type ShareTargetRecord,
} from '@shipsim/sim-core';
import { LOAD_IDS, LOAD_PRESETS, type LoadConditionId } from '@shipsim/sim-core/sim/vessel/Loading';
import type { LakeId } from '@shipsim/sim-core/sim/world/Geo';
import type { PortsFile, PortSpawn } from '@shipsim/sim-core/sim/world/Ports';
import { assetUrl, CONFIG, LAKE_LABELS, type VesselChoice } from '../app/config';
import { LogbookStore } from '../app/LogbookStore';
import { loadPersistedSession, type PersistedSession } from '../app/SessionStore';
import { LogbookModal } from './LogbookModal';

const LAST_MP_SERVER_KEY = 'shipsim:lastMpServer:v1';
const MP_USERNAME_KEY = 'shipsim:mp-username';
const MAILING_LIST_KEY = 'shipsim:mailing-list-subscribed';

export function getSavedUsername(): string {
  try {
    return (localStorage.getItem(MP_USERNAME_KEY) ?? '').trim().slice(0, 16);
  } catch {
    return '';
  }
}

export interface GameLaunchOptions {
  mode: 'solo' | 'online' | 'challenge';
  serverUrl?: string;
  useAutoServer?: boolean;
  username?: string;
  vesselChoiceId?: string;
  spawnId?: string;
  loadId?: LoadConditionId;
  resumeSaved?: boolean;
  preloadedPorts?: PortsFile;
  challengeSpec?: ChallengeSpec;
  challengeTarget?: ShareTargetRecord | null;
  preloadedChallenges?: ChallengeSpec[];
}

const LANDING_CSS = `
.lp,.lp *,.lp *::before,.lp *::after{box-sizing:border-box}
.lp{position:fixed;inset:0;z-index:100;display:flex;align-items:center;justify-content:center;padding:max(16px,env(safe-area-inset-top)) max(16px,env(safe-area-inset-right)) max(16px,env(safe-area-inset-bottom)) max(16px,env(safe-area-inset-left));overflow-y:auto;font:13px/1.45 ui-monospace,SFMono-Regular,Menlo,monospace;color:#e8f1f7;background:radial-gradient(1200px 680px at 50% 18%,rgba(34,88,128,.34),rgba(7,16,25,.96) 70%),linear-gradient(180deg,#0d2030 0%,#08131d 100%)}
.lp-shell{width:100%;max-width:820px;margin:auto;background:rgba(8,18,28,.84);border:1px solid rgba(160,200,230,.24);border-radius:12px;padding:22px 24px;box-shadow:0 24px 64px rgba(0,0,0,.55);backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px)}
.lp-head{display:flex;justify-content:space-between;align-items:flex-start;gap:12px;padding-bottom:16px;border-bottom:1px solid rgba(160,200,230,.16);margin-bottom:18px}
.lp-kicker{font-size:11px;letter-spacing:.14em;color:#6fbbe8;text-transform:uppercase;font-weight:600}
.lp-title{font-size:22px;font-weight:700;letter-spacing:.03em;margin:3px 0 4px;color:#f2f8fc}
.lp-sub{font-size:12px;color:#8fb0c6;margin:0}
.lp-cards{display:grid;grid-template-columns:1fr 1fr;gap:14px;margin-bottom:16px}
.lp-card{display:flex;flex-direction:column;justify-content:space-between;background:rgba(12,26,40,.72);border:1px solid rgba(160,200,230,.2);border-radius:9px;padding:16px;transition:border-color .18s ease}
.lp-card:hover{border-color:rgba(120,195,240,.42)}
.lp-card-top{display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px}
.lp-card-title{font-size:14px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:#dcebf5;margin:0}
.lp-badge{font-size:10.5px;font-weight:600;letter-spacing:.05em;padding:3px 8px;border-radius:999px;white-space:nowrap;border:1px solid rgba(160,200,230,.24);color:#9fc3dc;background:rgba(16,34,50,.7)}
.lp-badge.online{color:#66efb0;border-color:rgba(82,227,154,.45);background:rgba(16,64,44,.45)}
.lp-badge.warn{color:#ffd257;border-color:rgba(255,210,87,.42);background:rgba(68,52,14,.4)}
.lp-badge.offline{color:#9ab0c0;border-color:rgba(160,200,230,.18)}
.lp-desc{font-size:12px;color:#9ab6c9;margin:0 0 10px}
.lp-list{margin:0 0 14px;padding-left:16px;font-size:11.5px;color:#c7dce9}
.lp-list li{margin-bottom:4px}
.lp-mp-box{margin-bottom:12px;display:flex;flex-direction:column;gap:6px}
.lp-input-row{display:flex;gap:6px}
.lp-input{flex:1;min-width:0;background:rgba(7,16,25,.9);color:#e8f1f7;border:1px solid rgba(160,200,230,.28);border-radius:5px;padding:7px 9px;font:inherit;font-size:11.5px;outline:none;-webkit-user-select:text;user-select:text}
.lp-input:focus{border-color:#3fa7e0}
.lp-input.invalid{border-color:rgba(255,210,87,.65)}
.lp-field-lbl{font-size:10.5px;font-weight:600;letter-spacing:.07em;text-transform:uppercase;color:#9fc3dc;margin-top:2px}
.lp-hint{font-size:11px;color:#86a6bc;min-height:15px}
.lp-hint.warn{color:#ffd257}
.lp-hint.ok{color:#66efb0}
.lp-mp-status-row{display:flex;justify-content:space-between;align-items:baseline;gap:8px;flex-wrap:wrap}
.lp-link-btn{background:none;border:none;padding:0;font:inherit;font-size:11px;color:#7ec4ee;cursor:pointer;text-decoration:underline;text-underline-offset:2px}
.lp-link-btn:hover{color:#b6e2ff}
.lp-btns{display:flex;flex-direction:column;gap:7px;margin-top:auto}
.lp-btn{width:100%;border-radius:6px;padding:9px 12px;font:inherit;font-size:12.5px;font-weight:600;letter-spacing:.03em;cursor:pointer;border:1px solid rgba(160,200,230,.32);background:rgba(18,38,56,.9);color:#e6f2fa;transition:background .15s ease,border-color .15s ease}
.lp-btn:hover:not(:disabled){background:rgba(32,64,92,.95);border-color:rgba(150,210,245,.6)}
.lp-btn.primary{background:linear-gradient(180deg,rgba(45,138,196,.92),rgba(26,98,148,.92));border-color:rgba(130,210,255,.65);color:#fff}
.lp-btn.primary:hover:not(:disabled){background:linear-gradient(180deg,rgba(58,154,214,.98),rgba(34,114,168,.98))}
.lp-btn.amber{background:rgba(68,52,16,.72);border-color:rgba(255,210,87,.55);color:#ffe28a}
.lp-btn.amber:hover:not(:disabled){background:rgba(92,70,20,.88)}
.lp-btn.mini{width:auto;padding:7px 10px;font-size:11px}
.lp-btn:disabled{opacity:.45;cursor:not-allowed}
.lp-dispatch{background:rgba(11,23,35,.78);border:1px solid rgba(160,200,230,.18);border-radius:9px;padding:13px 15px}
.lp-dispatch-lbl{font-size:11px;font-weight:600;letter-spacing:.09em;text-transform:uppercase;color:#8fb0c6;margin:0 0 9px}
.lp-grid{display:grid;grid-template-columns:1.3fr .7fr;gap:8px;margin-bottom:8px}
.lp-select{width:100%;background:rgba(14,28,42,.95);color:#e8f1f7;border:1px solid rgba(160,200,230,.28);border-radius:5px;padding:7px 8px;font:inherit;font-size:12px;cursor:pointer}
.lp-mail{margin-top:12px;background:rgba(11,23,35,.68);border:1px solid rgba(160,200,230,.16);border-radius:9px;padding:11px 15px;display:flex;flex-direction:column;gap:7px}
.lp-mail-head{display:flex;justify-content:space-between;align-items:baseline;gap:10px;flex-wrap:wrap}
.lp-mail-lbl{font-size:11px;font-weight:600;letter-spacing:.09em;text-transform:uppercase;color:#8fb0c6}
.lp-mail-sub{font-size:11px;color:#7f9fb5}
.lp-mail-form{display:flex;gap:6px;align-items:center}
.lp-hp{position:absolute;left:-9999px;width:1px;height:1px;opacity:0;pointer-events:none}
.lp-logbook-pill{border-radius:999px;padding:6px 12px;font:inherit;font-size:11.5px;font-weight:700;cursor:pointer;border:1px solid rgba(160,205,235,.34);background:rgba(16,36,54,.88);color:#d8eefc;white-space:nowrap}
.lp-logbook-pill:hover{border-color:rgba(130,210,255,.7);color:#fff}
.lp-ch-brief{display:none;flex-direction:column;gap:8px;margin-bottom:16px;padding:14px 16px;border-radius:9px;background:rgba(28,38,24,.78);border:1px solid rgba(255,210,87,.58)}
.lp-ch-brief.show{display:flex}
.lp-ch-target{padding:7px 10px;border-radius:6px;background:rgba(72,54,14,.55);border:1px solid rgba(255,210,87,.45);color:#ffe28a;font-size:11.5px}
.lp-ch-actions{display:flex;gap:8px;flex-wrap:wrap}
@media (max-width:680px){
  .lp-shell{padding:16px}
  .lp-title{font-size:18px}
  .lp-cards,.lp-grid{grid-template-columns:1fr}
  .lp-mail-form{flex-direction:column;align-items:stretch}
}
`;

export function hasDirectLaunchParams(): boolean {
  const params = new URLSearchParams(window.location.search);
  return params.has('server') || params.has('mp') || params.has('multiplayer') || params.has('solo');
}

interface NormalizedEndpoint {
  wsUrl: string;
  healthUrl: string;
}

function normalizeServerInput(raw: string): NormalizedEndpoint | null {
  let trimmed = raw.trim();
  if (!trimmed) return null;

  // Accept full invite URLs such as https://shipsim.pages.dev/?server=wss%3A%2F%2F...
  if (trimmed.includes('?')) {
    try {
      const asUrl = new URL(trimmed);
      const embedded = asUrl.searchParams.get('server') ?? asUrl.searchParams.get('mp');
      if (embedded && embedded !== '1') {
        trimmed = embedded.trim();
      }
    } catch {
      // Fall through to raw URL/slug handling.
    }
  }

  // Bare Cloudflare Quick Tunnel slug (e.g. "subscriptions-dog-tonight-computation")
  if (/^[a-z0-9]+(?:-[a-z0-9]+){2,}$/i.test(trimmed) && !trimmed.includes('.') && !trimmed.includes(':')) {
    trimmed = `wss://${trimmed}.trycloudflare.com`;
  } else if (!/^[a-z]+:\/\//i.test(trimmed)) {
    const isLocal =
      trimmed.startsWith('localhost') ||
      trimmed.startsWith('127.') ||
      trimmed.startsWith('192.168.') ||
      trimmed.startsWith('10.');
    trimmed = `${isLocal ? 'ws' : 'wss'}://${trimmed}`;
  }

  try {
    const parsed = new URL(trimmed);
    let wsProto: 'ws:' | 'wss:';
    let httpProto: 'http:' | 'https:';
    if (parsed.protocol === 'wss:' || parsed.protocol === 'https:') {
      wsProto = 'wss:';
      httpProto = 'https:';
    } else if (parsed.protocol === 'ws:' || parsed.protocol === 'http:') {
      wsProto = 'ws:';
      httpProto = 'http:';
    } else {
      return null;
    }

    if (window.location.protocol === 'https:' && wsProto === 'ws:') {
      return null;
    }

    const wsUrl = `${wsProto}//${parsed.host}${parsed.pathname === '/' ? '' : parsed.pathname}`;
    const healthUrl = `${httpProto}//${parsed.host}/health`;
    return { wsUrl, healthUrl };
  } catch {
    return null;
  }
}

interface HealthProbeResult {
  ok: boolean;
  players: number;
  playersByLake?: Partial<Record<LakeId, number>>;
}

async function probeHealth(healthUrl: string, timeoutMs = 3_500): Promise<HealthProbeResult> {
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(healthUrl, { cache: 'no-store', signal: ctrl.signal });
    if (!res.ok) return { ok: false, players: 0 };
    const body = (await res.json()) as {
      ok?: unknown;
      players?: unknown;
      playersByLake?: unknown;
    };
    if (body && body.ok === true) {
      let playersByLake: Partial<Record<LakeId, number>> | undefined;
      if (body.playersByLake && typeof body.playersByLake === 'object' && !Array.isArray(body.playersByLake)) {
        const parsed: Partial<Record<LakeId, number>> = {};
        for (const [k, v] of Object.entries(body.playersByLake as Record<string, unknown>)) {
          if (typeof v === 'number' && Number.isFinite(v) && v >= 0) {
            parsed[k as LakeId] = v;
          }
        }
        playersByLake = parsed;
      }
      return {
        ok: true,
        players: typeof body.players === 'number' ? body.players : 0,
        ...(playersByLake ? { playersByLake } : {}),
      };
    }
    return { ok: false, players: 0 };
  } catch {
    return { ok: false, players: 0 };
  } finally {
    window.clearTimeout(timer);
  }
}

async function detectInitialCandidateUrl(): Promise<string> {
  const host = window.location.hostname || 'localhost';
  const isLocal =
    window.location.protocol === 'http:' &&
    (host === 'localhost' || host === '127.0.0.1' || host.endsWith('.local') || /^(10\.|192\.168\.)/.test(host));
  if (isLocal) {
    return `ws://${host}:8080`;
  }

  try {
    const ctrl = new AbortController();
    const timer = window.setTimeout(() => ctrl.abort(), 2_500);
    const res = await fetch('/api/mp-server', { cache: 'no-store', signal: ctrl.signal });
    window.clearTimeout(timer);
    if (res.ok) {
      const data = (await res.json()) as { wsUrl?: unknown };
      if (typeof data.wsUrl === 'string' && data.wsUrl.startsWith('wss://')) {
        return data.wsUrl;
      }
    }
  } catch {
    // Ignore discovery failure and check cached server URL.
  }

  try {
    const saved = localStorage.getItem(LAST_MP_SERVER_KEY);
    if (saved) return saved;
  } catch {
    // Ignore storage read errors.
  }

  return 'wss://shipsim-mp.tail93925b.ts.net';
}

function buildSelect<T extends { id: string }>(
  ariaLabel: string,
  items: readonly T[],
  labelOf: (item: T) => string,
  initialId: string,
  groupOf?: (item: T) => string,
): HTMLSelectElement {
  const select = document.createElement('select');
  select.className = 'lp-select';
  select.setAttribute('aria-label', ariaLabel);

  const groups = new Map<string, HTMLOptGroupElement>();
  for (const item of items) {
    let target: HTMLElement = select;
    if (groupOf) {
      const gName = groupOf(item);
      let grp = groups.get(gName);
      if (!grp) {
        grp = document.createElement('optgroup');
        grp.label = gName;
        groups.set(gName, grp);
        select.appendChild(grp);
      }
      target = grp;
    }
    const opt = document.createElement('option');
    opt.value = item.id;
    opt.textContent = labelOf(item);
    if (item.id === initialId) opt.selected = true;
    target.appendChild(opt);
  }
  return select;
}

export function showLandingPage(
  container: HTMLElement,
  initialServerUrl?: string,
  challengeRequest?: { challengeId: string; rawTarget?: string | null },
): Promise<GameLaunchOptions> {
  return new Promise((resolve) => {
    const styleEl = document.createElement('style');
    styleEl.textContent = LANDING_CSS;
    document.head.appendChild(styleEl);

    const logbookStore = new LogbookStore(
      typeof localStorage !== 'undefined' ? localStorage : null,
      getSavedUsername(),
    );
    let loadedChallenges: ChallengeSpec[] = [];

    const root = document.createElement('div');
    root.className = 'lp';
    root.innerHTML = `
      <div class="lp-shell">
        <div class="lp-head">
          <div>
            <div class="lp-kicker">Great Lakes Maritime Simulator</div>
            <h1 class="lp-title">ShipSim Bridge Dispatch</h1>
            <p class="lp-sub">6-DOF MMG displacement &amp; planing hydrodynamics · NOAA ENC bathymetry, locks &amp; wakes</p>
          </div>
          <button type="button" class="lp-logbook-pill" data-slot="lp-logbook">LOGBOOK · 0.0 nm · 0★</button>
        </div>
        <div class="lp-ch-brief" data-slot="ch-brief"></div>
        <div class="lp-cards">
          <div class="lp-card" data-card="solo">
            <div>
              <div class="lp-card-top">
                <h2 class="lp-card-title">Single-Player</h2>
                <span class="lp-badge">OFFLINE SIM</span>
              </div>
              <p class="lp-desc">Local physics worker with full environmental &amp; time controls.</p>
              <ul class="lp-list">
                <li>AI Great Lakes freighter &amp; tug-barge traffic</li>
                <li>Custom sea states, wind &amp; IGLD water levels</li>
                <li>Time warp (1×–16×), pause &amp; auto-saved voyage</li>
              </ul>
            </div>
            <div class="lp-btns" data-slot="solo-btns"></div>
          </div>

          <div class="lp-card" data-card="mp">
            <div>
              <div class="lp-card-top">
                <h2 class="lp-card-title">Multiplayer</h2>
                <span class="lp-badge warn" data-slot="mp-badge">CHECKING...</span>
              </div>
              <p class="lp-desc">Shared authoritative Great Lakes shards at 20 Hz · 2× global time.</p>
              <ul class="lp-list">
                <li>Sail together through Soo &amp; Chicago locks</li>
                <li>Shared wakes, hull-to-hull collisions &amp; AIS radar</li>
                <li>Auto-reconnect across network / tunnel handoffs</li>
              </ul>
              <div class="lp-mp-box">
                <label class="lp-field-lbl" for="lp-mp-username">Username / Callsign (required)</label>
                <input id="lp-mp-username" class="lp-input" data-slot="mp-username" type="text" maxlength="16" spellcheck="false" autocomplete="nickname" placeholder="Captain callsign (max 16 chars)" aria-label="Captain callsign" required />
                <div class="lp-hint" data-slot="mp-user-hint"></div>
                <div class="lp-input-row" data-slot="mp-input-row" style="display:none">
                  <input class="lp-input" data-slot="mp-input" type="text" spellcheck="false" autocomplete="off" placeholder="Paste invite link or wss://shipsim-mp.tail93925b.ts.net" aria-label="Multiplayer server URL or invite link" />
                  <button class="lp-btn mini" data-slot="mp-check" type="button">Check</button>
                </div>
                <div class="lp-mp-status-row">
                  <div class="lp-hint" data-slot="mp-hint">Probing active server...</div>
                  <button class="lp-link-btn" data-slot="mp-custom-toggle" type="button">Custom server</button>
                </div>
              </div>
            </div>
            <div class="lp-btns">
              <button class="lp-btn primary" data-slot="mp-join" type="button" disabled>Join Multiplayer Shard</button>
            </div>
          </div>
        </div>

        <div class="lp-dispatch">
          <div class="lp-dispatch-lbl">Voyage Dispatch · Vessel, Cargo &amp; Starting Harbor</div>
          <div class="lp-grid" data-slot="top-selects"></div>
          <div data-slot="bottom-select"></div>
        </div>

        <div class="lp-mail">
          <div class="lp-mail-head">
            <span class="lp-mail-lbl">ShipSim Mailing List</span>
            <span class="lp-mail-sub">Occasional updates on new ships, lakes &amp; multiplayer events</span>
          </div>
          <form class="lp-mail-form" data-slot="mail-form" novalidate>
            <input class="lp-input" data-slot="mail-email" type="email" maxlength="254" autocomplete="email" placeholder="captain@example.com" aria-label="Email address for ShipSim mailing list" required />
            <input class="lp-hp" data-slot="mail-hp" type="text" name="website" tabindex="-1" autocomplete="off" aria-hidden="true" />
            <button class="lp-btn mini" data-slot="mail-btn" type="submit">Subscribe</button>
          </form>
          <div class="lp-hint" data-slot="mail-hint"></div>
        </div>
      </div>
    `;
    container.appendChild(root);

    const soloBtns = root.querySelector('[data-slot="solo-btns"]') as HTMLElement;
    const mpBadge = root.querySelector('[data-slot="mp-badge"]') as HTMLElement;
    const mpUserInput = root.querySelector('[data-slot="mp-username"]') as HTMLInputElement;
    const mpUserHint = root.querySelector('[data-slot="mp-user-hint"]') as HTMLElement;
    const mpInputRow = root.querySelector('[data-slot="mp-input-row"]') as HTMLElement;
    const mpInput = root.querySelector('[data-slot="mp-input"]') as HTMLInputElement;
    const mpCheckBtn = root.querySelector('[data-slot="mp-check"]') as HTMLButtonElement;
    const mpHint = root.querySelector('[data-slot="mp-hint"]') as HTMLElement;
    const mpCustomToggle = root.querySelector('[data-slot="mp-custom-toggle"]') as HTMLButtonElement;
    const mpJoinBtn = root.querySelector('[data-slot="mp-join"]') as HTMLButtonElement;
    const logbookBtn = root.querySelector('[data-slot="lp-logbook"]') as HTMLButtonElement;
    const chBriefEl = root.querySelector('[data-slot="ch-brief"]') as HTMLDivElement;

    const refreshLogbookPill = () => {
      const curLog = logbookStore.getLog();
      logbookBtn.textContent = `LOGBOOK · ${getTotalNm(curLog).toFixed(1)} nm · ${countGoldMedals(curLog)}★`;
    };
    refreshLogbookPill();

    let modalNoticeTimer: number | null = null;
    const logbookModal = new LogbookModal(root, logbookStore, {
      challenges: loadedChallenges,
      onLaunchChallenge: (spec) => {
        finish({
          mode: 'challenge',
          challengeSpec: spec,
          preloadedChallenges: loadedChallenges,
        });
      },
      onNotice: (txt) => {
        mpHint.textContent = txt;
        if (modalNoticeTimer !== null) window.clearTimeout(modalNoticeTimer);
        modalNoticeTimer = window.setTimeout(() => {
          modalNoticeTimer = null;
        }, 4000);
      },
    });
    logbookBtn.addEventListener('click', () => {
      logbookModal.open('career');
    });

    let autoDiscoveredWsUrl: string | null = null;
    let customServerExpanded = false;
    const setCustomServerExpanded = (expanded: boolean) => {
      customServerExpanded = expanded;
      mpInputRow.style.display = expanded ? '' : 'none';
      mpCustomToggle.textContent = expanded ? 'Hide custom server' : 'Custom server';
    };
    mpCustomToggle.addEventListener('click', () => {
      setCustomServerExpanded(!customServerExpanded);
      if (customServerExpanded) mpInput.focus();
    });
    const topSelects = root.querySelector('[data-slot="top-selects"]') as HTMLElement;
    const bottomSelect = root.querySelector('[data-slot="bottom-select"]') as HTMLElement;
    const mailForm = root.querySelector('[data-slot="mail-form"]') as HTMLFormElement;
    const mailEmail = root.querySelector('[data-slot="mail-email"]') as HTMLInputElement;
    const mailHp = root.querySelector('[data-slot="mail-hp"]') as HTMLInputElement;
    const mailBtn = root.querySelector('[data-slot="mail-btn"]') as HTMLButtonElement;
    const mailHint = root.querySelector('[data-slot="mail-hint"]') as HTMLElement;

    const setMailStatus = (text: string, cls: '' | 'ok' | 'warn' = '') => {
      mailHint.textContent = text;
      mailHint.className = cls ? `lp-hint ${cls}` : 'lp-hint';
    };

    try {
      const prevSub = localStorage.getItem(MAILING_LIST_KEY);
      if (prevSub) {
        mailEmail.value = prevSub;
        setMailStatus(`Subscribed (${prevSub})`, 'ok');
      }
    } catch {
      // Ignore storage errors.
    }

    mailForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const email = mailEmail.value.trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
        mailEmail.classList.add('invalid');
        setMailStatus('Please enter a valid email address.', 'warn');
        mailEmail.focus();
        return;
      }
      mailEmail.classList.remove('invalid');
      mailBtn.disabled = true;
      mailBtn.textContent = 'Joining...';
      setMailStatus('Subscribing...');

      void fetch('/api/mailing-list', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email, website: mailHp.value, source: 'lobby' }),
      })
        .then(async (res) => {
          const data = (await res.json().catch(() => ({}))) as {
            ok?: boolean;
            alreadySubscribed?: boolean;
            error?: string;
          };
          if (res.ok && data.ok) {
            try {
              localStorage.setItem(MAILING_LIST_KEY, email);
            } catch {
              // Ignore storage errors.
            }
            setMailStatus(
              data.alreadySubscribed ? `Already subscribed (${email}).` : `Subscribed! Welcome aboard, ${email}.`,
              'ok',
            );
            return;
          }
          if (res.status === 404 && (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')) {
            setMailStatus('Local Vite dev server does not run Cloudflare Functions — test on shipsim.pages.dev.', 'warn');
            return;
          }
          setMailStatus(data.error ?? `Subscription failed (HTTP ${res.status}).`, 'warn');
        })
        .catch(() => {
          setMailStatus('Could not reach mailing list endpoint — try again shortly.', 'warn');
        })
        .finally(() => {
          mailBtn.disabled = false;
          mailBtn.textContent = 'Subscribe';
        });
    });

    mpUserInput.value = getSavedUsername();

    const loads = LOAD_IDS.map((id) => LOAD_PRESETS[id]);
    const vesselSelect = buildSelect<VesselChoice>(
      'Vessel',
      CONFIG.vessels,
      (v) => v.label,
      CONFIG.defaultVesselId,
    );
    const loadSelect = buildSelect(
      'Load condition',
      loads,
      (l) => `Load: ${l.label}`,
      CONFIG.defaultLoadId,
    );
    topSelects.append(vesselSelect, loadSelect);

    const isSelectedPlaning = () =>
      Boolean(CONFIG.vessels.find((v) => v.id === vesselSelect.value)?.planing);
    const syncLoadVisibility = () => {
      const planing = isSelectedPlaning();
      loadSelect.style.display = planing ? 'none' : '';
      topSelects.style.gridTemplateColumns = planing ? '1fr' : '';
    };
    syncLoadVisibility();
    vesselSelect.addEventListener('change', syncLoadVisibility);

    let spawnSelect: HTMLSelectElement | null = null;
    const spawnGroups = new Map<LakeId, HTMLOptGroupElement>();
    let latestPlayersByLake: Partial<Record<LakeId, number>> = {};
    let loadedPorts: PortsFile | undefined;
    let persisted: PersistedSession | null = null;
    let verifiedWsUrl: string | null = null;
    let probeSeq = 0;
    let debounceTimer: number | null = null;

    const getTrimmedUsername = () => mpUserInput.value.trim().slice(0, 16);

    const saveUsername = () => {
      const trimmed = getTrimmedUsername();
      try {
        if (trimmed) {
          localStorage.setItem(MP_USERNAME_KEY, trimmed);
        } else {
          localStorage.removeItem(MP_USERNAME_KEY);
        }
      } catch {
        // Ignore storage quota / privacy mode errors.
      }
    };

    const syncMpJoinState = () => {
      const username = getTrimmedUsername();
      const hasUsername = username.length >= 1 && username.length <= 16;
      mpJoinBtn.disabled = !verifiedWsUrl || !hasUsername;
      if (!hasUsername) {
        mpUserInput.classList.add('invalid');
        mpUserHint.className = 'lp-hint warn';
        mpUserHint.textContent = 'Enter a captain callsign (1–16 chars) to join multiplayer.';
      } else {
        mpUserInput.classList.remove('invalid');
        mpUserHint.className = 'lp-hint';
        mpUserHint.textContent = '';
      }
    };

    const applyLakePlayerCounts = () => {
      for (const [lake, grp] of spawnGroups) {
        const baseLabel = LAKE_LABELS[lake] ?? lake;
        const count = latestPlayersByLake[lake] ?? 0;
        grp.label = count > 0 ? `${baseLabel} · ● ${count} online` : baseLabel;
      }
    };

    syncMpJoinState();

    const finish = (opts: GameLaunchOptions) => {
      if (debounceTimer !== null) window.clearTimeout(debounceTimer);
      logbookModal.dispose();
      root.remove();
      styleEl.remove();
      resolve({
        ...opts,
        ...(loadedPorts ? { preloadedPorts: loadedPorts } : {}),
        ...(loadedChallenges.length > 0 ? { preloadedChallenges: loadedChallenges } : {}),
      });
    };

    const startNewSoloBtn = document.createElement('button');
    startNewSoloBtn.type = 'button';
    startNewSoloBtn.className = 'lp-btn primary';
    startNewSoloBtn.textContent = 'Start Solo Voyage';
    startNewSoloBtn.addEventListener('click', () => {
      finish({
        mode: 'solo',
        vesselChoiceId: vesselSelect.value,
        spawnId: spawnSelect?.value ?? CONFIG.spawnId,
        loadId: isSelectedPlaning() ? 'loaded' : (loadSelect.value as LoadConditionId),
        resumeSaved: false,
      });
    });
    soloBtns.appendChild(startNewSoloBtn);

    void fetch(assetUrl('data/challenges.json'))
      .then((r) => (r.ok ? (r.json() as Promise<ChallengesFile>) : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((cf) => {
        loadedChallenges = cf.challenges ?? [];
        logbookModal.setChallenges(loadedChallenges);
        if (!challengeRequest) return;
        const spec = loadedChallenges.find((c) => c.id === challengeRequest.challengeId);
        if (!spec) {
          chBriefEl.classList.add('show');
          chBriefEl.textContent = `Unknown challenge ID "${challengeRequest.challengeId}". Choose a challenge from Captain's Log or launch below.`;
          return;
        }
        const decodedTarget = challengeRequest.rawTarget
          ? decodeChallengeShareToken(challengeRequest.rawTarget, spec.id, spec.minPossibleTimeS)
          : null;
        chBriefEl.classList.add('show');
        chBriefEl.innerHTML = '';

        const kicker = document.createElement('div');
        kicker.className = 'lp-kicker';
        kicker.textContent = `Captain's Challenge · ${spec.subtitle}`;
        const title = document.createElement('div');
        title.className = 'lp-card-title';
        title.textContent = spec.title;
        const desc = document.createElement('div');
        desc.className = 'lp-desc';
        desc.textContent = spec.briefing;
        chBriefEl.append(kicker, title, desc);

        if (challengeRequest.rawTarget) {
          const tBox = document.createElement('div');
          tBox.className = 'lp-ch-target';
          if (decodedTarget) {
            const mm = String(Math.floor(decodedTarget.elapsedS / 60)).padStart(2, '0');
            const ss = (decodedTarget.elapsedS % 60).toFixed(1).padStart(4, '0');
            tBox.textContent = `Beat Capt. ${decodedTarget.callsign}: ${decodedTarget.totalScore} pts (Grade ${decodedTarget.grade}) · ${mm}:${ss}${
              decodedTarget.touchKn !== null ? ` · Touch ${decodedTarget.touchKn.toFixed(2)} kn` : ''
            }`;
          } else {
            tBox.textContent = 'Shared target link could not be verified — launching unlinked challenge.';
          }
          chBriefEl.appendChild(tBox);
        }

        const acts = document.createElement('div');
        acts.className = 'lp-ch-actions';
        const goBtn = document.createElement('button');
        goBtn.type = 'button';
        goBtn.className = 'lp-btn primary';
        goBtn.style.width = 'auto';
        goBtn.textContent = 'Launch Challenge';
        goBtn.addEventListener('click', () => {
          finish({
            mode: 'challenge',
            challengeSpec: spec,
            challengeTarget: decodedTarget,
            preloadedChallenges: loadedChallenges,
          });
        });
        const dismissBtn = document.createElement('button');
        dismissBtn.type = 'button';
        dismissBtn.className = 'lp-btn mini';
        dismissBtn.textContent = 'Dismiss';
        dismissBtn.addEventListener('click', () => {
          chBriefEl.classList.remove('show');
          window.history.replaceState(null, '', window.location.pathname);
        });
        acts.append(goBtn, dismissBtn);
        chBriefEl.appendChild(acts);
      })
      .catch(() => {
        // Non-fatal: challenges catalog optional on landing page if offline cache absent.
      });

    void fetch(CONFIG.portsFile)
      .then((r) => (r.ok ? (r.json() as Promise<PortsFile>) : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((ports) => {
        loadedPorts = ports;
        persisted = loadPersistedSession(CONFIG.vessels, ports.spawns);

        const initialSpawnId = persisted?.spawnId ?? CONFIG.spawnId;
        if (persisted) {
          vesselSelect.value = persisted.vesselChoiceId;
          loadSelect.value = persisted.loadId;
          syncLoadVisibility();
        }

        spawnSelect = buildSelect<PortSpawn>(
          'Starting harbor',
          ports.spawns,
          (s) => s.name,
          initialSpawnId,
          (s) => LAKE_LABELS[s.lake] ?? s.lake,
        );
        const labelToLake = new Map<string, LakeId>();
        for (const s of ports.spawns) {
          const baseLabel = LAKE_LABELS[s.lake] ?? s.lake;
          if (!labelToLake.has(baseLabel)) labelToLake.set(baseLabel, s.lake);
        }
        for (const grp of Array.from(spawnSelect.querySelectorAll('optgroup'))) {
          const lake = labelToLake.get(grp.label);
          if (lake) spawnGroups.set(lake, grp);
        }
        applyLakePlayerCounts();
        bottomSelect.appendChild(spawnSelect);

        if (persisted) {
          const savedVessel = CONFIG.vessels.find((v) => v.id === persisted!.vesselChoiceId);
          const savedSpawn = ports.spawns.find((s) => s.id === persisted!.spawnId);
          const shortShip = (savedVessel?.label ?? 'Saved Ship').split(' (')[0];
          const shortPort = (savedSpawn?.name ?? 'Saved Location').split(' (')[0];

          const resumeBtn = document.createElement('button');
          resumeBtn.type = 'button';
          resumeBtn.className = 'lp-btn amber';
          resumeBtn.textContent = `▶ Resume: ${shortShip} · ${shortPort}`;
          resumeBtn.addEventListener('click', () => {
            finish({ mode: 'solo', resumeSaved: true });
          });
          soloBtns.insertBefore(resumeBtn, startNewSoloBtn);
          startNewSoloBtn.textContent = 'Start New Solo Voyage';
        }
      })
      .catch(() => {
        bottomSelect.textContent = 'Default spawn: Lake St. Clair — Windmill Pt';
      });

    const runServerProbe = async (rawValue: string) => {
      const seq = ++probeSeq;
      verifiedWsUrl = null;
      latestPlayersByLake = {};
      applyLakePlayerCounts();
      syncMpJoinState();

      if (!rawValue.trim()) {
        setCustomServerExpanded(true);
        mpBadge.className = 'lp-badge warn';
        mpBadge.textContent = '○ SERVER OFFLINE';
        mpHint.textContent = 'Default host is offline — paste a custom wss:// link to join another server.';
        return;
      }

      const norm = normalizeServerInput(rawValue);
      if (!norm) {
        mpBadge.className = 'lp-badge offline';
        mpBadge.textContent = '○ INVALID URL';
        mpHint.textContent =
          window.location.protocol === 'https:'
            ? 'HTTPS pages require a wss:// tunnel or invite link.'
            : 'Enter a valid ws:// or wss:// server address.';
        return;
      }

      mpBadge.className = 'lp-badge warn';
      mpBadge.textContent = '● CHECKING...';
      mpHint.textContent = `Checking ${norm.wsUrl} ...`;

      const status = await probeHealth(norm.healthUrl);
      if (seq !== probeSeq) return;

      if (status.ok) {
        verifiedWsUrl = norm.wsUrl;
        mpInput.value = norm.wsUrl;
        latestPlayersByLake = status.playersByLake ?? {};
        applyLakePlayerCounts();
        syncMpJoinState();
        mpBadge.className = 'lp-badge online';
        mpBadge.textContent = `● ONLINE · ${status.players} ${status.players === 1 ? 'SHIP' : 'SHIPS'}`;
        if (autoDiscoveredWsUrl && norm.wsUrl === autoDiscoveredWsUrl) {
          mpHint.textContent = 'Default Great Lakes server ready.';
        } else {
          mpHint.textContent = `Connected to ${norm.wsUrl}`;
        }
        try {
          localStorage.setItem(LAST_MP_SERVER_KEY, norm.wsUrl);
        } catch {
          // Ignore storage quota / privacy mode errors.
        }
      } else {
        setCustomServerExpanded(true);
        // Still allow manual join attempt if a valid URL was entered (e.g. custom WS proxy without /health).
        verifiedWsUrl = norm.wsUrl;
        latestPlayersByLake = {};
        applyLakePlayerCounts();
        syncMpJoinState();
        mpBadge.className = 'lp-badge offline';
        mpBadge.textContent = '○ HOST OFFLINE';
        mpHint.textContent = `No /health response from ${norm.wsUrl} (host may be offline).`;
      }
    };

    mpUserInput.addEventListener('input', () => {
      saveUsername();
      syncMpJoinState();
    });

    mpUserInput.addEventListener('change', () => {
      saveUsername();
      syncMpJoinState();
    });

    mpUserInput.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') {
        e.preventDefault();
        if (!mpJoinBtn.disabled) {
          mpJoinBtn.click();
        }
      }
    });

    mpCheckBtn.addEventListener('click', () => {
      void runServerProbe(mpInput.value);
    });

    mpInput.addEventListener('input', () => {
      if (debounceTimer !== null) window.clearTimeout(debounceTimer);
      debounceTimer = window.setTimeout(() => {
        void runServerProbe(mpInput.value);
      }, 350);
    });

    mpInput.addEventListener('paste', () => {
      window.setTimeout(() => {
        void runServerProbe(mpInput.value);
      }, 20);
    });

    mpInput.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') {
        e.preventDefault();
        if (verifiedWsUrl && !mpJoinBtn.disabled) {
          mpJoinBtn.click();
        } else {
          void runServerProbe(mpInput.value);
        }
      }
    });

    mpJoinBtn.addEventListener('click', () => {
      const norm = normalizeServerInput(mpInput.value);
      const targetUrl = verifiedWsUrl ?? norm?.wsUrl;
      const username = getTrimmedUsername();
      if (!targetUrl || !username) {
        syncMpJoinState();
        if (!username) mpUserInput.focus();
        return;
      }
      saveUsername();
      try {
        localStorage.setItem(LAST_MP_SERVER_KEY, targetUrl);
      } catch {
        // Ignore storage errors.
      }
      finish({
        mode: 'online',
        serverUrl: targetUrl,
        useAutoServer: Boolean(autoDiscoveredWsUrl && targetUrl === autoDiscoveredWsUrl),
        username,
        vesselChoiceId: vesselSelect.value,
        spawnId: spawnSelect?.value ?? CONFIG.spawnId,
        loadId: isSelectedPlaning() ? 'loaded' : (loadSelect.value as LoadConditionId),
        resumeSaved: false,
      });
    });

    if (initialServerUrl && initialServerUrl.trim()) {
      setCustomServerExpanded(true);
      mpInput.value = initialServerUrl.trim();
      void runServerProbe(mpInput.value);
      if (!getTrimmedUsername()) {
        mpUserInput.focus();
      }
    } else {
      void detectInitialCandidateUrl().then((initialUrl) => {
        if (initialUrl) {
          autoDiscoveredWsUrl = initialUrl;
          mpInput.value = initialUrl;
        }
        return runServerProbe(initialUrl);
      });
    }
  });
}
