# 3. Networking & Binary Protocol

## 3.1 Transport Comparison: WebSockets vs. WebTransport

| Criterion | Binary WebSockets (`wss://`) | WebTransport (`https://` QUIC Datagrams + Streams) |
| :--- | :--- | :--- |
| **Head-of-Line (HOL) Blocking** | TCP HOL stall (`50–150 ms` on packet loss). Masked well by heavy ship inertia & `100 ms` Hermite buffer; noticeable only on >3% loss with 50-kt planing craft. | True unordered/unreliable UDP datagrams—zero HOL blocking for `20 Hz` snapshots and control intents. |
| **Reverse Proxy & Hosting** | Universal (Cloudflare, AWS ALB, Fly.io, Railway, Nginx, corporate proxies). | Stripped or unsupported by most L7 reverse proxies/CDNs; requires direct UDP/443 ingress + HTTP/3 termination. |
| **Browser & Local Dev Ergonomics** | 100% support everywhere; `ws://localhost` works without TLS certs. | Safari/WebKit & firewall UDP block fallback still mandatory (~10–20% sessions fall back to WS); requires local certs/hashes. |
| **Engineering Cost** | Single battle-tested transport path. | Requires maintaining **both** WebTransport and a full WebSocket fallback. |

**Decision:** Ship **Binary WebSockets (`TCP_NODELAY` enabled, `permessage-deflate` disabled for sub-1.4 KB tick packets)** as Phase 1 transport behind `SimSessionTransport`. Add WebTransport datagrams as an opportunistic Phase 2 upgrade using the identical binary frame layouts below.

## 3.2 Binary Wire Protocol (Little-Endian)

All multi-byte fields are Little-Endian. Quantizing ENU coordinates to **`i32` centimetres (`eastCm`, `northCm`)** yields uniform **`1 cm` precision across `±21,474 km`** in 4 bytes—outperforming `float32` (`~3.1 cm` ULP step at `300 km` across Lake Superior) at half the size of `float64`.

### Frame Directory

| Opcode | Name | Dir | Rate / Reliability | Payload Size |
| :--- | :--- | :-: | :--- | :--- |
| `0x01` | `C2S_CONTROL_INTENT` | C→S | `≤20 Hz` on dirty (`2 Hz` keepalive) | **12 B** fixed |
| `0x02` | `C2S_COMMAND` | C→S | On action (reliable) | Variable (`4–64 B`, CBOR/binary TLV) |
| `0x03` | `C2S_CLOCK_PING` | C→S | `0.5 Hz` (`2 Hz` first 5 s) | **9 B** (`u8 op`, `f64 clientSendMs`) |
| `0x10` | `S2C_LOCAL_SNAPSHOT` | S→C | `20 Hz` (AOI Tier 1) | **18 B** header + **42 B × `N_local`** + **10 B × `N_couplings`** |
| `0x11` | `S2C_AIS_DIGEST` | S→C | `1 Hz` (Global Tier 2) | **8 B** header + **16 B × `N_ais`** |
| `0x12` | `S2C_CATALOG_DELTA` | S→C | On join / spawn / despawn (reliable) | Variable (maps `u16 netId ↔ defId, owner, dims, loadId`) |
| `0x13` | `S2C_ENV_LOCK_STATE` | S→C | `2 Hz` or on phase edge | **16 B** env + **22 B × `N_chambers`** |
| `0x14` | `S2C_CLOCK_PONG` | S→C | Echo to `0x03` | **21 B** (`u8 op`, `f64 clientSendMs`, `f64 serverSimTime`, `u32 serverTick`) |

### `0x01 C2S_CONTROL_INTENT` (12 Bytes)

