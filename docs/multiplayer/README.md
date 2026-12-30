# RFC-001: Server-Authoritative Multiplayer Architecture

**Status:** Shipped  
**Target:** Monorepo (`@shipsim/sim-core` / `@shipsim/server` / `@shipsim/client`)  
**Scope:** Multi-vessel Great Lakes simulation with full offline single-player parity

## Overview & Constraints

- **Vessel dynamics:** Heavy displacement freighters with high inertia, slow rudder/engine telegraph response, bow/stern thrusters, current/wind forces, bathymetry/grounding, and tight river/lock passages, alongside high-speed planing craft and submarine physics.
- **Scale & geography:** Large open-water areas combined with congested narrow channels and locks (Soo Locks, Chicago Harbor Lock, Welland Canal's 8-lock / 11-chamber staircase, Detroit/St. Clair Rivers).
- **Compatibility:** Single-player offline mode runs via a local Web Worker server shim (`WorkerSessionTransport`) implementing the same transport interface.
- **Self-hosting:** 1-command self-hosting via `scripts/host-multiplayer.mjs` using **Tailscale Funnel** (with Cloudflare Quick Tunnel fallback) and `/api/mp-server` lobby discovery.
- **Render decoupling:** WebGPU/WebGL2 water displacement, wakes, and visuals stay 100% client-side, driven by server weather seeds and vessel state.

## Documents

1. [01-sim-core-extraction.md](./01-sim-core-extraction.md) — Headless `sim-core` extraction, coupling audit, package boundaries, and phased PR migration.
2. [02-server-runtime.md](./02-server-runtime.md) — Authoritative tick rates, determinism boundaries, Node 22 LTS runtime, and zero-duplication bathymetry sharing.
3. [03-network-protocol.md](./03-network-protocol.md) — WebSockets vs. WebTransport comparison and Little-Endian binary wire schemas.
4. [04-interest-and-smoothing.md](./04-interest-and-smoothing.md) — Two-tier AOI/AIS interest management, Cubic Hermite interpolation, local prediction/reconciliation, and reconnect sync.
5. [05-edge-cases.md](./05-edge-cases.md) — Top 5 codebase-specific architectural traps and mitigations.
