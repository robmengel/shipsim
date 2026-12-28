"""Clip, quantize (int16), and tile NOAA bathymetry grids into public/data/bathymetry/."""

from __future__ import annotations

import argparse
import json
import math
import re
from pathlib import Path

import numpy as np
import pyogrio
import rasterio
from shapely import contains_xy, from_wkb

from enc_config import ENC_CELLS, ENC_ROOT, LAKE_ENC_CELLS
from fetch_bathymetry import NONNA_RAW_DIR
from fetch_dem import DEM_RAW_DIR, dem_tile_name, required_dem_tiles_for_bounds

ROOT = Path(__file__).resolve().parent.parent
RAW_DIR = Path(__file__).resolve().parent / "raw"
OUT_ROOT = ROOT / "public" / "data" / "bathymetry"

LAKE_ORDER = ("stclair", "soo", "erie", "huron", "michigan", "superior", "ontario", "welland")
LAKE_SPECS: dict[str, dict] = {
    "stclair": {
        "dataset": "erie",
        "north": 43.20,
        "south": 41.90,
        "west": -83.24,
        "east": -82.38,
    },
    "soo": {
        "dataset": "superior",
        "north": 46.56,
        "south": 46.40,
        "west": -84.64,
        "east": -84.22,
        "keep_all_tiles": True,
        "soo_postprocess": True,
    },
    "erie": {"dataset": "erie"},
    "huron": {
        "dataset": "huron",
        "river_extension_south": 42.26,
        "west_overlap_dataset": "michigan",
        "west_overlap_lon": -85.10,
        "west_overlap_min_lat": 45.50,
    },
    "michigan": {
        "dataset": "michigan",
        "east_overlap_dataset": "huron",
        "east_overlap_lon": -84.00,
        "east_overlap_min_lat": 45.40,
    },
    "superior": {"dataset": "superior"},
    "ontario": {"dataset": "ontario"},
    "welland": {
        "dataset": "ontario",
        "north": 43.28,
        "south": 42.83,
        "west": -79.31,
        "east": -79.15,
        "keep_all_tiles": True,
        "welland_postprocess": True,
    },
}

LAKE_INSETS: dict[str, tuple[dict[str, object], ...]] = {
    "stclair": (
        {
            "id": "detroit-rouge-river",
            "south": 42.268,
            "north": 42.302,
            "west": -83.155,
            "east": -83.095,
            "factor": 6,  # 3-arc-sec / 6 = 0.5-arc-sec (~15.5 m N-S x 11.6 m E-W)
        },
    ),
    "erie": (
        {
            "id": "cleveland-cuyahoga",
            "south": 41.460,
            "north": 41.552,
            "west": -81.738,
            "east": -81.628,
            "factor": 6,
        },
        {
            "id": "buffalo-river",
            "south": 42.820,
            "north": 42.965,
            "west": -78.930,
            "east": -78.828,
            "factor": 6,
        },
        {
            "id": "toledo-maumee",
            "south": 41.615,
            "north": 41.712,
            "west": -83.550,
            "east": -83.445,
            "factor": 6,
        },
        {
            "id": "port-colborne",
            "south": 42.840,
            "north": 42.900,
            "west": -79.280,
            "east": -79.225,
            "factor": 6,
            "nonna": ("welland_south",),
        },
    ),
    "ontario": (
        {
            "id": "port-weller",
            "south": 43.210,
            "north": 43.265,
            "west": -79.245,
            "east": -79.195,
            "factor": 6,
            "nonna": ("welland_north",),
        },
    ),
    "welland": (
        {
            "id": "welland-north",
            "south": 43.145,
            "north": 43.260,
            "west": -79.245,
            "east": -79.180,
            "factor": 6,
            "nonna": ("welland_north",),
        },
        {
            "id": "welland-escarpment",
            "south": 43.105,
            "north": 43.150,
            "west": -79.210,
            "east": -79.175,
            "factor": 6,
            "nonna": ("welland_north", "welland_mid"),
        },
        {
            "id": "welland-south",
            "dataset": "erie",
            "south": 42.845,
            "north": 42.920,
            "west": -79.275,
            "east": -79.225,
            "factor": 6,
            "nonna": ("welland_south",),
        },
    ),
    "michigan": (
        {
            "id": "chicago-river",
            "south": 41.878,
            "north": 41.915,
            "west": -87.665,
            "east": -87.588,
            "factor": 6,
        },
        {
            "id": "calumet-indiana-harbor",
            "south": 41.640,
            "north": 41.740,
            "west": -87.595,
            "east": -87.435,
            "factor": 6,
        },
        {
            "id": "milwaukee-river",
            "south": 42.998,
            "north": 43.050,
            "west": -87.935,
            "east": -87.875,
            "factor": 6,
        },
        {
            "id": "ludington-harbor",
            "south": 43.928,
            "north": 43.962,
            "west": -86.480,
            "east": -86.430,
            "factor": 6,
        },
    ),
    "superior": (
        {
            "id": "duluth-superior",
            "south": 46.690,
            "north": 46.792,
            "west": -92.200,
            "east": -91.998,
            "factor": 6,
        },
        {
            "id": "marquette-presque-isle",
            "south": 46.525,
            "north": 46.585,
            "west": -87.400,
            "east": -87.365,
            "factor": 6,
        },
    ),
}

TILE_SIZE = 256
STCLAIR_GRID_FACTOR = 3  # Resample 3-arc-second NOAA data to 1-arc-second ENC raster spacing.
SOO_GRID_FACTOR = 3      # Resample 3-arc-second NOAA data to 1-arc-second US5 ENC spacing.
WELLAND_GRID_FACTOR = 3  # Resample 3-arc-second base grid to 1-arc-second canal spacing.
NODATA_INT16 = -32768
COAST_MARGIN_CELLS = 48  # ~4 km coastal land buffer around water
OMITTED_ELEVATION = 15.0

# Welland Canal shipping fairway centerline (Port Colborne -> Welland By-Pass -> Thorold -> Port Weller, OSM rel/7762554)
WELLAND_SOUTH_TO_LOCK7_WAYPOINTS: list[tuple[float, float]] = [
    (42.84500, -79.25750),
    (42.86200, -79.25250),
    (42.87630, -79.24877),
    (42.88074, -79.24869),
    (42.88918, -79.24857),
    (42.89468, -79.24720),
    (42.90093, -79.24556),
    (42.90319, -79.24526),
    (42.91598, -79.24233),
    (42.92895, -79.23943),
    (42.94020, -79.23587),
    (42.96578, -79.22575),
    (42.98789, -79.21764),
    (43.01190, -79.21297),
    (43.02087, -79.21205),
    (43.03519, -79.21255),
    (43.04900, -79.21258),
    (43.06646, -79.21180),
    (43.08203, -79.20964),
    (43.09367, -79.20774),
    (43.10043, -79.20414),
    (43.11008, -79.19826),
    (43.11678, -79.19546),
    (43.12182, -79.19418),
    (43.12487, -79.19347),
    (43.12915, -79.19291),
]
WELLAND_FLIGHT_WEST_WAYPOINTS: list[tuple[float, float]] = [
    (43.12915, -79.19291),
    (43.13024, -79.19304),
    (43.13516, -79.19267),
    (43.13751, -79.19249),
    (43.13893, -79.19215),
]
WELLAND_FLIGHT_EAST_WAYPOINTS: list[tuple[float, float]] = [
    (43.12915, -79.19291),
    (43.13022, -79.19251),
    (43.13514, -79.19214),
    (43.13750, -79.19197),
    (43.13893, -79.19215),
]
WELLAND_LOCK4_TO_ONTARIO_WAYPOINTS: list[tuple[float, float]] = [
    (43.13893, -79.19215),
    (43.14186, -79.19195),
    (43.15157, -79.19277),
    (43.15414, -79.19348),
    (43.15695, -79.19387),
    (43.16870, -79.19542),
    (43.17916, -79.19644),
    (43.18528, -79.19791),
    (43.19193, -79.20177),
    (43.19459, -79.20337),
    (43.20218, -79.20742),
    (43.21523, -79.21258),
    (43.21924, -79.21415),
    (43.22690, -79.21693),
    (43.23751, -79.21668),
    (43.24506, -79.21666),
    (43.26200, -79.21700),
]
WELLAND_CHANNEL_WAYPOINTS: list[tuple[float, float]] = [
    *WELLAND_SOUTH_TO_LOCK7_WAYPOINTS,
    *WELLAND_FLIGHT_WEST_WAYPOINTS[1:],
    *WELLAND_LOCK4_TO_ONTARIO_WAYPOINTS[1:],
]

# Exact Welland Lock step planes (lat, lon, downbound_hdg_deg, delta_m) matching WellandLocksSpec.ts
WELLAND_STEPS: tuple[tuple[float, float, float, float], ...] = (
    (43.217430, -79.213444, 344.36, 14.20),  # Lock 1
    (43.193037, -79.202451, 337.03, 14.20),  # Lock 2
    (43.155354, -79.193649, 354.49, 14.20),  # Lock 3
    (43.136367, -79.192313, 3.16, 14.20),   # Flight Lock 4
    (43.134015, -79.192490, 3.12, 14.20),   # Flight Lock 5
    (43.131556, -79.192675, 3.16, 14.20),   # Flight Lock 6
    (43.123029, -79.193870, 10.86, 13.80),  # Lock 7
    (42.898900, -79.246013, 9.35, 0.30),    # Guard Lock 8
)

WELLAND_LOCK_SLOTS: tuple[tuple[float, float, float, float, float, float], ...] = (
    # (lat, lon, hdg_deg, half_len_m, t_center_m, half_wid_m)
    (43.217430, -79.213444, 344.36, 155.0, 0.0, 16.0),
    (43.193037, -79.202451, 337.03, 155.0, 0.0, 16.0),
    (43.155354, -79.193649, 354.49, 155.0, 0.0, 16.0),
    (43.134015, -79.192490, 3.15, 430.0, 0.0, 42.0),   # Flight Locks 4-5-6 twin complex
    (43.123029, -79.193870, 10.86, 155.0, 0.0, 16.0),
    (42.898900, -79.246013, 9.35, 255.0, 0.0, 16.0),   # Guard Lock 8
)

