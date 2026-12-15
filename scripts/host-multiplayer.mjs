#!/usr/bin/env node
// Self-hosted Mac Mini multiplayer supervisor + Cloudflare Quick Tunnel watchdog.
// - Spawns @shipsim/server locally (or attaches if already listening on PORT)
// - Opens an outbound-only Cloudflare Quick Tunnel (no domain, no port forwarding)
// - Probes https://<tunnel>.trycloudflare.com/health every 60s to survive ISP dynamic IP rotation,
//   automatically restarting cloudflared and re-publishing the new wss:// URL to shipsim.pages.dev.

import { execFile, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const ROOT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function loadDotEnvLocal() {
  const envPath = resolve(ROOT_DIR, '.env.local');
  if (!existsSync(envPath)) return;
  const lines = readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!(key in process.env)) {
      process.env[key] = val;
    }
  }
}

loadDotEnvLocal();

const PORT = Number(process.env.PORT ?? 8080);
const PAGES_ORIGIN = (process.env.MP_PAGES_ORIGIN ?? 'https://shipsim.pages.dev').replace(/\/+$/, '');
const REGISTRY_URL = process.env.MP_REGISTRY_URL ?? `${PAGES_ORIGIN}/api/mp-server`;
const PUBLISH_SECRET = (process.env.MP_PUBLISH_SECRET ?? '').trim();
const TUNNEL_MODE = (process.env.MP_TUNNEL ?? 'tailscale').trim().toLowerCase();
const TAILSCALE_DIR = resolve(homedir(), '.tailscale');
const TAILSCALE_STATE = resolve(TAILSCALE_DIR, 'tailscaled.state');
const TAILSCALE_SOCK = resolve(TAILSCALE_DIR, 'tailscaled.sock');
const TAILSCALE_BIN = existsSync('/opt/homebrew/bin/tailscale') ? '/opt/homebrew/bin/tailscale' : 'tailscale';
const TAILSCALED_BIN = existsSync('/opt/homebrew/opt/tailscale/bin/tailscaled')
  ? '/opt/homebrew/opt/tailscale/bin/tailscaled'
  : 'tailscaled';
const WATCHDOG_INTERVAL_MS = 60_000;
const TUNNEL_URL_RE = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/i;
const TS_URL_RE = /https:\/\/[a-z0-9.-]+\.ts\.net/i;

let shuttingDown = false;
let serverProc = null;
let tunnelProc = null;
let currentHttpsTunnelUrl = null;
let currentWssTunnelUrl = null;
let consecutiveHealthFailures = 0;
let consecutiveTunnelExits = 0;