| Offset | Type | Field | Encoding / Notes |
| :-: | :-: | :--- | :--- |
| `0` | `u8` | `opcode` | `0x01` |
| `1` | `u8` | `inputFlags` | Bit 0: `thrusterActive`, Bit 1: `emergencyStop` |
| `2` | `u16` | `inputSeq` | Monotonic wrapping sequence echoed in `S2C_LOCAL_SNAPSHOT.ackSeq` |
| `4` | `u32` | `clientTimeMs` | Monotonic client timestamp (`performance.now() >>> 0`) |
| `8` | `i8` | `throttleQ` | `round(clamp(throttle, -1, 1) * 100)` (`-100..+100`, preserves `0.1` telegraph steps) |
| `9` | `i16` | `rudderMradQ` | `round(rudderRad * 10_000)` (`±0.0057°` resolution up to `±3.27 rad`) |
| `11` | `i8` | `thrusterQ` | `round(clamp(thruster, -1, 1) * 100)` (`-100..+100`) |

### `0x10 S2C_LOCAL_SNAPSHOT` (18 B Header + 42 B per AOI Hull)

```ts
// Header (18 bytes)
struct LocalSnapshotHeader {
  opcode: u8;           // 0x10
  lakeId: u8;           // 0=stclair, 1=soo, 2=erie, 3=huron, 4=michigan, 5=superior, 6=ontario
  serverTick: u32;      // Monotonic 20 Hz tick counter
  simTimeMs: u32;       // Authoritative shard simTime in ms (paired with epoch in 0x13)
  lastAckSeq: u16;      // Latest processed C2S_CONTROL_INTENT.inputSeq for this client
  localHsMm: u16;       // Sheltered wave height at recipient's vessel (mm, 0..65.5 m)
  vesselCount: u8;      // Number of 42-byte VesselLocalRecord entries following
  couplingCount: u8;    // Number of 10-byte CouplingRecord entries following
  reserved: u16;
}

// Per-hull record (42 bytes — ~15x smaller than JSON VesselSnapshot)
struct VesselLocalRecord {
  netId: u16;           // Compact entity handle from S2C_CATALOG_DELTA
  eastCm: i32;          // Lake-origin ENU East (cm, 0.01 m precision)
  northCm: i32;         // Lake-origin ENU North (cm, 0.01 m precision)
  headingU16: u16;      // [0, 2π) -> 0..65535 (0.0055 deg precision)
  uCmS: i16;            // Surge speed (cm/s, ±327.67 m/s; covers 50 kt = 2572 cm/s)
  vCmS: i16;            // Sway speed (cm/s)
  rDeciMradS: i16;      // Yaw rate (rad/s * 10_000)
  heaveMm: i16;         // Heave offset (mm)
  surfaceYMm: i16;      // Pool/lock surface elevation (mm; e.g. Soo +6400, Chicago -900)
  pitchDeciMrad: i16;   // Pitch (rad * 10_000)
  rollDeciMrad: i16;    // Roll (rad * 10_000; includes planing inward bank)
  rpm0: i16;            // Port/single shaft RPM (-32768..32767; covers Mark V 2265 rpm)
  rpm1: i16;            // Stbd shaft RPM (or 0 if single-screw)
  rudderMrad: i16;      // Actual rudder / waterjet nozzle angle (rad * 10_000)
  thrusterQ: i8;        // Actual bow thruster output (-100..100)
  cmdThrottleQ: i8;     // Commanded telegraph (-100..100) for helm HUD / remote prop wash
  cmdRudderQ: i8;       // Commanded rudder normalized (-127..127)
  stateFlags: u8;       // Bit0:grounded, 1:broken, 2:sunk, 3:hogging, 4:moored, 5:ghostCrossLake
  hullIntegrityQ: u8;   // 0..200 (0.5% steps)
  floodAndStressQ: u8;  // High nibble: floodFraction (0..15), Low nibble: girderStress (0..15 => 0..1.5)
}
```

*Bandwidth:* 20 ships in tight St. Clair / Soo Locks AOI at `20 Hz` = `(18 + 20 × 42) × 20 = 17.1 KB/s` (`137 kbps`) per client downstream; `240 B/s` upstream.
