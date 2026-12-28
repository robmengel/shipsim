"""Build public/data/ports/ports.json using generated Great Lakes bathymetry tiles."""

from __future__ import annotations

import json
import math
from pathlib import Path

import numpy as np
import pyogrio
from shapely import from_wkb
from shapely.geometry import LineString

from build_tiles import SOO_CHANNEL_WAYPOINTS, WELLAND_CHANNEL_WAYPOINTS
from enc_config import ENC_CELLS, ENC_ROOT

ROOT = Path(__file__).resolve().parent.parent
BATHY_ROOT = ROOT / "public" / "data" / "bathymetry"
TILE_DIR = BATHY_ROOT / "stclair"
OUT_PATH = ROOT / "public" / "data" / "ports" / "ports.json"

LAKE_ORDER = ("stclair", "soo", "erie", "huron", "michigan", "superior", "ontario", "welland")


def load_stclair_elevation() -> tuple[dict, np.ndarray]:
    manifest = json.loads((TILE_DIR / "manifest.json").read_text(encoding="utf-8"))
    rows, cols = manifest["rows"], manifest["cols"]
    ts = manifest["tileSize"]
    tile_cols = manifest["tileCols"]
    tile_mask = manifest.get("tileMask")
    omitted_elev = float(manifest.get("omittedElevation", 15.0))
    grid = np.full((rows, cols), np.nan, dtype=np.float32)
    for tr in range(manifest["tileRows"]):
        rs = tr * ts
        re = min(rows, rs + ts)
        for tc in range(tile_cols):
            cs = tc * ts
            ce = min(cols, cs + ts)
            if tile_mask and tile_mask[tr * tile_cols + tc] == "0":
                grid[rs:re, cs:ce] = omitted_elev
                continue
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


def trace_enc_fairway() -> tuple[list[dict[str, float]], int]:
    # Anchors select the intended through-route when adjacent ENC fairways cross a transect.
    anchors = [
        (42.352, -82.936),
        (42.360, -82.916),
        (42.390, -82.862),
        (42.440, -82.789),
        (42.490, -82.722),
        (42.525, -82.675),
        (42.536, -82.658),
    ]
    lats = np.linspace(42.352, 42.539, 28)
    anchor_lats = [a[0] for a in anchors]
    anchor_lons = [a[1] for a in anchors]
    fairways: list[tuple[str, object]] = []
    for cell in ENC_CELLS:
        path = ENC_ROOT / cell / f"{cell}.000"
        available = {str(row[0]) for row in pyogrio.list_layers(path)}
        if "FAIRWY" not in available:
            continue
        meta, _, geometries, _ = pyogrio.raw.read(path, layer="FAIRWY")
        for geometry_wkb in geometries:
            if geometry_wkb is None:
                continue
            geometry = from_wkb(geometry_wkb)
            min_lon, min_lat, max_lon, max_lat = geometry.bounds
            if max_lon < -83.05 or min_lon > -82.50 or max_lat < 42.34 or min_lat > 42.55:
                continue
            fairways.append((cell, geometry))

    waypoints: list[dict[str, float]] = []
    widths_m: list[float] = []
    for lat in lats:
        guess_lon = float(np.interp(lat, anchor_lats, anchor_lons))
        transect = LineString([(-83.2, float(lat)), (-82.3, float(lat))])
        candidates: list[tuple[float, bool, float, float]] = []
        for cell, fairway in fairways:
            min_lon, min_lat, max_lon, max_lat = fairway.bounds
            if not min_lat <= lat <= max_lat:
                continue
            intersection = fairway.intersection(transect)
            segments = list(intersection.geoms) if hasattr(intersection, "geoms") else [intersection]
            for segment in segments:
                if segment.geom_type != "LineString" or segment.length < 0.0002:
                    continue
                left, _, right, _ = segment.bounds
                center_lon = (left + right) / 2
                width_m = (right - left) * 111_000 * math.cos(math.radians(float(lat)))
                candidates.append((abs(center_lon - guess_lon), cell.startswith("US5"), center_lon, width_m))
        if not candidates:
            raise RuntimeError(f"No ENC fairway crosses St. Clair channel transect at {lat:.5f}°N")
        _, _, center_lon, width_m = min(candidates, key=lambda c: (c[0], not c[1]))
        waypoints.append({"lat": round(float(lat), 6), "lon": round(center_lon, 6)})
        widths_m.append(width_m)

    perp_widths: list[float] = []
    n_pts = len(waypoints)
    for i in range(n_pts):
        p_prev = waypoints[max(0, i - 1)]
        p_next = waypoints[min(n_pts - 1, i + 1)]
        de = (p_next["lon"] - p_prev["lon"]) * math.cos(math.radians(waypoints[i]["lat"]))
        dn = p_next["lat"] - p_prev["lat"]
        sin_ang = abs(dn) / max(math.hypot(de, dn), 1e-9)
        perp_widths.append(widths_m[i] * sin_ang)

    return waypoints, max(180, min(210, int(round(0.88 * float(np.median(perp_widths))))))