async function fetchWithTimeout(url, init = {}, timeoutMs = 8_000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function isLocalServerHealthy() {
  try {
    const res = await fetchWithTimeout(`http://127.0.0.1:${PORT}/health`, {}, 2_000);
    if (!res.ok) return false;
    const body = await res.json();
    return Boolean(body && body.ok === true);
  } catch {
    return false;
  }
}

async function ensureLocalServer() {
  if (await isLocalServerHealthy()) {
    console.log(`[mp-host] Attaching to existing @shipsim/server on http://127.0.0.1:${PORT}`);
    return;
  }

  console.log(`[mp-host] Starting @shipsim/server on port ${PORT}...`);
  serverProc = spawn('npm', ['--workspace=@shipsim/server', 'start'], {
    cwd: ROOT_DIR,
    env: { ...process.env, PORT: String(PORT) },
    stdio: 'inherit',
  });

  serverProc.on('exit', (code, sig) => {
    if (!shuttingDown) {
      console.error(`[mp-host] @shipsim/server exited unexpectedly (code=${code}, signal=${sig})`);
      void shutdown('server-exit', 1);
    }
  });

  const deadline = Date.now() + 25_000;
  while (Date.now() < deadline) {
    if (await isLocalServerHealthy()) return;
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`Timed out waiting for local @shipsim/server /health on port ${PORT}`);
}

async function publishTunnelState(payload) {
  if (!PUBLISH_SECRET) return false;
  try {
    const res = await fetchWithTimeout(
      REGISTRY_URL,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${PUBLISH_SECRET}`,
        },
        body: JSON.stringify(payload),
      },
      8_000,
    );
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      console.warn(`[mp-host] Registry publish returned HTTP ${res.status}: ${text}`);
      return false;
    }
    return true;
  } catch (err) {
    console.warn('[mp-host] Failed to publish tunnel URL to registry:', err instanceof Error ? err.message : err);
    return false;
  }
}

function startCloudflaredTunnel() {
  if (shuttingDown) return;
  currentHttpsTunnelUrl = null;
  currentWssTunnelUrl = null;
  consecutiveHealthFailures = 0;

  console.log(`[mp-host] Launching Cloudflare Quick Tunnel -> http://127.0.0.1:${PORT} ...`);
  const proc = spawn(
    'cloudflared',
    ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${PORT}`],
    { cwd: ROOT_DIR, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  tunnelProc = proc;

  const onChunk = (chunk) => {
    const text = chunk.toString();
    if (/429|rate limit/i.test(text)) {
      console.warn('[mp-host] cloudflared rate-limited (HTTP 429); backing off before retry.');
    }
    if (!currentHttpsTunnelUrl) {
      const match = TUNNEL_URL_RE.exec(text);
      if (match) {
        consecutiveTunnelExits = 0;
        currentHttpsTunnelUrl = match[0];
        currentWssTunnelUrl = currentHttpsTunnelUrl.replace(/^https:/i, 'wss:');
        onTunnelReady(currentHttpsTunnelUrl, currentWssTunnelUrl);
      }
    }
  };

  proc.stdout.on('data', onChunk);
  proc.stderr.on('data', onChunk);

  proc.on('error', (err) => {
    console.error('[mp-host] Failed to launch cloudflared (install with `brew install cloudflared`):', err.message);
  });

  proc.on('exit', (code, sig) => {
    if (shuttingDown || tunnelProc !== proc) return;
    consecutiveTunnelExits++;
    const backoffMs = Math.min(600_000, 5_000 * 2 ** (consecutiveTunnelExits - 1));
    console.warn(`[mp-host] cloudflared exited (code=${code}, sig=${sig}); restarting in ${Math.round(backoffMs / 1000)}s...`);
    setTimeout(() => startCloudflaredTunnel(), backoffMs);
  });
}

async function startTailscaleFunnel() {
  mkdirSync(TAILSCALE_DIR, { recursive: true });
  let daemonRunning = false;
  if (existsSync(TAILSCALE_SOCK)) {
    try {
      await execFileAsync(TAILSCALE_BIN, ['--socket', TAILSCALE_SOCK, 'status', '--json'], { timeout: 3_000 });
      daemonRunning = true;
    } catch {
      daemonRunning = false;
    }
  }

  if (!daemonRunning) {
    console.log('[mp-host] Starting tailscaled userspace daemon...');
    const tsProc = spawn(
      TAILSCALED_BIN,
      ['--tun=userspace-networking', `--statedir=${TAILSCALE_DIR}`, `--state=${TAILSCALE_STATE}`, `--socket=${TAILSCALE_SOCK}`],
      { cwd: ROOT_DIR, stdio: 'ignore' },
    );
    tunnelProc = tsProc;
    const deadline = Date.now() + 15_000;
    while (Date.now() < deadline) {
      try {
        await execFileAsync(TAILSCALE_BIN, ['--socket', TAILSCALE_SOCK, 'status', '--json'], { timeout: 2_000 });
        daemonRunning = true;
        break;
      } catch {
        await new Promise((r) => setTimeout(r, 400));
      }
    }
    if (!daemonRunning) {
      throw new Error('Timed out waiting for tailscaled socket');
    }
  } else {
    console.log('[mp-host] Using existing tailscaled daemon.');
  }

  const { stdout, stderr } = await execFileAsync(
    TAILSCALE_BIN,
    ['--socket', TAILSCALE_SOCK, 'funnel', '--bg', String(PORT)],
    { timeout: 15_000 },
  );
  const out = `${stdout}\n${stderr}`;
  const match = TS_URL_RE.exec(out);
  if (match) {
    currentHttpsTunnelUrl = match[0];
    currentWssTunnelUrl = currentHttpsTunnelUrl.replace(/^https:/i, 'wss:');
    onTunnelReady(currentHttpsTunnelUrl, currentWssTunnelUrl, 'Tailscale Funnel');
  } else {
    const statusOut = await execFileAsync(TAILSCALE_BIN, ['--socket', TAILSCALE_SOCK, 'funnel', 'status'], {
      timeout: 5_000,
    });
    const m2 = TS_URL_RE.exec(`${statusOut.stdout}\n${statusOut.stderr}`);
    if (m2) {
      currentHttpsTunnelUrl = m2[0];
      currentWssTunnelUrl = currentHttpsTunnelUrl.replace(/^https:/i, 'wss:');
      onTunnelReady(currentHttpsTunnelUrl, currentWssTunnelUrl, 'Tailscale Funnel');
    } else {
      console.warn('[mp-host] Tailscale Funnel active, but could not parse public URL:\n', out);
    }
  }
}

function onTunnelReady(httpsUrl, wssUrl, provider = 'Cloudflare Quick Tunnel') {
  const directLink = `${PAGES_ORIGIN}/?server=${encodeURIComponent(wssUrl)}`;
  console.log('\n======================================================================');
  console.log(`  ${provider} Active: ${wssUrl}`);
  console.log(`  Direct Share Link: ${directLink}`);
  console.log(`  Default Online Link: ${PAGES_ORIGIN}/?mp=1`);
  console.log('======================================================================\n');

  void publishTunnelState({ wsUrl: wssUrl });
}

async function runWatchdogTick() {
  if (shuttingDown || !currentHttpsTunnelUrl || !currentWssTunnelUrl) return;

  try {
    const res = await fetchWithTimeout(`${currentHttpsTunnelUrl}/health`, { cache: 'no-store' }, 8_000);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (!data || data.ok !== true) throw new Error('Malformed health payload');
    consecutiveHealthFailures = 0;
    await publishTunnelState({ wsUrl: currentWssTunnelUrl });
  } catch (err) {
    consecutiveHealthFailures++;
    console.warn(
      `[mp-host] Public tunnel health check failed (${consecutiveHealthFailures}/2):`,
      err instanceof Error ? err.message : err,
    );
    if (consecutiveHealthFailures >= 2 && tunnelProc) {
      console.warn('[mp-host] Rotating cloudflared Quick Tunnel after network/IP interruption...');
      const stale = tunnelProc;
      tunnelProc = null;
      stale.kill('SIGTERM');
      setTimeout(() => startCloudflaredTunnel(), 1_500);
    }
  }
}

async function shutdown(reason, exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`\n[mp-host] Shutting down (${reason})...`);
  await publishTunnelState({ offline: true });

  if (tunnelProc) {
    tunnelProc.kill('SIGTERM');
    tunnelProc = null;
  }
  if (serverProc) {
    serverProc.kill('SIGTERM');
    serverProc = null;
  }
  process.exit(exitCode);
}

process.once('SIGINT', () => void shutdown('SIGINT', 0));
process.once('SIGTERM', () => void shutdown('SIGTERM', 0));

async function main() {
  await ensureLocalServer();
  if (TUNNEL_MODE === 'cloudflare') {
    startCloudflaredTunnel();
  } else {
    await startTailscaleFunnel();
  }
  setInterval(() => void runWatchdogTick(), WATCHDOG_INTERVAL_MS);
}

void main().catch((err) => {
  console.error('[mp-host] Fatal error:', err);
  process.exit(1);
});