# Upbound (East -> West) St. Marys River / Soo Locks shipping channel waypoints (traced from US5MI7* ENC DRGARE)
SOO_EAST_CHANNEL_WAYPOINTS: list[tuple[float, float]] = [
    (46.4080, -84.2432),
    (46.4250, -84.2507),
    (46.4380, -84.2604),
    (46.4500, -84.2727),
    (46.4620, -84.2825),
    (46.4750, -84.2921),
    (46.4860, -84.3002),
    (46.4910, -84.3045),
    (46.4950, -84.3105),
    (46.4990, -84.3240),
    (46.5015, -84.3347),
    (46.50211, -84.3408),
]
SOO_WEST_CHANNEL_WAYPOINTS: list[tuple[float, float]] = [
    (46.50309, -84.3572),
    (46.50280, -84.3620),
    (46.50265, -84.3680),
    (46.50230, -84.3750),
    (46.50090, -84.3850),
    (46.49920, -84.3950),
    (46.49665, -84.4100),
    (46.49215, -84.4250),
    (46.48435, -84.4400),
    (46.47660, -84.4550),
    (46.46340, -84.4700),
    (46.45800, -84.4850),
    (46.45400, -84.5050),
    (46.44900, -84.5300),
    (46.45740, -84.5600),
    (46.48210, -84.5850),
    (46.49975, -84.6050),
]
SOO_CHANNEL_WAYPOINTS: list[tuple[float, float]] = [
    *SOO_EAST_CHANNEL_WAYPOINTS,
    (46.5026, -84.3490),
    *SOO_WEST_CHANNEL_WAYPOINTS,
]

# Port of Toledo Federal Navigation Channel (27-28 ft USACE project depth, traced from US5TOL* DRGARE MH polygons)
MAUMEE_CHANNEL_WAYPOINTS: list[tuple[float, float]] = [
    (41.76250, -83.32500),
    (41.75090, -83.34951),
    (41.73000, -83.39375),
    (41.71500, -83.42550),
    (41.70500, -83.44679),
    (41.70000, -83.45832),
    (41.69500, -83.46657),
    (41.69000, -83.47272),
    (41.68500, -83.47907),
    (41.68000, -83.48502),
    (41.67500, -83.48993),
    (41.67000, -83.49635),
    (41.66500, -83.50474),
    (41.66136, -83.51198),  # Veterans' Glass City Skyway NW main channel opening
    (41.66116, -83.51237),  # Craig Memorial Bridge bascule opening
    (41.65500, -83.52436),
    (41.65258, -83.52793),  # MLK Jr. Memorial / Cherry St bascule opening
    (41.65000, -83.53020),
    (41.64500, -83.53274),
    (41.64106, -83.53348),  # Anthony Wayne Bridge main suspension span
    (41.63500, -83.53177),
]

def carve_channel_polyline(
    out: np.ndarray,
    valid: np.ndarray,
    east: np.ndarray,
    north: np.ndarray,
    waypoints_latlon: list[tuple[float, float]],
    half_width_m: float,
    shoulder_m: float,
    target_depth_m: float,
    lat0: float,
    lon0: float,
    cos_lat0: float,
    fill_nodata_core: bool = False,
) -> None:
    """Deepen a continuous shipping channel along (lat, lon) waypoints without eroding dry land."""
    d2r = math.pi / 180.0
    r_earth = 6_371_000.0
    pts = [
        ((lon - lon0) * d2r * r_earth * cos_lat0, (lat - lat0) * d2r * r_earth)
        for lat, lon in waypoints_latlon
    ]
    dist2 = np.full(east.shape, np.inf, dtype=np.float64)
    for i in range(len(pts) - 1):
        ax, ay = pts[i]
        bx, by = pts[i + 1]
        dx, dy = bx - ax, by - ay
        len2 = dx * dx + dy * dy
        if len2 <= 1e-6:
            continue
        t_proj = np.clip(((east - ax) * dx + (north - ay) * dy) / len2, 0.0, 1.0)
        cx = ax + t_proj * dx
        cy = ay + t_proj * dy
        d2 = (east - cx) ** 2 + (north - cy) ** 2
        dist2 = np.minimum(dist2, d2)

    dist_m = np.sqrt(dist2)
    core = dist_m <= half_width_m
    if fill_nodata_core:
        out[core] = np.where(valid[core], np.minimum(out[core], -target_depth_m), -target_depth_m)
    else:
        core &= valid
        out[core] = np.minimum(out[core], -target_depth_m)

    if shoulder_m > 0.0:
        shoulder = valid & (dist_m > half_width_m) & (dist_m <= half_width_m + shoulder_m) & (out < -0.2)
        if shoulder.any():
            blend = 1.0 - (dist_m[shoulder] - half_width_m) / shoulder_m
            blended_elev = (1.0 - blend) * out[shoulder] + blend * (-target_depth_m)
            out[shoulder] = np.minimum(out[shoulder], blended_elev)


def parse_hdr(path: Path) -> dict[str, str]:
    hdr: dict[str, str] = {}
    for line in path.read_text(encoding="utf-8").splitlines():
        parts = line.strip().split()
        if len(parts) >= 2:
            hdr[parts[0].upper()] = parts[1]
    return hdr


def resample_grid_linear(grid: np.ndarray, factor: int, nodata: float) -> np.ndarray:
    """Bilinearly upsample the coarse base grid, preserving nodata neighborhoods."""
    if factor <= 1:
        return grid
    rows, cols = grid.shape
    out_rows = (rows - 1) * factor + 1
    out_cols = (cols - 1) * factor + 1
    out = np.full((out_rows, out_cols), nodata, dtype=np.float32)
    source_cols = np.arange(out_cols, dtype=np.float32) / factor
    c0 = np.floor(source_cols).astype(np.int32)
    c1 = np.minimum(c0 + 1, cols - 1)
    wc = source_cols - c0

    for out_r in range(out_rows):
        source_r = out_r / factor
        r0 = int(math.floor(source_r))
        r1 = min(r0 + 1, rows - 1)
        wr = source_r - r0
        z00 = grid[r0, c0]
        z01 = grid[r0, c1]
        z10 = grid[r1, c0]
        z11 = grid[r1, c1]
        valid = (z00 != nodata) & (z01 != nodata) & (z10 != nodata) & (z11 != nodata)
        top = z00 + (z01 - z00) * wc
        bottom = z10 + (z11 - z10) * wc
        interpolated = top + (bottom - top) * wr
        out[out_r, valid] = interpolated[valid]
    return out


def find_water_bounds(
    grid: np.memmap,
    nrows: int,
    ncols: int,
    nodata: float,
    margin: int,
) -> tuple[int, int, int, int]:
    r0, r1 = nrows, -1
    c0, c1 = ncols, -1
    for rs in range(0, nrows, 512):
        re = min(nrows, rs + 512)
        chunk = np.asarray(grid[rs:re, :])
        wmask = (chunk != nodata) & (chunk < 0)
        if wmask.any():
            w_rows, w_cols = np.nonzero(wmask)
            r0 = min(r0, rs + int(w_rows.min()))
            r1 = max(r1, rs + int(w_rows.max()))
            c0 = min(c0, int(w_cols.min()))
            c1 = max(c1, int(w_cols.max()))
    if r1 < r0 or c1 < c0:
        raise RuntimeError("No water cells found in raw bathymetry grid")
    return (
        max(0, r0 - margin),
        min(nrows - 1, r1 + margin),
        max(0, c0 - margin),
        min(ncols - 1, c1 + margin),
    )


def stitch_adjacent_overlap(
    sub: np.ndarray,
    ul_lat: float,
    ul_lon: float,
    ydim: float,
    xdim: float,
    nodata: float,
    adj_dataset: str,
    side: str,
    target_lon: float,
    min_lat: float,
) -> tuple[np.ndarray, float]:
    """Extend a lake grid west or east across a shared datum boundary using an adjacent raw NOAA grid."""
    adj_hdr_path = RAW_DIR / f"{adj_dataset}_lld" / f"{adj_dataset}_lld.hdr"
    adj_flt_path = RAW_DIR / f"{adj_dataset}_lld" / f"{adj_dataset}_lld.flt"
    if not adj_hdr_path.exists() or not adj_flt_path.exists():
        raise FileNotFoundError(f"Missing adjacent grid {adj_flt_path} required for {side} overlap")

    adj_hdr = parse_hdr(adj_hdr_path)
    adj_ncols = int(adj_hdr["NCOLS"])
    adj_nrows = int(adj_hdr["NROWS"])
    adj_ulx = float(adj_hdr["ULXMAP"])
    adj_uly = float(adj_hdr["ULYMAP"])
    adj_xdim = float(adj_hdr["XDIM"])
    adj_ydim = float(adj_hdr["YDIM"])
    adj_nodata = float(adj_hdr["NODATA"])
    adj_dtype = "<f4" if adj_hdr.get("BYTEORDER", "I").upper() == "I" else ">f4"
    adj_grid = np.memmap(adj_flt_path, dtype=adj_dtype, mode="r", shape=(adj_nrows, adj_ncols))

    rows, cols = sub.shape
    lats = ul_lat - np.arange(rows, dtype=np.float64) * ydim

    if side == "west":
        extra_cols = max(0, int(round((ul_lon - target_lon) / xdim)))
        if extra_cols == 0:
            return sub, ul_lon
        new_ul_lon = ul_lon - extra_cols * xdim
        ext = np.full((rows, cols + extra_cols), OMITTED_ELEVATION, dtype=np.float32)
        ext[:, extra_cols:] = sub
        fill_slice = ext[:, :extra_cols]
        fill_lons = new_ul_lon + np.arange(extra_cols, dtype=np.float64) * xdim
    else:
        current_east = ul_lon + (cols - 1) * xdim
        extra_cols = max(0, int(round((target_lon - current_east) / xdim)))
        if extra_cols == 0:
            return sub, ul_lon
        new_ul_lon = ul_lon
        ext = np.full((rows, cols + extra_cols), OMITTED_ELEVATION, dtype=np.float32)
        ext[:, :cols] = sub
        fill_slice = ext[:, cols:]
        fill_lons = current_east + (1 + np.arange(extra_cols, dtype=np.float64)) * xdim

    adj_r = np.rint((adj_uly - lats) / adj_ydim).astype(np.int64)
    adj_c = np.rint((fill_lons - adj_ulx) / adj_xdim).astype(np.int64)
    row_ok = (lats >= min_lat) & (adj_r >= 0) & (adj_r < adj_nrows)
    col_ok = (adj_c >= 0) & (adj_c < adj_ncols)
    if row_ok.any() and col_ok.any():
        r_idx = adj_r[row_ok][:, None]
        c_idx = adj_c[col_ok][None, :]
        sampled = np.asarray(adj_grid[r_idx, c_idx], dtype=np.float32)
        sampled = np.where(sampled == adj_nodata, nodata, sampled)
        block = fill_slice[row_ok, :]
        block[:, col_ok] = sampled
        fill_slice[row_ok, :] = block

    return ext, new_ul_lon