def load_patch(
    tile_dir: Path,
    manifest: dict,
    lat: float,
    lon: float,
    radius_deg: float,
) -> tuple[int, int, np.ndarray]:
    ul_lat, ul_lon = manifest["ulLat"], manifest["ulLon"]
    dlat, dlon = manifest["dLat"], manifest["dLon"]
    rows, cols = manifest["rows"], manifest["cols"]
    ts = manifest["tileSize"]
    tile_cols = manifest["tileCols"]
    tile_mask = manifest.get("tileMask")
    omitted_elev = float(manifest.get("omittedElevation", 15.0))
    lon_radius = radius_deg / max(math.cos(math.radians(lat)), 0.3)

    r0 = max(0, int(math.floor((ul_lat - (lat + radius_deg)) / dlat)))
    r1 = min(rows, int(math.ceil((ul_lat - (lat - radius_deg)) / dlat)) + 1)
    c0 = max(0, int(math.floor((lon - lon_radius - ul_lon) / dlon)))
    c1 = min(cols, int(math.ceil((lon + lon_radius - ul_lon) / dlon)) + 1)

    patch = np.full((r1 - r0, c1 - c0), np.nan, dtype=np.float32)
    tr0, tr1 = r0 // ts, (r1 - 1) // ts
    tc0, tc1 = c0 // ts, (c1 - 1) // ts

    for tr in range(tr0, tr1 + 1):
        trs = tr * ts
        tre = min(rows, trs + ts)
        sr0, sr1 = max(r0, trs), min(r1, tre)
        for tc in range(tc0, tc1 + 1):
            tcs = tc * ts
            tce = min(cols, tcs + ts)
            sc0, sc1 = max(c0, tcs), min(c1, tce)
            pr0, pr1 = sr0 - r0, sr1 - r0
            pc0, pc1 = sc0 - c0, sc1 - c0
            if tile_mask and tile_mask[tr * tile_cols + tc] == "0":
                patch[pr0:pr1, pc0:pc1] = omitted_elev
                continue
            raw = np.fromfile(tile_dir / f"t_{tr}_{tc}.bin", dtype="<i2").reshape((tre - trs, tce - tcs))
            sub = raw[sr0 - trs : sr1 - trs, sc0 - tcs : sc1 - tcs]
            valid = sub != manifest["nodata"]
            block = np.where(valid, sub.astype(np.float32) * manifest["elevationScale"], np.nan)
            patch[pr0:pr1, pc0:pc1] = block

    return r0, c0, patch


def patch_depth(
    manifest: dict,
    r0: int,
    c0: int,
    patch: np.ndarray,
    lat: float,
    lon: float,
) -> float | None:
    fr = (manifest["ulLat"] - lat) / manifest["dLat"]
    fc = (lon - manifest["ulLon"]) / manifest["dLon"]
    ri0 = int(math.floor(fr))
    ci0 = int(math.floor(fc))
    ri1 = min(ri0 + 1, manifest["rows"] - 1)
    ci1 = min(ci0 + 1, manifest["cols"] - 1)
    if ri0 < r0 or ri1 >= r0 + patch.shape[0] or ci0 < c0 or ci1 >= c0 + patch.shape[1]:
        return None
    wr = fr - ri0
    wc = fc - ci0
    z00 = float(patch[ri0 - r0, ci0 - c0])
    z01 = float(patch[ri0 - r0, ci1 - c0])
    z10 = float(patch[ri1 - r0, ci0 - c0])
    z11 = float(patch[ri1 - r0, ci1 - c0])
    if any(math.isnan(z) for z in (z00, z01, z10, z11)):
        return None
    top = z00 + (z01 - z00) * wc
    bot = z10 + (z11 - z10) * wc
    return -(top + (bot - top) * wr)


