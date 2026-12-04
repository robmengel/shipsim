"""Build public/data/ports/ports.json using Lake St. Clair bathymetry tiles."""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
TILE_DIR = ROOT / "public" / "data" / "bathymetry" / "stclair"
OUT_PATH = ROOT / "public" / "data" / "ports" / "ports.json"


def load_stclair_elevation() -> tuple[dict, np.ndarray]:
    manifest = json.loads((TILE_DIR / "manifest.json").read_text(encoding="utf-8"))
    rows, cols = manifest["rows"], manifest["cols"]
    ts = manifest["tileSize"]
    grid = np.full((rows, cols), np.nan, dtype=np.float32)
    for tr in range(manifest["tileRows"]):
        rs = tr * ts
        re = min(rows, rs + ts)
        for tc in range(manifest["tileCols"]):
            cs = tc * ts
            ce = min(cols, cs + ts)
            raw = np.fromfile(TILE_DIR / f"t_{tr}_{tc}.bin", dtype="<i2").reshape((re - rs, ce - cs))
            valid = raw != manifest["nodata"]
            block = np.where(valid, raw.astype(np.float32) * manifest["elevationScale"], np.nan)
            grid[rs:re, cs:ce] = block
    return manifest, grid


def snap_deepest(manifest: dict, elev: np.ndarray, lat: float, lon: float, radius_deg: float) -> tuple[float, float, float]:
    ul_lat, ul_lon = manifest["ulLat"], manifest["ulLon"]
    dlat, dlon = manifest["dLat"], manifest["dLon"]
    r_c = int(round((ul_lat - lat) / dlat))
    c_c = int(round((lon - ul_lon) / dlon))
    dr = max(1, int(round(radius_deg / dlat)))
    dc = max(1, int(round(radius_deg / dlon)))
    r0 = max(0, r_c - dr)
    r1 = min(elev.shape[0], r_c + dr + 1)
    c0 = max(0, c_c - dc)
    c1 = min(elev.shape[1], c_c + dc + 1)
    patch = elev[r0:r1, c0:c1]
    ri, ci = np.unravel_index(int(np.nanargmin(patch)), patch.shape)
    best_lat = ul_lat - (r0 + ri) * dlat
    best_lon = ul_lon + (c0 + ci) * dlon
    depth = float(-patch[ri, ci])
    return round(best_lat, 5), round(best_lon, 5), depth


def sample_depth(manifest: dict, elev: np.ndarray, lat: float, lon: float) -> float:
    r = int(round((manifest["ulLat"] - lat) / manifest["dLat"]))
    c = int(round((lon - manifest["ulLon"]) / manifest["dLon"]))
    return float(-elev[r, c])


def trace_channel(manifest: dict, elev: np.ndarray) -> list[dict[str, float]]:
    # Trace from Peche Island / Windmill Pt NE to St. Clair Cutoff along the dredged corridor.
    # Anchor points guide a narrow longitudinal search (~0.012 deg) so the trace stays on the
    # shipping channel instead of jumping to distant depressions.
    anchors = [
        (42.352, -82.936),
        (42.360, -82.916),
        (42.390, -82.862),
        (42.440, -82.789),
        (42.490, -82.722),
        (42.525, -82.675),
        (42.536, -82.658),
    ]
    lats = np.linspace(42.352, 42.536, 28)
    anchor_lats = [a[0] for a in anchors]
    anchor_lons = [a[1] for a in anchors]

    waypoints: list[dict[str, float]] = []
    for lat in lats:
        guess_lon = float(np.interp(lat, anchor_lats, anchor_lons))
        best_lat, best_lon, _ = snap_deepest(manifest, elev, float(lat), guess_lon, 0.008)
        if not waypoints or waypoints[-1]["lat"] != best_lat or waypoints[-1]["lon"] != best_lon:
            waypoints.append({"lat": best_lat, "lon": best_lon})
    return waypoints


def main() -> None:
    manifest, elev = load_stclair_elevation()

    w_lat, w_lon, w_depth = snap_deepest(manifest, elev, 42.360, -82.9158, 0.004)
    m_lat, m_lon, m_depth = snap_deepest(manifest, elev, 42.440, -82.7892, 0.004)
    c_lat, c_lon, c_depth = snap_deepest(manifest, elev, 42.525, -82.6745, 0.004)
    a_lat, a_lon = 42.615, -82.750
    a_depth = sample_depth(manifest, elev, a_lat, a_lon)

    channels = [
        {
            "id": "stclair-main-channel",
            "lake": "stclair",
            "width": 240,
            "waypoints": trace_channel(manifest, elev),
        }
    ]

    spawns = [
        {
            "id": "stclair-windmill-pt",
            "name": "Windmill Pt / Peche Island (Upbound, 26 ft)",
            "lake": "stclair",
            "lat": w_lat,
            "lon": w_lon,
            "headingDeg": 42,
            "notes": f"Channel depth ~{w_depth:.1f} m ({w_depth / 0.3048:.0f} ft).",
        },
        {
            "id": "stclair-midlake",
            "name": "Mid-Lake Shipping Channel (Upbound, 26 ft)",
            "lake": "stclair",
            "lat": m_lat,
            "lon": m_lon,
            "headingDeg": 41,
            "notes": f"Channel depth ~{m_depth:.1f} m ({m_depth / 0.3048:.0f} ft).",
        },
        {
            "id": "stclair-cutoff",
            "name": "St. Clair Cutoff / Flats (Downbound, 27 ft)",
            "lake": "stclair",
            "lat": c_lat,
            "lon": c_lon,
            "headingDeg": 221,
            "notes": f"Channel depth ~{c_depth:.1f} m ({c_depth / 0.3048:.0f} ft).",
        },
        {
            "id": "stclair-anchor-bay",
            "name": "Anchor Bay Shoals (Shallow Test, 8 ft)",
            "lake": "stclair",
            "lat": a_lat,
            "lon": a_lon,
            "headingDeg": 165,
            "notes": f"Shallow bay ~{a_depth:.1f} m ({a_depth / 0.3048:.0f} ft); good for squat and grounding.",
        },
    ]

    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUT_PATH.write_text(json.dumps({"spawns": spawns, "channels": channels}, indent=2) + "\n", encoding="utf-8")
    for s in spawns:
        print(f"[ports] {s['id']}: ({s['lat']}, {s['lon']}) hdg={s['headingDeg']}° — {s['notes']}")
    print(f"[ports] channel waypoints: {len(channels[0]['waypoints'])} -> {OUT_PATH}")


if __name__ == "__main__":
    main()