def _soo_lock_coords(
    rows: int,
    cols: int,
    ul_lat: float,
    ul_lon: float,
    ydim: float,
    xdim: float,
) -> tuple[float, float, float, np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    lat0, lon0 = 46.5026, -84.3490
    d2r = math.pi / 180.0
    r_earth = 6_371_000.0
    cos_lat0 = math.cos(lat0 * d2r)
    bearing = 95.0 * d2r
    ax_e, ax_n = math.sin(bearing), math.cos(bearing)
    st_e, st_n = math.cos(bearing), -math.sin(bearing)

    lats = ul_lat - np.arange(rows, dtype=np.float64)[:, None] * ydim
    lons = ul_lon + np.arange(cols, dtype=np.float64)[None, :] * xdim
    east = (lons - lon0) * d2r * r_earth * cos_lat0
    north = (lats - lat0) * d2r * r_earth
    s = east * ax_e + north * ax_n
    t = east * st_e + north * st_n
    return lat0, lon0, cos_lat0, lats, lons, east, north, s, t


def postprocess_soo_datum(
    sub: np.ndarray,
    ul_lat: float,
    ul_lon: float,
    ydim: float,
    xdim: float,
    nodata: float,
) -> np.ndarray:
    """Shift coarse Superior-datum fallback cells east of the Soo Locks (+6.40 m) into Lower St. Marys datum."""
    rows, cols = sub.shape
    _, _, _, _, _, _, _, s, _ = _soo_lock_coords(rows, cols, ul_lat, ul_lon, ydim, xdim)
    out = sub.copy()
    east_valid = (out != nodata) & (s >= 0.0)
    out[east_valid] = out[east_valid] + 6.40
    return out


def stamp_soo_lock_complex(
    sub: np.ndarray,
    ul_lat: float,
    ul_lon: float,
    ydim: float,
    xdim: float,
    nodata: float,
) -> np.ndarray:
    """Stamp the engineered 3D Soo Locks complex onto NOAA ENC water/land and restore dredged fairways cleanly."""
    rows, cols = sub.shape
    lat0, lon0, cos_lat0, lats, lons, east, north, s, t = _soo_lock_coords(rows, cols, ul_lat, ul_lon, ydim, xdim)

    out = sub.copy()
    valid = out != nodata

    # Engineered West & East Ship Approach Canals (match LockMesh.ts piers & wings)
    w_west = valid & (s >= -635.0) & (s <= -180.0) & (t >= -68.0) & (t <= 82.0)
    out[w_west] = np.minimum(out[w_west], -9.5)

    w_east = valid & (s >= 180.0) & (s <= 635.0) & (t >= -68.0) & (t <= 82.0)
    out[w_east] = np.minimum(out[w_east], -9.2)

    # Clear only the narrow Northwest Dike divider between Sabin North Canal and Poe South Canal west of the pier
    nw_dike = valid & (lats >= 46.50255) & (lats <= 46.50338) & (lons >= -84.3693) & (lons <= -84.3550)
    out[nw_dike] = np.minimum(out[nw_dike], -9.2)

    # St. Marys Rapids channel open water between North Lock Island and Whitefish Island
    rapids = valid & (s >= -450.0) & (s <= 450.0) & (t >= -232.0) & (t <= -148.0)
    out[rapids] = np.minimum(out[rapids], -2.5)

    # Non-destructive Seaway project-depth restoration strictly inside ENC water cells
    water_valid = (out != nodata) & (out < 0.0)
    carve_channel_polyline(
        out,
        water_valid,
        east,
        north,
        SOO_WEST_CHANNEL_WAYPOINTS,
        half_width_m=95.0,
        shoulder_m=45.0,
        target_depth_m=9.6,
        lat0=lat0,
        lon0=lon0,
        cos_lat0=cos_lat0,
        fill_nodata_core=False,
    )
    carve_channel_polyline(
        out,
        water_valid,
        east,
        north,
        SOO_EAST_CHANNEL_WAYPOINTS,
        half_width_m=90.0,
        shoulder_m=45.0,
        target_depth_m=9.2,
        lat0=lat0,
        lon0=lon0,
        cos_lat0=cos_lat0,
        fill_nodata_core=False,
    )

    # Engineered embankments flush with LockMesh.ts
    mi_bank = valid & (s >= -565.0) & (s <= 545.0) & (t >= 74.0) & (t <= 165.0)
    out[mi_bank] = np.maximum(out[mi_bank], 2.5)

    wing_t_limit = -42.0 - 0.25 * np.maximum(np.abs(s) - 195.0, 0.0)
    north_island = valid & (s >= -310.0) & (s <= 310.0) & (t >= -155.0) & (t <= wing_t_limit)
    out[north_island] = np.maximum(out[north_island], 2.8)

    whitefish = valid & (s >= -330.0) & (s <= 310.0) & (t >= -375.0) & (t <= -240.0)
    out[whitefish] = np.maximum(out[whitefish], 3.4)

    ontario_bank = valid & (s >= -600.0) & (s <= 515.0) & (t >= -600.0) & (t <= -470.0)
    out[ontario_bank] = np.maximum(out[ontario_bank], 4.0)

    # Engineered lock chambers & sill slot (-210 <= s <= 210, -24 <= t <= +74)
    lock_slot = valid & (s >= -210.0) & (s <= 210.0) & (t >= -24.0) & (t <= 74.0)
    out[lock_slot] = -9.75
    return out


def stamp_chicago_lock_slot(
    sub: np.ndarray,
    ul_lat: float,
    ul_lon: float,
    ydim: float,
    xdim: float,
    nodata: float,
) -> np.ndarray:
    """Stamp clean 22-ft water slot through Chicago Harbor Lock chamber & guide pier approach."""
    rows, cols = sub.shape
    if rows < 2 or cols < 2:
        return sub
    out = sub.copy()

    # Exact Lake Michigan Geo origin (43.9N, -87.1W) and lock center (41.888428N, 87.606418W)
    d2r = math.pi / 180.0
    r_earth = 6_371_000.0
    o_lat, o_lon = 43.9, -87.1
    cos0 = math.cos(o_lat * d2r)
    c_e = (-87.606418 - o_lon) * d2r * r_earth * cos0
    c_n = (41.888428 - o_lat) * d2r * r_earth
    bearing = 88.68 * d2r
    ax_e, ax_n = math.sin(bearing), math.cos(bearing)
    st_e, st_n = math.cos(bearing), -math.sin(bearing)

    lats = ul_lat - np.arange(rows, dtype=np.float64)[:, None] * ydim
    lons = ul_lon + np.arange(cols, dtype=np.float64)[None, :] * xdim
    de = (lons - o_lon) * d2r * r_earth * cos0 - c_e
    dn = (lats - o_lat) * d2r * r_earth - c_n
    s = de * ax_e + dn * ax_n
    t = de * st_e + dn * st_n

    valid = out != nodata
    chamber_slot = valid & (s >= -112.0) & (s <= 140.0) & (t >= -11.5) & (t <= 11.5)
    east_approach = valid & (s > 140.0) & (s <= 320.0) & (t >= -18.0) & (t <= 11.5)
    out[chamber_slot | east_approach] = np.minimum(out[chamber_slot | east_approach], -6.70)
    out[chamber_slot] = -6.70
    return out


def postprocess_erie_maumee_channel(
    sub: np.ndarray,
    ul_lat: float,
    ul_lon: float,
    ydim: float,
    xdim: float,
    nodata: float,
) -> np.ndarray:
    """Restore Port of Toledo 27-28 ft dredged Maumee River channel depth through US5TOL* DRGARE shoal edges."""
    rows, cols = sub.shape
    r0 = max(0, int(math.floor((ul_lat - 41.78) / ydim)))
    r1 = min(rows - 1, int(math.ceil((ul_lat - 41.62) / ydim)))
    c0 = max(0, int(math.floor((-83.56 - ul_lon) / xdim)))
    c1 = min(cols - 1, int(math.ceil((-83.30 - ul_lon) / xdim)))
    if r1 < r0 or c1 < c0:
        return sub

    out = sub.copy()
    patch = out[r0 : r1 + 1, c0 : c1 + 1]
    lat0, lon0 = 41.68, -83.47
    d2r = math.pi / 180.0
    r_earth = 6_371_000.0
    cos_lat0 = math.cos(lat0 * d2r)

    p_rows, p_cols = patch.shape
    lats = (ul_lat - r0 * ydim) - np.arange(p_rows, dtype=np.float64)[:, None] * ydim
    lons = (ul_lon + c0 * xdim) + np.arange(p_cols, dtype=np.float64)[None, :] * xdim
    east = (lons - lon0) * d2r * r_earth * cos_lat0
    north = (lats - lat0) * d2r * r_earth

    # Keep dry land / LNDARE riverbanks (>= 0.0) untouched; carve only within water cells.
    water_valid = (patch != nodata) & (patch < 0.0)
    carve_channel_polyline(
        patch,
        water_valid,
        east,
        north,
        MAUMEE_CHANNEL_WAYPOINTS,
        half_width_m=105.0,
        shoulder_m=70.0,
        target_depth_m=8.4,
        lat0=lat0,
        lon0=lon0,
        cos_lat0=cos_lat0,
        fill_nodata_core=False,
    )
    out[r0 : r1 + 1, c0 : c1 + 1] = patch
    return out


def welland_pool_surface_y(lats: np.ndarray, lons: np.ndarray) -> np.ndarray:
    """Compute local Welland Canal pool elevation above Lake Ontario LWD (0.0..+99.30 m)."""
    d2r = math.pi / 180.0
    r_earth = 6_371_000.0
    lat0, lon0 = 43.05, -79.22
    cos0 = math.cos(lat0 * d2r)
    east = (lons - lon0) * d2r * r_earth * cos0
    north = (lats - lat0) * d2r * r_earth
    elev = np.zeros_like(east, dtype=np.float64)
    for s_lat, s_lon, hdg_deg, delta_m in WELLAND_STEPS:
        oe = (s_lon - lon0) * d2r * r_earth * cos0
        on = (s_lat - lat0) * d2r * r_earth
        rad = hdg_deg * d2r
        s = (east - oe) * math.sin(rad) + (north - on) * math.cos(rad)
        elev += np.where(s < 0.0, delta_m, 0.0)
    return elev


def apply_nonna10_bathymetry(
    sub: np.ndarray,
    ul_lat: float,
    ul_lon: float,
    ydim: float,
    xdim: float,
    nodata: float,
    names: tuple[str, ...],
) -> np.ndarray:
    """Blend CHS NONNA-10 10m soundings (referenced to local Chart Datum) into grid."""
    rows, cols = sub.shape
    out = sub.copy()
    for name in names:
        tif_path = NONNA_RAW_DIR / f"{name}.tif"
        if not tif_path.exists():
            continue
        with rasterio.open(tif_path) as src:
            b = src.bounds
            r0 = max(0, int(math.floor((ul_lat - b.top) / ydim)))
            r1 = min(rows - 1, int(math.ceil((ul_lat - b.bottom) / ydim)))
            c0 = max(0, int(math.floor((b.left - ul_lon) / xdim)))
            c1 = min(cols - 1, int(math.ceil((b.right - ul_lon) / xdim)))
            if r1 < r0 or c1 < c0:
                continue
            arr = src.read(1).astype(np.float32)
            src_nd = src.nodata
            bad = ~np.isfinite(arr) | (arr <= -1000.0) | (arr >= 1000.0)
            if src_nd is not None and math.isfinite(float(src_nd)):
                bad |= arr == float(src_nd)
            arr[bad] = np.nan

            t = src.transform
            px_h, px_w = arr.shape
            pt_lats = ul_lat - np.arange(r0, r1 + 1, dtype=np.float64)[:, None] * ydim
            pt_lons = ul_lon + np.arange(c0, c1 + 1, dtype=np.float64)[None, :] * xdim
            in_b = (pt_lats >= b.bottom) & (pt_lats <= b.top) & (pt_lons >= b.left) & (pt_lons <= b.right)
            fr = np.clip((pt_lats - t.f) / t.e, 0.0, px_h - 1.0001)
            fc = np.clip((pt_lons - t.c) / t.a, 0.0, px_w - 1.0001)
            ri = np.rint(fr).astype(np.int32)
            ci = np.rint(fc).astype(np.int32)
            sampled = arr[ri, ci]
            ok = in_b & np.isfinite(sampled) & (sampled < 0.0)
            if ok.any():
                patch = out[r0 : r1 + 1, c0 : c1 + 1]
                patch[ok] = np.where(patch[ok] == nodata, sampled[ok], np.minimum(patch[ok], sampled[ok]))
    return out


def stamp_welland_canal_and_locks(
    sub: np.ndarray,
    ul_lat: float,
    ul_lon: float,
    ydim: float,
    xdim: float,
    nodata: float,
    include_locks: bool = True,
) -> np.ndarray:
    """Guarantee continuous 27-ft+ Seaway fairway & 30-ft lock chamber slots along the Welland Canal."""
    rows, cols = sub.shape
    out = sub.copy()
    valid = out != nodata
    d2r = math.pi / 180.0
    r_earth = 6_371_000.0
    lat0, lon0 = 43.05, -79.22
    cos_lat0 = math.cos(lat0 * d2r)
    lats = ul_lat - np.arange(rows, dtype=np.float64)[:, None] * ydim
    lons = ul_lon + np.arange(cols, dtype=np.float64)[None, :] * xdim
    east = (lons - lon0) * d2r * r_earth * cos_lat0
    north = (lats - lat0) * d2r * r_earth

    carve_channel_polyline(
        out,
        valid,
        east,
        north,
        WELLAND_SOUTH_TO_LOCK7_WAYPOINTS,
        half_width_m=42.0,
        shoulder_m=22.0,
        target_depth_m=8.5,
        lat0=lat0,
        lon0=lon0,
        cos_lat0=cos_lat0,
        fill_nodata_core=True,
    )
    carve_channel_polyline(
        out,
        valid,
        east,
        north,
        WELLAND_LOCK4_TO_ONTARIO_WAYPOINTS,
        half_width_m=42.0,
        shoulder_m=22.0,
        target_depth_m=8.5,
        lat0=lat0,
        lon0=lon0,
        cos_lat0=cos_lat0,
        fill_nodata_core=True,
    )
    for wp in (WELLAND_FLIGHT_WEST_WAYPOINTS, WELLAND_FLIGHT_EAST_WAYPOINTS):
        carve_channel_polyline(
            out,
            valid,
            east,
            north,
            wp,
            half_width_m=15.0,
            shoulder_m=6.0,
            target_depth_m=9.14,
            lat0=lat0,
            lon0=lon0,
            cos_lat0=cos_lat0,
            fill_nodata_core=True,
        )

    if include_locks:
        for s_lat, s_lon, hdg_deg, half_len, t_c, half_wid in WELLAND_LOCK_SLOTS:
            oe = (s_lon - lon0) * d2r * r_earth * cos_lat0
            on = (s_lat - lat0) * d2r * r_earth
            rad = hdg_deg * d2r
            s = (east - oe) * math.sin(rad) + (north - on) * math.cos(rad)
            t = (east - oe) * math.cos(rad) - (north - on) * math.sin(rad)
            slot = valid & (np.abs(s) <= half_len) & (np.abs(t - t_c) <= half_wid)
            out[slot] = -9.14

    return out


def local_lwd_grid(lake: str, lats_1d: np.ndarray) -> np.ndarray:
    """Return IGLD85 Low Water Datum elevation (meters above sea level) by latitude for non-Soo lakes."""
    if lake == "superior":
        return np.full(lats_1d.shape, 183.20, dtype=np.float64)
    if lake == "michigan":
        return np.full(lats_1d.shape, 176.00, dtype=np.float64)
    if lake == "erie":
        return np.full(lats_1d.shape, 173.50, dtype=np.float64)
    if lake == "ontario":
        return np.full(lats_1d.shape, 74.20, dtype=np.float64)
    # stclair / huron hydraulic grade: Erie 173.50 -> Lake St. Clair 174.40 -> Huron 176.00
    return np.interp(lats_1d, [42.05, 42.35, 42.55, 43.00], [173.50, 174.40, 174.40, 176.00])


# Copernicus GLO-30 is a radar *surface* model: in dense cities it records rooftops, not ground.
# Inside these boxes we strip building-sized spikes with a grey-scale morphological opening
# (min-filter then max-filter) before sampling. (south, north, west, east, half-window cells @ 30 m)
URBAN_BARE_EARTH_BOXES: dict[str, tuple[tuple[float, float, float, float, int], ...]] = {
    # Chicago metro lake plain: genuinely flat (+2..+15 m), no dunes or bluffs to protect.
    "michigan": ((41.64, 42.10, -87.95, -87.52, 4),),
}

# Hard grade envelopes for downtown cores where whole skyscraper districts are wider than any
# opening window. Land is capped to bank_m at the water's edge, rising to street_m by ramp_m inland.
# (south, north, west, east, bank_m, street_m, ramp_m, edge_blend_m)
URBAN_GRADE_ENVELOPES: dict[str, tuple[tuple[float, float, float, float, float, float, float, float], ...]] = {
    # Chicago Loop / River North / Streeterville: seawall coping ~+4.5 m (Riverwalk terrace is the vector apron), street grid ~+6 m (LWD 176.0 m).
    "michigan": ((41.855, 41.915, -87.665, -87.600, 4.5, 6.0, 40.0, 350.0),),
}


def _grey_shift_reduce(arr: np.ndarray, op: str) -> np.ndarray:
    """One 3x3 grey-scale min (op='min') or max (op='max') pass."""
    fill = np.inf if op == "min" else -np.inf
    p = np.pad(arr, 1, constant_values=fill)
    h, w = arr.shape
    fn = np.minimum if op == "min" else np.maximum
    out = p[1 : h + 1, 1 : w + 1].copy()
    for dr in (0, 1, 2):
        for dc in (0, 1, 2):
            if dr == 1 and dc == 1:
                continue
            fn(out, p[dr : dr + h, dc : dc + w], out=out)
    return out


def _bare_earth_dem(dem: np.ndarray, transform: object, lake: str) -> np.ndarray:
    """Morphologically open DSM pixels inside configured urban boxes so rooftops become ground."""
    boxes = URBAN_BARE_EARTH_BOXES.get(lake, ())
    if not boxes:
        return dem
    h, w = dem.shape
    t = transform
    out = dem
    for south, north, west, east, half in boxes:
        r0 = max(0, int(math.floor((north - t.f) / t.e)) - half)
        r1 = min(h, int(math.ceil((south - t.f) / t.e)) + half + 1)
        c0 = max(0, int(math.floor((west - t.c) / t.a)) - half)
        c1 = min(w, int(math.ceil((east - t.c) / t.a)) + half + 1)
        if r1 <= r0 or c1 <= c0:
            continue
        win = out[r0:r1, c0:c1]
        nan = ~np.isfinite(win)
        # Water/nodata must neither pull ground down (erosion) nor push it up (dilation).
        cur = np.where(nan, np.inf, win)
        for _ in range(half):
            cur = _grey_shift_reduce(cur, "min")
        cur = np.where(np.isinf(cur), -np.inf, cur)
        for _ in range(half):
            cur = _grey_shift_reduce(cur, "max")
        opened = np.where(nan | ~np.isfinite(cur), win, np.minimum(win, cur))
        if out is dem:
            out = dem.copy()
        out[r0:r1, c0:c1] = opened.astype(out.dtype)
    return out


def apply_urban_grade_envelope(
    sub: np.ndarray,
    ul_lat: float,
    ul_lon: float,
    ydim: float,
    xdim: float,
    nodata: float,
    lake: str,
) -> np.ndarray:
    """Cap downtown land heights to a realistic seawall-to-street grade (removes residual rooftop hills)."""
    envs = URBAN_GRADE_ENVELOPES.get(lake, ())
    if not envs:
        return sub
    rows, cols = sub.shape
    out = sub
    lats = ul_lat - np.arange(rows, dtype=np.float64) * ydim
    lons = ul_lon + np.arange(cols, dtype=np.float64) * xdim
    for south, north, west, east, bank_m, street_m, ramp_m, blend_m in envs:
        mid = math.radians(0.5 * (south + north))
        dy_m = ydim * 111_320.0
        dx_m = xdim * 111_320.0 * math.cos(mid)
        pad_lat = blend_m / 111_320.0
        pad_lon = blend_m / (111_320.0 * math.cos(mid))
        rsel = np.nonzero((lats >= south - pad_lat) & (lats <= north + pad_lat))[0]
        csel = np.nonzero((lons >= west - pad_lon) & (lons <= east + pad_lon))[0]
        if rsel.size == 0 or csel.size == 0:
            continue
        r0, r1 = int(rsel[0]), int(rsel[-1]) + 1
        c0, c1 = int(csel[0]), int(csel[-1]) + 1
        win = out[r0:r1, c0:c1]
        valid = win != nodata
        water = valid & (win < 0.0)
        land = valid & (win >= 0.0)
        if not land.any():
            continue

        # Chamfer-ish distance to water by repeated 3x3 dilation (cheap; only ramp_m matters).
        cell_m = min(dy_m, dx_m)
        steps = max(1, int(math.ceil(ramp_m / cell_m)))
        dist = np.full(win.shape, ramp_m, dtype=np.float32)
        dist[water] = 0.0
        reach = water.copy()
        for k in range(1, steps + 1):
            p = np.pad(reach, 1, constant_values=False)
            grown = (
                p[:-2, :-2] | p[:-2, 1:-1] | p[:-2, 2:]
                | p[1:-1, :-2] | p[1:-1, 2:]
                | p[2:, :-2] | p[2:, 1:-1] | p[2:, 2:]
                | reach
            )
            new = grown & ~reach
            dist[new] = min(ramp_m, k * cell_m)
            reach = grown
        u = np.clip(dist / ramp_m, 0.0, 1.0)
        grade = bank_m + (street_m - bank_m) * (u * u * (3.0 - 2.0 * u))

        # Fade the cap out across blend_m outside the box so it never leaves a visible seam.
        wl = lats[r0:r1][:, None]
        wo = lons[c0:c1][None, :]
        out_n = np.maximum(0.0, wl - north) * 111_320.0
        out_s = np.maximum(0.0, south - wl) * 111_320.0
        out_e = np.maximum(0.0, wo - east) * 111_320.0 * math.cos(mid)
        out_w = np.maximum(0.0, west - wo) * 111_320.0 * math.cos(mid)
        outside = np.sqrt(np.maximum(out_n, out_s) ** 2 + np.maximum(out_e, out_w) ** 2)
        wgt = np.clip(1.0 - outside / blend_m, 0.0, 1.0)
        capped = np.minimum(win, grade.astype(np.float32))
        blended = win * (1.0 - wgt) + capped * wgt
        if out is sub:
            out = sub.copy()
        out[r0:r1, c0:c1] = np.where(land, blended, win).astype(np.float32)
        n_cut = int(np.count_nonzero(land & (win > grade + 0.5) & (wgt > 0.99)))
        print(f"[tiles] {lake}: urban grade envelope capped {n_cut:,} rooftop-DSM land cells")
    return out


def apply_copernicus_dem(
    sub: np.ndarray,
    ul_lat: float,
    ul_lon: float,
    ydim: float,
    xdim: float,
    nodata: float,
    lake: str,
) -> np.ndarray:
    """Blend 30 m Copernicus GLO-30 topography onto dry land cells without touching any water cells."""
    rows, cols = sub.shape
    out = sub.copy()
    land_mask = (out != nodata) & (out >= 0.0)
    if not land_mask.any():
        return out

    soo_s: np.ndarray | None = None
    if lake == "soo":
        lat0_s, lon0_s = 46.5026, -84.3490
        d2r = math.pi / 180.0
        r_earth = 6_371_000.0
        cos_s = math.cos(lat0_s * d2r)
        bearing = 95.0 * d2r
        ax_e, ax_n = math.sin(bearing), math.cos(bearing)
        st_e, st_n = math.cos(bearing), -math.sin(bearing)
        lats_all = ul_lat - np.arange(rows, dtype=np.float64)[:, None] * ydim
        lons_all = ul_lon + np.arange(cols, dtype=np.float64)[None, :] * xdim
        east_s = (lons_all - lon0_s) * d2r * r_earth * cos_s
        north_s = (lats_all - lat0_s) * d2r * r_earth
        soo_s = east_s * ax_e + north_s * ax_n
        soo_t = east_s * st_e + north_s * st_n
        # Keep engineered Soo Locks islands/seawalls flush with 3D lock models
        engineered = (soo_s >= -650.0) & (soo_s <= 650.0) & (soo_t >= -470.0) & (soo_t <= 310.0)
        land_mask[engineered] = False
    elif lake == "welland":
        d2r = math.pi / 180.0
        r_earth = 6_371_000.0
        lat0_w, lon0_w = 43.05, -79.22
        cos_w = math.cos(lat0_w * d2r)
        lats_all = ul_lat - np.arange(rows, dtype=np.float64)[:, None] * ydim
        lons_all = ul_lon + np.arange(cols, dtype=np.float64)[None, :] * xdim
        east_w = (lons_all - lon0_w) * d2r * r_earth * cos_w
        north_w = (lats_all - lat0_w) * d2r * r_earth
        for s_lat, s_lon, hdg_deg, half_len, t_c, _ in WELLAND_LOCK_SLOTS:
            oe = (s_lon - lon0_w) * d2r * r_earth * cos_w
            on = (s_lat - lat0_w) * d2r * r_earth
            rad = hdg_deg * d2r
            s = (east_w - oe) * math.sin(rad) + (north_w - on) * math.cos(rad)
            t = (east_w - oe) * math.cos(rad) - (north_w - on) * math.sin(rad)
            engineered = (np.abs(s) <= half_len + 25.0) & (np.abs(t - t_c) <= 55.0)
            land_mask[engineered] = False

    south_bound = ul_lat - (rows - 1) * ydim
    east_bound = ul_lon + (cols - 1) * xdim
    tiles = required_dem_tiles_for_bounds(south_bound, ul_lat, ul_lon, east_bound)
    updated_cells = 0
    used_tiles = 0

    for tile_lat, tile_lon in tiles:
        name = dem_tile_name(tile_lat, tile_lon)
        tif_path = DEM_RAW_DIR / f"{name}.tif"
        if not tif_path.exists():
            continue

        with rasterio.open(tif_path) as src:
            b = src.bounds
            r0 = max(0, int(math.floor((ul_lat - b.top) / ydim)))
            r1 = min(rows - 1, int(math.ceil((ul_lat - b.bottom) / ydim)))
            c0 = max(0, int(math.floor((b.left - ul_lon) / xdim)))
            c1 = min(cols - 1, int(math.ceil((b.right - ul_lon) / xdim)))
            if r1 < r0 or c1 < c0:
                continue

            sub_mask = land_mask[r0 : r1 + 1, c0 : c1 + 1]
            if not sub_mask.any():
                continue

            mr, mc = np.nonzero(sub_mask)
            pt_rows = r0 + mr
            pt_cols = c0 + mc
            pt_lats = ul_lat - pt_rows.astype(np.float64) * ydim
            pt_lons = ul_lon + pt_cols.astype(np.float64) * xdim
            in_bounds = (pt_lats >= b.bottom) & (pt_lats <= b.top) & (pt_lons >= b.left) & (pt_lons <= b.right)
            if not in_bounds.any():
                continue

            pt_rows = pt_rows[in_bounds]
            pt_cols = pt_cols[in_bounds]
            pt_lats = pt_lats[in_bounds]
            pt_lons = pt_lons[in_bounds]

            dem = src.read(1).astype(np.float32)
            if src.nodata is not None:
                dem[dem == src.nodata] = np.nan
            dem[dem <= 1.0] = np.nan
            dem = _bare_earth_dem(dem, src.transform, lake)

            t = src.transform
            px_h, px_w = dem.shape
            fr = np.clip((pt_lats - t.f) / t.e, 0.0, px_h - 1.0001)
            fc = np.clip((pt_lons - t.c) / t.a, 0.0, px_w - 1.0001)
            ri0 = np.floor(fr).astype(np.int32)
            ci0 = np.floor(fc).astype(np.int32)
            wr = (fr - ri0).astype(np.float32)
            wc = (fc - ci0).astype(np.float32)

            v00 = dem[ri0, ci0]
            v01 = dem[ri0, ci0 + 1]
            v10 = dem[ri0 + 1, ci0]
            v11 = dem[ri0 + 1, ci0 + 1]
            all_valid = np.isfinite(v00) & np.isfinite(v01) & np.isfinite(v10) & np.isfinite(v11)
            sampled = np.where(
                all_valid,
                v00 * (1.0 - wr) * (1.0 - wc)
                + v01 * (1.0 - wr) * wc
                + v10 * wr * (1.0 - wc)
                + v11 * wr * wc,
                dem[np.clip(np.rint(fr).astype(np.int32), 0, px_h - 1), np.clip(np.rint(fc).astype(np.int32), 0, px_w - 1)],
            )

            valid_dem = np.isfinite(sampled)
            if not valid_dem.any():
                continue

            if lake == "soo" and soo_s is not None:
                local_lwd = np.where(soo_s[pt_rows, pt_cols] < 0.0, 183.20, 176.80)
            elif lake == "welland":
                local_lwd = 74.20 + welland_pool_surface_y(pt_lats, pt_lons)
            else:
                local_lwd = local_lwd_grid(lake, pt_lats)

            rel_m = sampled[valid_dem].astype(np.float64) - local_lwd[valid_dem]
            vr = pt_rows[valid_dem]
            vc = pt_cols[valid_dem]
            cur_sub = out[vr, vc].astype(np.float64)
            floor_m = np.maximum(np.minimum(cur_sub, 1.8), 0.35)
            out[vr, vc] = np.maximum(rel_m, floor_m).astype(np.float32)
            updated_cells += int(vr.size)
            used_tiles += 1

    print(f"[tiles] {lake}: blended Copernicus GLO-30 DEM on {updated_cells:,} land cells from {used_tiles} tiles")
    return apply_urban_grade_envelope(out, ul_lat, ul_lon, ydim, xdim, nodata, lake)


def _erode_3x3(mask: np.ndarray) -> np.ndarray:
    """Binary 3x3 erosion treating out-of-bounds as True."""
    p = np.pad(mask, 1, constant_values=True)
    return (
        p[:-2, :-2] & p[:-2, 1:-1] & p[:-2, 2:]
        & p[1:-1, :-2] & p[1:-1, 1:-1] & p[1:-1, 2:]
        & p[2:, :-2] & p[2:, 1:-1] & p[2:, 2:]
    )


def _dilate_3x3(mask: np.ndarray) -> np.ndarray:
    """Binary 3x3 dilation treating out-of-bounds as False."""
    p = np.pad(mask, 1, constant_values=False)
    return (
        p[:-2, :-2] | p[:-2, 1:-1] | p[:-2, 2:]
        | p[1:-1, :-2] | p[1:-1, 1:-1] | p[1:-1, 2:]
        | p[2:, :-2] | p[2:, 1:-1] | p[2:, 2:]
    )


def _morph_opening(mask: np.ndarray, iters: int) -> np.ndarray:
    """Morphological opening that removes features narrower than ~2*iters pixels."""
    out = mask
    for _ in range(iters):
        out = _erode_3x3(out)
    for _ in range(iters):
        out = _dilate_3x3(out)
    return out


def _gaussian_blur_2d(arr: np.ndarray, sigma: float) -> np.ndarray:
    """Separable zero-padded 2D Gaussian blur in pure NumPy."""
    radius = max(2, int(math.ceil(3.0 * sigma)))
    x = np.arange(-radius, radius + 1, dtype=np.float32)
    kernel = np.exp(-0.5 * (x / sigma) ** 2)
    kernel /= kernel.sum()
    h, w = arr.shape

    padded_rows = np.pad(arr, ((radius, radius), (0, 0)), mode="constant", constant_values=0.0)
    blur_v = np.zeros_like(arr, dtype=np.float32)
    for idx, weight in enumerate(kernel):
        blur_v += weight * padded_rows[idx : idx + h, :]

    padded_cols = np.pad(blur_v, ((0, 0), (radius, radius)), mode="constant", constant_values=0.0)
    out = np.zeros_like(arr, dtype=np.float32)
    for idx, weight in enumerate(kernel):
        out += weight * padded_cols[:, idx : idx + w]
    return out


def _bridge_canal_diagonals(
    combined: np.ndarray,
    canal_touch: np.ndarray,
    frac: np.ndarray,
) -> np.ndarray:
    """Close 4-connected diagonal pinches along narrow canals using highest sub-pixel water coverage."""
    bridged = combined.copy()
    has_canal = canal_touch[:-1, :-1] | canal_touch[:-1, 1:] | canal_touch[1:, :-1] | canal_touch[1:, 1:]

    p1 = combined[:-1, :-1] & combined[1:, 1:] & (~combined[:-1, 1:]) & (~combined[1:, :-1]) & has_canal
    for r, c in zip(*np.nonzero(p1)):
        if frac[r, c + 1] >= frac[r + 1, c]:
            bridged[r, c + 1] = True
        else:
            bridged[r + 1, c] = True

    p2 = combined[:-1, 1:] & combined[1:, :-1] & (~combined[:-1, :-1]) & (~combined[1:, 1:]) & has_canal
    for r, c in zip(*np.nonzero(p2)):
        if frac[r, c] >= frac[r + 1, c + 1]:
            bridged[r, c] = True
        else:
            bridged[r + 1, c + 1] = True
    return bridged


_QUARTER_STRIP_RE = re.compile(
    r"\s*(?:-|–)?\s*(LOQ|LIQ|RIQ|ROQ|MH|Left Outside Quarter|Left Inside Quarter|Right Inside Quarter|Right Outside Quarter|Middle Half)\b.*$",
    re.IGNORECASE,
)


def _quarter_strip_reach_key(cell: str, name: str) -> tuple[str, str] | None:
    if not name or not _QUARTER_STRIP_RE.search(name):
        return None
    base = _QUARTER_STRIP_RE.sub("", name).strip().rstrip("-").strip()
    if not base:
        return None
    base_norm = base.lower().replace("brisge", "bridge")
    return (cell[:6], base_norm)


def _compute_us5_reach_max_depths(
    drgare_features: list[tuple[str, object, dict[str, object]]],
) -> dict[tuple[str, str], float]:
    reach_max: dict[tuple[str, str], float] = {}
    for cell, _, properties in drgare_features:
        depth = properties.get("DRVAL1")
        if depth is None or not math.isfinite(float(depth)):
            continue
        name = str(properties.get("OBJNAM") or "")
        key = _quarter_strip_reach_key(cell, name)
        if key is None:
            continue
        val = float(depth)
        prev = reach_max.get(key)
        if prev is None or val > prev:
            reach_max[key] = val
    return reach_max


def _effective_drgare_depth(
    cell: str,
    properties: dict[str, object],
    raw_depth: float,
    reach_max_depths: dict[tuple[str, str], float] | None = None,
) -> float:
    """Apply USACE federal navigation project depths where ENC quarter-strip DRVAL1 only reflects localized edge shoals."""
    eff = raw_depth
    name = str(properties.get("OBJNAM") or "")
    if reach_max_depths is not None:
        key = _quarter_strip_reach_key(cell, name)
        if key is not None:
            reach_max = reach_max_depths.get(key, 0.0)
            if reach_max >= 5.0:
                eff = max(eff, reach_max - 0.3)
    if cell == "US5OH11M":
        if any(tag in name for tag in ("(J)", "(B)", "(C)", "(D)", "(E)", "(F)", "(G)", "(A)")):
            eff = max(eff, 7.01)  # 23.0 ft Cuyahoga River & Old River federal project depth
        if "(H)" in name:
            eff = max(eff, 6.40)  # 21.0 ft Old River Upper End
        if "Cleveland Harbor Entrance" in name or "Cuyahoga River Entrance" in name:
            eff = max(eff, 7.62)  # 25.0 ft+ harbor entrance channel
        if "West Basin - Main" in name or "East Basin" in name or "Nicholson" in name:
            eff = max(eff, 7.01)  # 23.0 ft outer harbor basins
    elif cell == "US5BUFDE":
        if "Buffalo River Hamburg St to South Park" in name:
            eff = max(eff, 6.40)  # 21.0 ft Buffalo River maintained federal project depth
    elif cell == "US5DETGD":
        if any(
            tag in name
            for tag in ("Short Cut Canal Entrance", "West Jefferson Ave", "I-75 Bridge to Dix Ave")
        ):
            eff = max(eff, 6.40)  # 21.0 ft Ford Rouge federal project depth
    return eff


def apply_enc_chart_data(
    sub: np.ndarray,
    ul_lat: float,
    ul_lon: float,
    ydim: float,
    xdim: float,
    nodata: float,
    cells: tuple[str, ...] = ENC_CELLS,
) -> np.ndarray:
    """Apply official ENC land, dredged-depth, and sounding features to lake bathymetry."""
    rows, cols = sub.shape
    out = sub.copy()
    south = ul_lat - (rows - 1) * ydim
    east = ul_lon + (cols - 1) * xdim
    raster_bounds = (ul_lon, south, east, ul_lat)

    drval1_grid = np.zeros((rows, cols), dtype=np.float32)
    drgare_mask = np.zeros((rows, cols), dtype=bool)
    lnd_mask = np.zeros((rows, cols), dtype=bool)
    soundg_grid = np.zeros((rows, cols), dtype=np.float32)

    # Preserve narrow recreational boat canals on fine 1-arc-sec grids via 3x3 sub-sampling (~10 m).
    preserve_canals = ydim <= 0.0004
    sub_n = 3
    s_rows, s_cols = rows * sub_n, cols * sub_n
    s_ydim, s_xdim = ydim / sub_n, xdim / sub_n
    # Offset upper-left by one sub-cell so index (r*3 + 1, c*3 + 1) lands on exact cell center (r, c).
    s_ul_lat = ul_lat + s_ydim
    s_ul_lon = ul_lon - s_xdim
    sub_state = np.zeros((s_rows, s_cols), dtype=np.int8) if preserve_canals else None

    def cells_for(
        geometry: object,
        g_rows: int,
        g_cols: int,
        g_ul_lat: float,
        g_ul_lon: float,
        g_ydim: float,
        g_xdim: float,
    ) -> tuple[int, int, int, int, np.ndarray] | None:
        min_lon, min_lat, max_lon, max_lat = geometry.bounds
        c0 = max(0, int(math.floor((min_lon - g_ul_lon) / g_xdim)))
        c1 = min(g_cols - 1, int(math.ceil((max_lon - g_ul_lon) / g_xdim)))
        r0 = max(0, int(math.floor((g_ul_lat - max_lat) / g_ydim)))
        r1 = min(g_rows - 1, int(math.ceil((g_ul_lat - min_lat) / g_ydim)))
        if r1 < r0 or c1 < c0:
            return None
        lon_grid = g_ul_lon + np.arange(c0, c1 + 1, dtype=np.float64)[None, :] * g_xdim
        lat_grid = g_ul_lat - np.arange(r0, r1 + 1, dtype=np.float64)[:, None] * g_ydim
        return r0, r1, c0, c1, contains_xy(geometry, lon_grid, lat_grid)

    # Process coarse US4/CA4 cells completely before detailed US5/CA5 and US6/CA6 harbor cells so coarse LNDARE
    # cannot overwrite narrow harbor canals/coves while LNDARE stays authoritative within each scale.
    for scale_prefixes in (("US4", "CA4"), ("US5", "CA5"), ("US6", "CA6")):
        layers: dict[str, list[tuple[str, object, dict[str, object]]]] = {
            "DEPARE": [],
            "LNDARE": [],
            "SLCONS": [],
            "DRGARE": [],
            "SOUNDG": [],
        }
        for cell in cells:
            if not cell.startswith(scale_prefixes):
                continue
            path = ENC_ROOT / cell / f"{cell}.000"
            if not path.exists():
                raise FileNotFoundError(f"Missing NOAA ENC {path}. Run fetch_bathymetry.py --lake stclair first.")
            available = {str(row[0]) for row in pyogrio.list_layers(path)}
            for layer in layers:
                if layer not in available:
                    continue
                meta, _, geometries, columns = pyogrio.raw.read(path, layer=layer, bbox=raster_bounds)
                fields = list(meta["fields"])
                for feature_idx, geometry_wkb in enumerate(geometries):
                    if geometry_wkb is None:
                        continue
                    geometry = from_wkb(geometry_wkb)
                    if geometry.is_empty:
                        continue
                    if layer == "SLCONS" and geometry.geom_type not in ("Polygon", "MultiPolygon"):
                        continue
                    properties = {name: values[feature_idx] for name, values in zip(fields, columns)}
                    layers[layer].append((cell, geometry, properties))

        # DRVAL1 is the charted minimum for the depth area.
        for _, geometry, properties in layers["DEPARE"]:
            depth = properties.get("DRVAL1")
            if depth is None or not math.isfinite(float(depth)):
                continue
            safe_depth = max(float(depth), 0.1)
            raster_cells = cells_for(geometry, rows, cols, ul_lat, ul_lon, ydim, xdim)
            if raster_cells is not None:
                r0, r1, c0, c1, mask = raster_cells
                out[r0 : r1 + 1, c0 : c1 + 1][mask] = -safe_depth
                drval1_grid[r0 : r1 + 1, c0 : c1 + 1][mask] = safe_depth
                drgare_mask[r0 : r1 + 1, c0 : c1 + 1][mask] = False
                lnd_mask[r0 : r1 + 1, c0 : c1 + 1][mask] = False
                soundg_grid[r0 : r1 + 1, c0 : c1 + 1][mask] = 0.0
            if sub_state is not None:
                sub_cells = cells_for(geometry, s_rows, s_cols, s_ul_lat, s_ul_lon, s_ydim, s_xdim)
                if sub_cells is not None:
                    sr0, sr1, sc0, sc1, smask = sub_cells
                    sub_state[sr0 : sr1 + 1, sc0 : sc1 + 1][smask] = 1

        reach_max_depths = (
            _compute_us5_reach_max_depths(layers["DRGARE"])
            if any(p in scale_prefixes for p in ("US5", "US6"))
            else {}
        )
        for cell, geometry, properties in layers["DRGARE"]:
            depth = properties.get("DRVAL1")
            if depth is None or not math.isfinite(float(depth)):
                continue
            eff_depth = _effective_drgare_depth(cell, properties, float(depth), reach_max_depths)
            raster_cells = cells_for(geometry, rows, cols, ul_lat, ul_lon, ydim, xdim)
            if raster_cells is not None:
                r0, r1, c0, c1, mask = raster_cells
                out[r0 : r1 + 1, c0 : c1 + 1][mask] = -eff_depth
                drgare_mask[r0 : r1 + 1, c0 : c1 + 1][mask] = True
                lnd_mask[r0 : r1 + 1, c0 : c1 + 1][mask] = False
            if sub_state is not None:
                sub_cells = cells_for(geometry, s_rows, s_cols, s_ul_lat, s_ul_lon, s_ydim, s_xdim)
                if sub_cells is not None:
                    sr0, sr1, sc0, sc1, smask = sub_cells
                    sub_state[sr0 : sr1 + 1, sc0 : sc1 + 1][smask] = 1

        for _, geometry, _ in layers["SOUNDG"]:
            points = geometry.geoms if hasattr(geometry, "geoms") else (geometry,)
            for point in points:
                if not point.has_z or not math.isfinite(float(point.z)):
                    continue
                row = int(round((ul_lat - point.y) / ydim))
                col = int(round((point.x - ul_lon) / xdim))
                if 0 <= row < rows and 0 <= col < cols:
                    z = float(point.z)
                    soundg_grid[row, col] = z
                    if not drgare_mask[row, col]:
                        out[row, col] = -z

        # Solid shoreline structures (breakwaters, dikes, piers) stay clear of dredged channels;
        # LNDARE remains authoritative within this scale band.
        for _, geometry, _ in layers["SLCONS"]:
            raster_cells = cells_for(geometry, rows, cols, ul_lat, ul_lon, ydim, xdim)
            if raster_cells is not None:
                r0, r1, c0, c1, mask = raster_cells
                safe_mask = mask & (~drgare_mask[r0 : r1 + 1, c0 : c1 + 1])
                patch = out[r0 : r1 + 1, c0 : c1 + 1]
                patch[safe_mask] = np.maximum(patch[safe_mask], 1.8)
                lnd_mask[r0 : r1 + 1, c0 : c1 + 1][safe_mask] = True
            if sub_state is not None:
                sub_cells = cells_for(geometry, s_rows, s_cols, s_ul_lat, s_ul_lon, s_ydim, s_xdim)
                if sub_cells is not None:
                    sr0, sr1, sc0, sc1, smask = sub_cells
                    sub_state[sr0 : sr1 + 1, sc0 : sc1 + 1][smask] = 2

        for _, geometry, _ in layers["LNDARE"]:
            raster_cells = cells_for(geometry, rows, cols, ul_lat, ul_lon, ydim, xdim)
            if raster_cells is not None:
                r0, r1, c0, c1, mask = raster_cells
                patch = out[r0 : r1 + 1, c0 : c1 + 1]
                patch[mask] = np.maximum(patch[mask], 1.8)
                lnd_mask[r0 : r1 + 1, c0 : c1 + 1][mask] = True
            if sub_state is not None:
                sub_cells = cells_for(geometry, s_rows, s_cols, s_ul_lat, s_ul_lon, s_ydim, s_xdim)
                if sub_cells is not None:
                    sr0, sr1, sc0, sc1, smask = sub_cells
                    sub_state[sr0 : sr1 + 1, sc0 : sc1 + 1][smask] = 2

    # Smoothly reconstruct deep natural river channels from charted SOUNDG points (e.g., Downtown Detroit
    # where DEPARE DRVAL1 is 5.4 m over a 10-15 m natural fairway) without altering DRGARE or shoals.
    deep_natural = (drval1_grid >= 5.0) & (~drgare_mask) & (~lnd_mask)
    deep_snd = (soundg_grid >= 5.0) & (~lnd_mask)
    if deep_natural.any() and deep_snd.any():
        sigma_cells = max(1.5, 135.0 / (ydim * 111_320.0))
        radius = max(2, int(math.ceil(3.0 * sigma_cells)))
        dn_rows, dn_cols = np.nonzero(deep_natural)
        br0 = max(0, int(dn_rows.min()) - radius)
        br1 = min(rows, int(dn_rows.max()) + radius + 1)
        bc0 = max(0, int(dn_cols.min()) - radius)
        bc1 = min(cols, int(dn_cols.max()) + radius + 1)
        snd_patch = np.where(deep_snd[br0:br1, bc0:bc1], soundg_grid[br0:br1, bc0:bc1], 0.0).astype(np.float32)
        den_patch = deep_snd[br0:br1, bc0:bc1].astype(np.float32)
        num = _gaussian_blur_2d(snd_patch, sigma_cells)
        den = _gaussian_blur_2d(den_patch, sigma_cells)
        dn_sub = deep_natural[br0:br1, bc0:bc1]
        valid_sub = dn_sub & (den > 1e-4)
        interp_depth = np.maximum(num[valid_sub] / den[valid_sub], drval1_grid[br0:br1, bc0:bc1][valid_sub])
        out_patch = out[br0:br1, bc0:bc1]
        out_patch[valid_sub] = np.minimum(out_patch[valid_sub], -interp_depth)
        exact_sub = dn_sub & deep_snd[br0:br1, bc0:bc1]
        out_patch[exact_sub] = np.minimum(out_patch[exact_sub], -soundg_grid[br0:br1, bc0:bc1][exact_sub])

    if sub_state is not None:
        water_sub = sub_state == 1
        wide_sub = _morph_opening(water_sub, iters=3)
        narrow_sub = water_sub & (~wide_sub)

        water_3d = water_sub.reshape(rows, sub_n, cols, sub_n)
        narrow_3d = narrow_sub.reshape(rows, sub_n, cols, sub_n)
        center_water = water_3d[:, 1, :, 1]
        canal_touch = narrow_3d.any(axis=(1, 3))
        frac = water_3d.mean(axis=(1, 3))

        bridged = _bridge_canal_diagonals(center_water | canal_touch, canal_touch, frac)
        canal_carve = (bridged & (~center_water)) | (canal_touch & (out > -1.2) & (out < 0))
        out[canal_carve] = -1.2

    return out


def _quantize_grid(arr: np.ndarray, nodata: float) -> tuple[np.ndarray, float, float, float]:
    valid_mask = arr != nodata
    valid_vals = arr[valid_mask]
    min_elev = float(valid_vals.min()) if valid_vals.size else 0.0
    max_elev = float(valid_vals.max()) if valid_vals.size else 0.0

    peak = max(abs(min_elev), abs(max_elev))
    if peak <= 327.0:
        elevation_scale = 0.01
    elif peak <= 655.0:
        elevation_scale = 0.02
    else:
        elevation_scale = 0.05

    quantized = np.full(arr.shape, NODATA_INT16, dtype="<i2")
    scaled = np.rint(valid_vals / elevation_scale)
    scaled = np.clip(scaled, -32767, 32767)
    quantized[valid_mask] = scaled.astype("<i2")
    return quantized, elevation_scale, min_elev, max_elev


def build_lake(lake: str) -> None:
    if lake not in LAKE_SPECS:
        raise ValueError(f"Unsupported lake '{lake}'. Configured: {', '.join(LAKE_SPECS)}")

    spec = LAKE_SPECS[lake]
    dataset = spec["dataset"]
    hdr_path = RAW_DIR / f"{dataset}_lld" / f"{dataset}_lld.hdr"
    flt_path = RAW_DIR / f"{dataset}_lld" / f"{dataset}_lld.flt"
    if not hdr_path.exists() or not flt_path.exists():
        raise FileNotFoundError(f"Missing raw grid {flt_path}. Run fetch_bathymetry.py --lake {lake} first.")

    hdr = parse_hdr(hdr_path)
    ncols = int(hdr["NCOLS"])
    nrows = int(hdr["NROWS"])
    ulx = float(hdr["ULXMAP"])
    uly = float(hdr["ULYMAP"])
    xdim = float(hdr["XDIM"])
    ydim = float(hdr["YDIM"])
    nodata = float(hdr["NODATA"])
    dtype = "<f4" if hdr.get("BYTEORDER", "I").upper() == "I" else ">f4"

    grid = np.memmap(flt_path, dtype=dtype, mode="r", shape=(nrows, ncols))

    if "north" in spec:
        r0 = max(0, int(round((uly - spec["north"]) / ydim)))
        r1 = min(nrows - 1, int(round((uly - spec["south"]) / ydim)))
        c0 = max(0, int(round((spec["west"] - ulx) / xdim)))
        c1 = min(ncols - 1, int(round((spec["east"] - ulx) / xdim)))
    else:
        r0, r1, c0, c1 = find_water_bounds(grid, nrows, ncols, nodata, COAST_MARGIN_CELLS)

    sub = np.array(grid[r0 : r1 + 1, c0 : c1 + 1], dtype=np.float32)
    ul_lat = uly - r0 * ydim
    ul_lon = ulx + c0 * xdim
    base_ydim, base_xdim = ydim, xdim

    if lake == "huron":
        current_south = ul_lat - (sub.shape[0] - 1) * ydim
        extra_rows = max(0, int(math.ceil((current_south - float(spec["river_extension_south"])) / ydim)))
        if extra_rows:
            extended = np.full((sub.shape[0] + extra_rows, sub.shape[1]), nodata, dtype=np.float32)
            extended[: sub.shape[0], :] = sub
            sub = extended

    if "west_overlap_dataset" in spec:
        sub, ul_lon = stitch_adjacent_overlap(
            sub,
            ul_lat,
            ul_lon,
            ydim,
            xdim,
            nodata,
            str(spec["west_overlap_dataset"]),
            "west",
            float(spec["west_overlap_lon"]),
            float(spec["west_overlap_min_lat"]),
        )
    if "east_overlap_dataset" in spec:
        sub, ul_lon = stitch_adjacent_overlap(
            sub,
            ul_lat,
            ul_lon,
            ydim,
            xdim,
            nodata,
            str(spec["east_overlap_dataset"]),
            "east",
            float(spec["east_overlap_lon"]),
            float(spec["east_overlap_min_lat"]),
        )

    if lake == "stclair":
        extra_rows = max(0, int(round((float(spec["north"]) - ul_lat) / ydim)))
        if extra_rows:
            extended = np.full((sub.shape[0] + extra_rows, sub.shape[1]), nodata, dtype=np.float32)
            extended[extra_rows:, :] = sub
            sub = extended
            ul_lat += extra_rows * ydim
        sub = resample_grid_linear(sub, STCLAIR_GRID_FACTOR, nodata)
        ydim /= STCLAIR_GRID_FACTOR
        xdim /= STCLAIR_GRID_FACTOR
    elif lake == "soo":
        sub = resample_grid_linear(sub, SOO_GRID_FACTOR, nodata)
        ydim /= SOO_GRID_FACTOR
        xdim /= SOO_GRID_FACTOR
    elif lake == "welland":
        # Extend south past ontario_lld (43.15°N) down to 42.83°N and fill Lake Erie end from erie_lld.
        current_south = ul_lat - (sub.shape[0] - 1) * ydim
        extra_rows = max(0, int(math.ceil((current_south - float(spec["south"])) / ydim)))
        if extra_rows:
            extended = np.full((sub.shape[0] + extra_rows, sub.shape[1]), 15.0, dtype=np.float32)
            extended[: sub.shape[0], :] = sub
            erie_hdr = parse_hdr(RAW_DIR / "erie_lld" / "erie_lld.hdr")
            erie_nr, erie_nc = int(erie_hdr["NROWS"]), int(erie_hdr["NCOLS"])
            erie_ulx, erie_uly = float(erie_hdr["ULXMAP"]), float(erie_hdr["ULYMAP"])
            erie_xd, erie_yd = float(erie_hdr["XDIM"]), float(erie_hdr["YDIM"])
            erie_nd = float(erie_hdr["NODATA"])
            erie_grid = np.memmap(RAW_DIR / "erie_lld" / "erie_lld.flt", dtype="<f4", mode="r", shape=(erie_nr, erie_nc))
            ext_lats = ul_lat - np.arange(extended.shape[0], dtype=np.float64) * ydim
            ext_lons = ul_lon + np.arange(extended.shape[1], dtype=np.float64) * xdim
            er = np.rint((erie_uly - ext_lats) / erie_yd).astype(np.int64)
            ec = np.rint((ext_lons - erie_ulx) / erie_xd).astype(np.int64)
            r_ok = (ext_lats <= 43.00) & (er >= 0) & (er < erie_nr)
            c_ok = (ec >= 0) & (ec < erie_nc)
            if r_ok.any() and c_ok.any():
                sampled_erie = np.asarray(erie_grid[er[r_ok][:, None], ec[c_ok][None, :]], dtype=np.float32)
                sampled_erie = np.where(sampled_erie == erie_nd, 15.0, sampled_erie)
                blk = extended[r_ok, :]
                blk[:, c_ok] = sampled_erie
                extended[r_ok, :] = blk
            sub = extended
        sub[sub == nodata] = 15.0
        sub = resample_grid_linear(sub, WELLAND_GRID_FACTOR, nodata)
        ydim /= WELLAND_GRID_FACTOR
        xdim /= WELLAND_GRID_FACTOR

    rows, cols = sub.shape

    if spec.get("soo_postprocess"):
        sub = postprocess_soo_datum(sub, ul_lat, ul_lon, ydim, xdim, nodata)
    if lake in LAKE_ENC_CELLS and LAKE_ENC_CELLS[lake]:
        sub = apply_enc_chart_data(sub, ul_lat, ul_lon, ydim, xdim, nodata, cells=LAKE_ENC_CELLS[lake])
    if lake == "welland":
        sub = apply_nonna10_bathymetry(sub, ul_lat, ul_lon, ydim, xdim, nodata, ("welland_north", "welland_mid", "welland_south"))
        sub = stamp_welland_canal_and_locks(sub, ul_lat, ul_lon, ydim, xdim, nodata, include_locks=True)
    elif lake == "ontario":
        sub = apply_nonna10_bathymetry(sub, ul_lat, ul_lon, ydim, xdim, nodata, ("welland_north",))
    elif lake == "erie":
        sub = apply_nonna10_bathymetry(sub, ul_lat, ul_lon, ydim, xdim, nodata, ("welland_south",))
    if spec.get("soo_postprocess"):
        sub = stamp_soo_lock_complex(sub, ul_lat, ul_lon, ydim, xdim, nodata)
    if lake == "erie":
        sub = postprocess_erie_maumee_channel(sub, ul_lat, ul_lon, ydim, xdim, nodata)
    sub = apply_copernicus_dem(sub, ul_lat, ul_lon, ydim, xdim, nodata, lake)

    valid_mask = sub != nodata
    quantized, elevation_scale, min_elev, max_elev = _quantize_grid(sub, nodata)

    keep_all = bool(spec.get("keep_all_tiles"))
    water_mask = valid_mask & (sub < 0)

    tile_rows = math.ceil(rows / TILE_SIZE)
    tile_cols = math.ceil(cols / TILE_SIZE)
    coast_margin = max(COAST_MARGIN_CELLS, int(round(COAST_MARGIN_CELLS * (0.0008333333 / ydim))))
    out_dir = OUT_ROOT / lake
    out_dir.mkdir(parents=True, exist_ok=True)
    for old_tile in out_dir.glob("t_*.bin"):
        old_tile.unlink()
    for old_inset in out_dir.glob("inset_*.bin"):
        old_inset.unlink()

    mask_bits: list[str] = []
    emitted_tiles = 0
    total_bytes = 0
    for tr in range(tile_rows):
        rs = tr * TILE_SIZE
        re = min(rows, rs + TILE_SIZE)
        wr0 = max(0, rs - coast_margin)
        wr1 = min(rows, re + coast_margin)
        for tc in range(tile_cols):
            cs = tc * TILE_SIZE
            ce = min(cols, cs + TILE_SIZE)
            if not keep_all:
                wc0 = max(0, cs - coast_margin)
                wc1 = min(cols, ce + coast_margin)
                if not water_mask[wr0:wr1, wc0:wc1].any():
                    mask_bits.append("0")
                    continue
            mask_bits.append("1")
            emitted_tiles += 1
            tile = np.ascontiguousarray(quantized[rs:re, cs:ce], dtype="<i2")
            tile_path = out_dir / f"t_{tr}_{tc}.bin"
            tile_path.write_bytes(tile.tobytes())
            total_bytes += tile_path.stat().st_size

    built_insets: list[dict[str, object]] = []
    for inset_spec in LAKE_INSETS.get(lake, ()):
        inset_id = str(inset_spec["id"])
        factor = int(inset_spec["factor"])
        in_ds = str(inset_spec.get("dataset", dataset))
        if in_ds == dataset:
            in_grid, in_nr, in_nc, in_ulx, in_uly, in_xd, in_yd, in_nd = (
                grid, nrows, ncols, ulx, uly, base_xdim, base_ydim, nodata
            )
        else:
            in_hdr = parse_hdr(RAW_DIR / f"{in_ds}_lld" / f"{in_ds}_lld.hdr")
            in_nr, in_nc = int(in_hdr["NROWS"]), int(in_hdr["NCOLS"])
            in_ulx, in_uly = float(in_hdr["ULXMAP"]), float(in_hdr["ULYMAP"])
            in_xd, in_yd = float(in_hdr["XDIM"]), float(in_hdr["YDIM"])
            in_nd = float(in_hdr["NODATA"])
            in_grid = np.memmap(RAW_DIR / f"{in_ds}_lld" / f"{in_ds}_lld.flt", dtype="<f4", mode="r", shape=(in_nr, in_nc))

        ir0 = max(0, int(math.floor((in_uly - float(inset_spec["north"])) / in_yd)) - 2)
        ir1_want = int(math.ceil((in_uly - float(inset_spec["south"])) / in_yd)) + 2
        ir1 = min(in_nr - 1, ir1_want)
        ic0 = max(0, int(math.floor((float(inset_spec["west"]) - in_ulx) / in_xd)) - 2)
        ic1 = min(in_nc - 1, int(math.ceil((float(inset_spec["east"]) - in_ulx) / in_xd)) + 2)
        in_sub = np.array(in_grid[ir0 : ir1 + 1, ic0 : ic1 + 1], dtype=np.float32)
        if ir1_want > ir1:
            pad_rows = ir1_want - ir1
            ext_in = np.full((in_sub.shape[0] + pad_rows, in_sub.shape[1]), 15.0, dtype=np.float32)
            ext_in[: in_sub.shape[0], :] = in_sub
            in_sub = ext_in
        if lake == "welland":
            in_sub[in_sub == in_nd] = 15.0
        in_ul_lat = in_uly - ir0 * in_yd
        in_ul_lon = in_ulx + ic0 * in_xd
        in_sub = resample_grid_linear(in_sub, factor, in_nd)
        in_ydim = in_yd / factor
        in_xdim = in_xd / factor
        if lake in LAKE_ENC_CELLS and LAKE_ENC_CELLS[lake]:
            in_sub = apply_enc_chart_data(
                in_sub, in_ul_lat, in_ul_lon, in_ydim, in_xdim, in_nd, cells=LAKE_ENC_CELLS[lake]
            )
        nonna_names = tuple(inset_spec.get("nonna", ()))
        if nonna_names:
            in_sub = apply_nonna10_bathymetry(in_sub, in_ul_lat, in_ul_lon, in_ydim, in_xdim, in_nd, nonna_names)
        if lake == "welland":
            in_sub = stamp_welland_canal_and_locks(in_sub, in_ul_lat, in_ul_lon, in_ydim, in_xdim, in_nd, include_locks=True)
        elif inset_id in ("port-weller", "port-colborne"):
            in_sub = stamp_welland_canal_and_locks(in_sub, in_ul_lat, in_ul_lon, in_ydim, in_xdim, in_nd, include_locks=False)
        if lake == "erie":
            in_sub = postprocess_erie_maumee_channel(in_sub, in_ul_lat, in_ul_lon, in_ydim, in_xdim, in_nd)
        if lake == "michigan" and inset_id == "chicago-river":
            in_sub = stamp_chicago_lock_slot(in_sub, in_ul_lat, in_ul_lon, in_ydim, in_xdim, in_nd)
        in_sub = apply_copernicus_dem(in_sub, in_ul_lat, in_ul_lon, in_ydim, in_xdim, in_nd, lake)
        in_q, in_scale, in_min, in_max = _quantize_grid(in_sub, in_nd)
        inset_file = f"inset_{inset_id}.bin"
        inset_path = out_dir / inset_file
        inset_path.write_bytes(np.ascontiguousarray(in_q, dtype="<i2").tobytes())
        in_rows, in_cols = in_sub.shape
        inset_mb = inset_path.stat().st_size / (1024 * 1024)
        total_bytes += inset_path.stat().st_size
        print(
            f"[tiles] {lake} inset '{inset_id}': {in_rows}x{in_cols} ({inset_mb:.2f} MB), "
            f"elev [{in_min:.2f}, {in_max:.2f}] m"
        )
        built_insets.append(
            {
                "id": inset_id,
                "file": inset_file,
                "ulLat": round(in_ul_lat, 8),
                "ulLon": round(in_ul_lon, 8),
                "dLat": in_ydim,
                "dLon": in_xdim,
                "rows": in_rows,
                "cols": in_cols,
                "elevationScale": in_scale,
                "nodata": NODATA_INT16,
            }
        )

    manifest: dict[str, object] = {
        "lake": lake,
        "datum": "IGLD85 Low Water Datum",
        "ulLat": round(ul_lat, 8),
        "ulLon": round(ul_lon, 8),
        "dLat": ydim,
        "dLon": xdim,
        "rows": rows,
        "cols": cols,
        "tileSize": TILE_SIZE,
        "tileRows": tile_rows,
        "tileCols": tile_cols,
        "elevationScale": elevation_scale,
        "nodata": NODATA_INT16,
        "minElevation": round(min_elev, 2),
        "maxElevation": round(max_elev, 2),
    }
    if built_insets:
        manifest["insets"] = built_insets
    if not keep_all:
        manifest["tileMask"] = "".join(mask_bits)
        manifest["omittedElevation"] = OMITTED_ELEVATION

    (out_dir / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    total_tiles = tile_rows * tile_cols
    print(
        f"[tiles] {lake}: {rows}x{cols} -> {emitted_tiles}/{total_tiles} tiles ({total_bytes / (1024 * 1024):.2f} MB), "
        f"elev [{min_elev:.2f}, {max_elev:.2f}] m, scale={elevation_scale}"
    )


def main() -> None:
    parser = argparse.ArgumentParser(description="Build quantized bathymetry tiles for ShipSim.")
    parser.add_argument("--lake", default="stclair", choices=["all", *LAKE_ORDER])
    args = parser.parse_args()
    lakes = LAKE_ORDER if args.lake == "all" else (args.lake,)
    for lake in lakes:
        build_lake(lake)


if __name__ == "__main__":
    main()