def find_navigable_spawn(
    tile_dir: Path,
    manifest: dict,
    lat: float,
    lon: float,
    heading_deg: float,
    search_radius_deg: float = 0.06,
    min_depth_m: float = 9.5,
    clear_ahead_m: float = 1500.0,
    lateral_clear_m: float = 120.0,
) -> tuple[float, float, float]:
    patch_radius = search_radius_deg + clear_ahead_m / 111_000.0 + 0.025
    r0, c0, patch = load_patch(tile_dir, manifest, lat, lon, patch_radius)

    ul_lat, ul_lon = manifest["ulLat"], manifest["ulLon"]
    dlat, dlon = manifest["dLat"], manifest["dLon"]
    m_per_deg_lat = 111_320.0
    m_per_deg_lon = 111_320.0 * max(math.cos(math.radians(lat)), 0.3)

    lon_search = search_radius_deg / max(math.cos(math.radians(lat)), 0.3)
    sr0 = max(r0, int(math.floor((ul_lat - (lat + search_radius_deg)) / dlat)))
    sr1 = min(r0 + patch.shape[0], int(math.ceil((ul_lat - (lat - search_radius_deg)) / dlat)) + 1)
    sc0 = max(c0, int(math.floor((lon - lon_search - ul_lon) / dlon)))
    sc1 = min(c0 + patch.shape[1], int(math.ceil((lon + lon_search - ul_lon) / dlon)) + 1)

    sub_patch = patch[sr0 - r0 : sr1 - r0, sc0 - c0 : sc1 - c0]
    deep_rows, deep_cols = np.nonzero((-sub_patch) >= min_depth_m)
    if deep_rows.size == 0:
        raise RuntimeError(f"No cells >= {min_depth_m} m within {search_radius_deg} deg of ({lat}, {lon})")

    cand_lats = ul_lat - (sr0 + deep_rows) * dlat
    cand_lons = ul_lon + (sc0 + deep_cols) * dlon
    dist2 = ((cand_lats - lat) * m_per_deg_lat) ** 2 + ((cand_lons - lon) * m_per_deg_lon) ** 2
    order = np.argsort(dist2)

    hdg_rad = math.radians(heading_deg)
    fwd_e, fwd_n = math.sin(hdg_rad), math.cos(hdg_rad)
    lat_e, lat_n = fwd_n, -fwd_e
    fwd_dists = np.linspace(150.0, clear_ahead_m, 10)

    for idx in order:
        c_lat = round(float(cand_lats[idx]), 5)
        c_lon = round(float(cand_lons[idx]), 5)
        spawn_depth = patch_depth(manifest, r0, c0, patch, c_lat, c_lon)
        if spawn_depth is None or spawn_depth < min_depth_m:
            continue
        ok = True
        for d in fwd_dists:
            for off in (-lateral_clear_m, 0.0, lateral_clear_m):
                de = float(d) * fwd_e + off * lat_e
                dn = float(d) * fwd_n + off * lat_n
                dp = patch_depth(manifest, r0, c0, patch, c_lat + dn / m_per_deg_lat, c_lon + de / m_per_deg_lon)
                if dp is None or dp < min_depth_m - 1.0:
                    ok = False
                    break
            if not ok:
                break
        if ok:
            return c_lat, c_lon, spawn_depth

    raise RuntimeError(
        f"No navigable spawn (>= {min_depth_m} m, {clear_ahead_m} m clear ahead) near ({lat}, {lon}) hdg={heading_deg}"
    )


PORT_SPECS: dict[str, list[dict]] = {
    "erie": [
        {"id": "erie-detroit-river", "label": "Detroit River Light (Downbound)", "lat": 41.95, "lon": -83.11, "headingDeg": 150, "minDepthM": 8.2},
        {"id": "erie-toledo", "label": "Toledo / Maumee Bay Approach", "lat": 41.83, "lon": -83.11, "headingDeg": 60, "minDepthM": 8.2},
        {
            "id": "erie-maumee-river",
            "label": "Toledo / Maumee River Entrance",
            "lat": 41.6950,
            "lon": -83.4666,
            "headingDeg": 223,
            "minDepthM": 8.1,
            "searchRadiusDeg": 0.025,
            "clearAheadM": 1200.0,
            "lateralClearM": 35.0,
        },
        {"id": "erie-cleveland", "label": "Cleveland Harbor Approach", "lat": 41.54, "lon": -81.72, "headingDeg": 330, "minDepthM": 9.5},
        {"id": "erie-buffalo", "label": "Buffalo / Eastern Lake Erie", "lat": 42.85, "lon": -78.92, "headingDeg": 245, "minDepthM": 9.5},
        {
            "id": "erie-port-colborne",
            "label": "Port Colborne / Welland Canal South Entrance",
            "lat": 42.852,
            "lon": -79.256,
            "headingDeg": 12,
            "minDepthM": 8.4,
            "searchRadiusDeg": 0.02,
            "clearAheadM": 900.0,
            "lateralClearM": 30.0,
        },
    ],
    "huron": [
        {"id": "huron-port-huron", "label": "Port Huron / Blue Water Approach", "lat": 43.05, "lon": -82.41, "headingDeg": 350, "minDepthM": 9.5},
        {"id": "huron-detour", "label": "DeTour Passage / Soo Approach", "lat": 45.95, "lon": -83.88, "headingDeg": 170, "minDepthM": 9.5},
        {"id": "huron-straits-east", "label": "Straits of Mackinac — East", "lat": 45.82, "lon": -84.60, "headingDeg": 275, "minDepthM": 9.5},
    ],
    "michigan": [
        {"id": "michigan-chicago", "label": "Chicago / Calumet Approach", "lat": 41.76, "lon": -87.48, "headingDeg": 35, "minDepthM": 9.5},
        {"id": "michigan-gary", "label": "Gary / Indiana Harbor Approach", "lat": 41.70, "lon": -87.34, "headingDeg": 345, "minDepthM": 9.5},
        {"id": "michigan-milwaukee", "label": "Milwaukee Harbor Approach", "lat": 43.02, "lon": -87.84, "headingDeg": 85, "minDepthM": 9.5},
        {"id": "michigan-straits-west", "label": "Straits of Mackinac — West", "lat": 45.80, "lon": -84.85, "headingDeg": 80, "minDepthM": 9.5},
    ],
    "superior": [
        {"id": "superior-duluth", "label": "Duluth-Superior Harbor Approach", "lat": 46.79, "lon": -92.04, "headingDeg": 65, "minDepthM": 9.5},
        {"id": "superior-two-harbors", "label": "Two Harbors Ore Docks Approach", "lat": 47.00, "lon": -91.64, "headingDeg": 135, "minDepthM": 9.5},
        {"id": "superior-thunder-bay", "label": "Thunder Bay / Sleeping Giant", "lat": 48.35, "lon": -89.10, "headingDeg": 140, "minDepthM": 9.5},
        {"id": "superior-marquette", "label": "Marquette / Presque Isle Approach", "lat": 46.58, "lon": -87.34, "headingDeg": 55, "minDepthM": 9.5},
        {"id": "superior-whitefish-bay", "label": "Whitefish Bay / Soo Approach", "lat": 46.72, "lon": -84.88, "headingDeg": 340, "minDepthM": 9.5},
    ],
    "ontario": [
        {"id": "ontario-toronto", "label": "Toronto Harbor Approach", "lat": 43.60, "lon": -79.32, "headingDeg": 130, "minDepthM": 9.5},
        {"id": "ontario-welland", "label": "Port Weller / Welland Canal", "lat": 43.27, "lon": -79.22, "headingDeg": 25, "minDepthM": 9.5},
        {"id": "ontario-kingston", "label": "Kingston / St. Lawrence Approach", "lat": 44.16, "lon": -76.54, "headingDeg": 235, "minDepthM": 9.5},
    ],
}


def fairway_spawn_pose(
    waypoints: list[dict[str, float]],
    target_lat: float,
    upbound: bool = True,
) -> tuple[float, float, int]:
    """Select the closest fairway waypoint and heading along its local channel segment."""
    idx = min(range(len(waypoints)), key=lambda i: abs(waypoints[i]["lat"] - target_lat))
    pt = waypoints[idx]
    prev_pt = waypoints[max(0, idx - 1)]
    next_pt = waypoints[min(len(waypoints) - 1, idx + 1)]
    cos_lat = math.cos(math.radians(pt["lat"]))
    de = (next_pt["lon"] - prev_pt["lon"]) * cos_lat
    dn = next_pt["lat"] - prev_pt["lat"]
    if not upbound:
        de, dn = -de, -dn
    heading_deg = int(round((math.degrees(math.atan2(de, dn)) + 360.0) % 360.0))
    return pt["lat"], pt["lon"], heading_deg


def main() -> None:
    spawns: list[dict] = []
    channels: list[dict] = []

    for lake in LAKE_ORDER:
        tile_dir = BATHY_ROOT / lake
        manifest_path = tile_dir / "manifest.json"
        if not manifest_path.exists():
            continue

        if lake == "stclair":
            manifest, elev = load_stclair_elevation()
            river_waypoints, river_width = trace_enc_fairway()
            ld_lat, ld_lon, ld_depth = find_navigable_spawn(
                tile_dir, manifest, 42.215, -83.131, 9, search_radius_deg=0.025, min_depth_m=8.2, clear_ahead_m=1200.0
            )
            dt_lat, dt_lon, dt_depth = find_navigable_spawn(
                tile_dir, manifest, 42.316, -83.062, 62, search_radius_deg=0.025, min_depth_m=9.0, clear_ahead_m=1200.0
            )
            w_lat, w_lon = 42.354266, -82.931856  # US5DETHG Fleming Channel project-depth area
            w_depth = sample_depth(manifest, elev, w_lat, w_lon)
            m_lat, m_lon, m_hdg = fairway_spawn_pose(river_waypoints, 42.442, upbound=True)
            m_depth = sample_depth(manifest, elev, m_lat, m_lon)
            c_lat, c_lon, c_hdg = fairway_spawn_pose(river_waypoints, 42.525, upbound=False)
            c_depth = sample_depth(manifest, elev, c_lat, c_lon)
            ph_lat, ph_lon, ph_depth = find_navigable_spawn(
                tile_dir, manifest, 42.992, -82.424, 184, search_radius_deg=0.025, min_depth_m=8.5, clear_ahead_m=1200.0
            )
            a_lat, a_lon = 42.615, -82.750
            a_depth = sample_depth(manifest, elev, a_lat, a_lon)

            channels.append(
                {
                    "id": "stclair-main-channel",
                    "lake": "stclair",
                    "width": river_width,
                    "waypoints": river_waypoints,
                }
            )
            spawns.extend(
                [
                    {
                        "id": "stclair-lower-detroit",
                        "name": f"Lower Detroit River / Fighting Island & Grosse Ile (Upbound, {round(ld_depth / 0.3048)} ft)",
                        "lake": "stclair",
                        "lat": ld_lat,
                        "lon": ld_lon,
                        "headingDeg": 9,
                        "notes": f"Channel depth ~{ld_depth:.1f} m ({ld_depth / 0.3048:.0f} ft).",
                    },
                    {
                        "id": "stclair-detroit-riverfront",
                        "name": f"Downtown Detroit / Ambassador Bridge (Upbound, {round(dt_depth / 0.3048)} ft)",
                        "lake": "stclair",
                        "lat": dt_lat,
                        "lon": dt_lon,
                        "headingDeg": 62,
                        "notes": f"Channel depth ~{dt_depth:.1f} m ({dt_depth / 0.3048:.0f} ft).",
                    },
                    {
                        "id": "stclair-windmill-pt",
                        "name": "Windmill Pt / Peche Island (Upbound, 26 ft)",
                        "lake": "stclair",
                        "lat": w_lat,
                        "lon": w_lon,
                        "headingDeg": 67.5,
                        "notes": f"Channel depth ~{w_depth:.1f} m ({w_depth / 0.3048:.0f} ft).",
                    },
                    {
                        "id": "stclair-midlake",
                        "name": "Mid-Lake Shipping Channel (Upbound, 26 ft)",
                        "lake": "stclair",
                        "lat": m_lat,
                        "lon": m_lon,
                        "headingDeg": m_hdg,
                        "notes": f"Channel depth ~{m_depth:.1f} m ({m_depth / 0.3048:.0f} ft).",
                    },
                    {
                        "id": "stclair-cutoff",
                        "name": "St. Clair Cutoff / Flats (Downbound, 27 ft)",
                        "lake": "stclair",
                        "lat": c_lat,
                        "lon": c_lon,
                        "headingDeg": c_hdg,
                        "notes": f"Channel depth ~{c_depth:.1f} m ({c_depth / 0.3048:.0f} ft).",
                    },
                    {
                        "id": "stclair-port-huron",
                        "name": f"St. Clair River / Port Huron & Sarnia (Downbound, {round(ph_depth / 0.3048)} ft)",
                        "lake": "stclair",
                        "lat": ph_lat,
                        "lon": ph_lon,
                        "headingDeg": 184,
                        "notes": f"Channel depth ~{ph_depth:.1f} m ({ph_depth / 0.3048:.0f} ft).",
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
            )
            continue

        if lake == "soo":
            spawns.extend(
                [
                    {
                        "id": "soo-west-approach",
                        "name": "Soo Locks — West Approach (Downbound · +21 ft Upper Pool)",
                        "lake": "soo",
                        "lat": 46.50309,
                        "lon": -84.3572,
                        "headingDeg": 95,
                        "notes": "Upper St. Marys River (+21.0 ft pool), West Center Pier approach into Poe Lock (31 ft depth).",
                    },
                    {
                        "id": "soo-east-approach",
                        "name": "Soo Locks — East Approach (Upbound · Lower Pool)",
                        "lake": "soo",
                        "lat": 46.50211,
                        "lon": -84.3408,
                        "headingDeg": 275,
                        "notes": "Lower St. Marys River, East Center Pier approach into Poe/MacArthur Locks (30 ft depth).",
                    },
                    {
                        "id": "soo-poe-chamber",
                        "name": "Soo Locks — Inside Poe Lock (Downbound Ready)",
                        "lake": "soo",
                        "lat": 46.5026,
                        "lon": -84.349,
                        "headingDeg": 95,
                        "notes": "Centered in the 1,200 x 110 ft Poe Lock chamber ready to tie lines (L) and lock down 21 ft.",
                    },
                ]
            )
            channels.append(
                {
                    "id": "soo-approach-channel",
                    "lake": "soo",
                    "width": 140,
                    "waypoints": [{"lat": lat, "lon": lon} for lat, lon in SOO_CHANNEL_WAYPOINTS],
                }
            )
            continue

        if lake == "welland":
            spawns.extend(
                [
                    {
                        "id": "welland-port-weller-approach",
                        "name": "Port Weller — Lock 1 Approach (Upbound · Lake Ontario Level)",
                        "lake": "welland",
                        "lat": 43.2350,
                        "lon": -79.2167,
                        "headingDeg": 179,
                        "notes": "Port Weller Harbour approach into Lock 1 (28 ft Seaway channel, Lake Ontario LWD 0 ft).",
                    },
                    {
                        "id": "welland-lock1-chamber",
                        "name": "Welland Canal — Inside Lock 1 (Upbound Ready)",
                        "lake": "welland",
                        "lat": 43.21743,
                        "lon": -79.21344,
                        "headingDeg": 164.4,
                        "notes": "Centered in the 766 x 80 ft Lock 1 chamber ready to tie lines (L) and lift 46.6 ft.",
                    },
                    {
                        "id": "welland-flight-locks-thorold",
                        "name": "Thorold — Flight Locks 4–6 Approach (Upbound · +140 ft)",
                        "lake": "welland",
                        "lat": 43.1445,
                        "lon": -79.1922,
                        "headingDeg": 182,
                        "notes": "Approach wall below Twin Flight Locks 4W/5W/6W climbing the Niagara Escarpment.",
                    },
                    {
                        "id": "welland-bypass-allanburg",
                        "name": "Welland By-Pass — Allanburg Reach (+325 ft Summit)",
                        "lake": "welland",
                        "lat": 43.0400,
                        "lon": -79.2126,
                        "headingDeg": 180,
                        "notes": "Straight 13.4 km Welland By-Pass summit reach above Lock 7 (28 ft depth).",
                    },
                    {
                        "id": "welland-port-colborne-lock8",
                        "name": "Port Colborne — Guard Lock 8 Approach (Downbound · Lake Erie Level)",
                        "lake": "welland",
                        "lat": 42.8880,
                        "lon": -79.2485,
                        "headingDeg": 9,
                        "notes": "Port Colborne Harbour northbound approach into 1,380 x 80 ft Guard Lock 8 (+325.8 ft Lake Erie LWD).",
                    },
                ]
            )
            channels.append(
                {
                    "id": "welland-main-channel",
                    "lake": "welland",
                    "width": 84,
                    "waypoints": [{"lat": lat, "lon": lon} for lat, lon in WELLAND_CHANNEL_WAYPOINTS],
                }
            )
            continue

        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        for spec in PORT_SPECS.get(lake, []):
            p_lat, p_lon, p_depth = find_navigable_spawn(
                tile_dir,
                manifest,
                spec["lat"],
                spec["lon"],
                spec["headingDeg"],
                search_radius_deg=spec.get("searchRadiusDeg", 0.06),
                min_depth_m=spec["minDepthM"],
                clear_ahead_m=spec.get("clearAheadM", 1500.0),
                lateral_clear_m=spec.get("lateralClearM", 120.0),
            )
            depth_ft = int(round(p_depth / 0.3048))
            spawns.append(
                {
                    "id": spec["id"],
                    "name": f"{spec['label']} ({depth_ft} ft)",
                    "lake": lake,
                    "lat": p_lat,
                    "lon": p_lon,
                    "headingDeg": spec["headingDeg"],
                    "notes": f"Approach depth ~{p_depth:.1f} m ({depth_ft} ft).",
                }
            )
            if spec["id"] == "michigan-chicago":
                spawns.extend(
                    [
                        {
                            "id": "michigan-chicago-lock-lake",
                            "name": "Chicago Harbor Lock — Lake Approach (21 ft)",
                            "lake": "michigan",
                            "lat": 41.88853,
                            "lon": -87.6002,
                            "headingDeg": 268.7,
                            "notes": "Lake Michigan approach along South Guide Pier into the 600 x 80 ft Chicago Harbor Lock (21 ft depth).",
                        },
                        {
                            "id": "michigan-chicago-river",
                            "name": "Chicago River — Lock Approach (21 ft)",
                            "lake": "michigan",
                            "lat": 41.88834,
                            "lon": -87.61153,
                            "headingDeg": 88.7,
                            "notes": "Chicago River inner channel (-3.0 ft river pool), lined up eastbound for Chicago Harbor Lock into Lake Michigan.",
                        },
                    ]
                )
            elif spec["id"] == "michigan-milwaukee":
                spawns.append(
                    {
                        "id": "michigan-ludington-badger-dock",
                        "name": "Ludington — SS Badger Carferry Dock (35 ft)",
                        "lake": "michigan",
                        "lat": 43.94929,
                        "lon": -86.45218,
                        "headingDeg": 300.4,
                        "notes": "SS Badger Car Ferry Slip No. 2 on Pere Marquette Lake, Ludington, MI (~10.7 m / 35 ft), facing WNW toward Ludington Harbor Channel.",
                    }
                )

    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUT_PATH.write_text(
        json.dumps({"spawns": spawns, "channels": channels}, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )
    for s in spawns:
        print(f"[ports] {s['id']}: ({s['lat']}, {s['lon']}) hdg={s['headingDeg']}° — {s['notes']}")
    if channels:
        print(f"[ports] channel waypoints: {len(channels[0]['waypoints'])} -> {OUT_PATH}")


if __name__ == "__main__":
    main()
