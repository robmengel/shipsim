"""Clip, quantize (int16), and tile NOAA bathymetry grids into public/data/bathymetry/."""

from __future__ import annotations

import argparse
import json
import math
from pathlib import Path

import numpy as np
import pyogrio
import rasterio
from shapely import contains_xy, from_wkb

from enc_config import ENC_CELLS, ENC_ROOT, LAKE_ENC_CELLS
from fetch_dem import DEM_RAW_DIR, dem_tile_name, required_dem_tiles_for_bounds

ROOT = Path(__file__).resolve().parent.parent
RAW_DIR = Path(__file__).resolve().parent / "raw"
OUT_ROOT = ROOT / "public" / "data" / "bathymetry"

LAKE_ORDER = ("stclair", "soo", "erie", "huron", "michigan", "superior", "ontario")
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
    "huron": {"dataset": "huron", "river_extension_south": 42.26},
    "michigan": {"dataset": "michigan"},
    "superior": {"dataset": "superior"},
    "ontario": {"dataset": "ontario"},
}

TILE_SIZE = 256
STCLAIR_GRID_FACTOR = 3  # Resample 3-arc-second NOAA data to 1-arc-second ENC raster spacing.
NODATA_INT16 = -32768
COAST_MARGIN_CELLS = 48  # ~4 km coastal land buffer around water
OMITTED_ELEVATION = 15.0

# Upbound (East -> West) St. Marys River / Soo Locks shipping channel waypoints
SOO_EAST_CHANNEL_WAYPOINTS: list[tuple[float, float]] = [
    (46.4080, -84.2430),
    (46.4250, -84.2500),
    (46.4380, -84.2600),
    (46.4500, -84.2715),
    (46.4600, -84.2800),
    (46.4680, -84.2890),
    (46.4750, -84.2935),
    (46.4820, -84.2980),
    (46.4890, -84.3035),
    (46.4945, -84.3110),
    (46.4995, -84.3220),
    (46.5017, -84.3350),
]
SOO_WEST_CHANNEL_WAYPOINTS: list[tuple[float, float]] = [
    (46.5035, -84.3625),
    (46.5031, -84.3695),
    (46.5012, -84.3800),
    (46.4985, -84.3930),
    (46.4958, -84.4060),
    (46.4938, -84.4200),
    (46.4875, -84.4350),
    (46.4792, -84.4500),
    (46.4700, -84.4640),
    (46.4620, -84.4740),
    (46.4578, -84.4880),
    (46.4545, -84.5060),
    (46.4520, -84.5280),
    (46.4555, -84.5550),
    (46.4680, -84.5820),
    (46.4920, -84.6060),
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


def postprocess_soo_grid(
    sub: np.ndarray,
    ul_lat: float,
    ul_lon: float,
    ydim: float,
    xdim: float,
    nodata: float,
) -> np.ndarray:
    """Datum-correct the Lower St. Marys River (+6.40 m relative to Superior datum)
    and carve engineered approach canals / lock slot for Sault Ste. Marie."""
    rows, cols = sub.shape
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

    out = sub.copy()
    valid = out != nodata

    # 1. Lower St. Marys (east of spillway/locks, s >= 0): shift ALL valid cells (+6.40 m) from
    # Lake Superior datum into Lower St. Marys datum without clamping below 0, naturally
    # restoring downtown Sault Ste. Marie (MI/ON) and Whitefish Island as dry land.
    east_valid = valid & (s >= 0.0)
    out[east_valid] = out[east_valid] + 6.40

    # 2. Carve navigable West & East Ship Approach Canals sized strictly for the lock approaches,
    # meeting the curved Upper & Lower St. Marys River channels beyond the guide piers.
    outer_w = np.clip((np.abs(s) - 650.0) / 500.0, 0.0, 1.0)
    west_t_min = -68.0 - 52.0 * outer_w
    west_t_max = 82.0 + 18.0 * outer_w
    w_west = valid & (s >= -1250.0) & (s <= 0.0) & (t >= west_t_min) & (t <= west_t_max)
    out[w_west] = np.minimum(out[w_west], -9.5)

    east_t_min = -68.0 - 42.0 * outer_w
    east_t_max = 82.0 + 38.0 * outer_w
    w_east = valid & (s > 0.0) & (s <= 1150.0) & (t >= east_t_min) & (t <= east_t_max)
    out[w_east] = np.minimum(out[w_east], -9.2)

    # Carve full Seaway-depth Upper & Lower St. Marys River shipping channels
    carve_channel_polyline(
        out,
        valid,
        east,
        north,
        SOO_WEST_CHANNEL_WAYPOINTS,
        half_width_m=145.0,
        shoulder_m=95.0,
        target_depth_m=9.6,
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
        SOO_EAST_CHANNEL_WAYPOINTS,
        half_width_m=115.0,
        shoulder_m=85.0,
        target_depth_m=9.4,
        lat0=lat0,
        lon0=lon0,
        cos_lat0=cos_lat0,
    )

    # 3. Engineered lock chambers & sill slot (-210 <= s <= 210, -24 <= t <= +74).
    lock_slot = valid & (s >= -210.0) & (s <= 210.0) & (t >= -24.0) & (t <= 74.0)
    out[lock_slot] = -9.75

    # 4. Reinforce coarse 93m NOAA land banks bordering both sides of the Soo Locks:
    # Michigan South Bank (t >= 95 in 93m grid -> covered up to t=74 by 3D Soo Locks Park seawall/embankment)
    mi_blend = np.clip((s - (-1250.0)) / 200.0, 0.0, 1.0) * np.clip((880.0 - s) / 200.0, 0.0, 1.0)
    mi_bank = valid & (t >= 95.0) & (t <= 950.0) & (mi_blend > 0.05)
    out[mi_bank] = np.maximum(out[mi_bank], 5.0 * mi_blend[mi_bank] + (1.0 - mi_blend[mi_bank]) * out[mi_bank])

    # North Lock Island (USACE headland flush behind Poe North Wall & flared wing walls;
    # coarse grid land edge at -42m is bridged cleanly to t=-22m by 3D island embankment)
    wing_t_limit = -42.0 - 0.25 * np.maximum(np.abs(s) - 195.0, 0.0)
    north_island = valid & (s >= -320.0) & (s <= 320.0) & (t >= -155.0) & (t <= wing_t_limit)
    out[north_island] = np.maximum(out[north_island], 2.8)

    # Whitefish Island across St. Marys Rapids
    whitefish = valid & (s >= -350.0) & (s <= 330.0) & (t >= -395.0) & (t <= -235.0)
    out[whitefish] = np.maximum(out[whitefish], 4.2)

    # Ontario North Bank (Sault Ste. Marie, ON)
    ontario_bank = valid & (s >= -1100.0) & (s <= 1500.0) & (t <= -465.0)
    out[ontario_bank] = np.maximum(out[ontario_bank], 5.0)

    # Keep St. Marys Rapids channel open water between North Lock Island and Whitefish Island
    rapids = valid & (s >= -450.0) & (s <= 450.0) & (t >= -232.0) & (t <= -148.0)
    out[rapids] = np.minimum(out[rapids], -2.5)

    # Re-stamp lock slot cleanly so no adjacent bank reinforcement leaks into chambers
    out[lock_slot] = -9.75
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
    return out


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

    # Process coarse US4 cells completely before detailed US5 harbor cells so US4 LNDARE
    # cannot overwrite narrow US5 canals/coves while LNDARE stays authoritative within each scale.
    for scale_prefix in ("US4", "US5"):
        layers: dict[str, list[tuple[object, dict[str, object]]]] = {
            "DEPARE": [],
            "LNDARE": [],
            "SLCONS": [],
            "DRGARE": [],
            "SOUNDG": [],
        }
        for cell in cells:
            if not cell.startswith(scale_prefix):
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
                    layers[layer].append((geometry, properties))

        # DRVAL1 is the charted minimum for the depth area.
        for geometry, properties in layers["DEPARE"]:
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

        for geometry, properties in layers["DRGARE"]:
            depth = properties.get("DRVAL1")
            if depth is None or not math.isfinite(float(depth)):
                continue
            raster_cells = cells_for(geometry, rows, cols, ul_lat, ul_lon, ydim, xdim)
            if raster_cells is not None:
                r0, r1, c0, c1, mask = raster_cells
                out[r0 : r1 + 1, c0 : c1 + 1][mask] = -float(depth)
                drgare_mask[r0 : r1 + 1, c0 : c1 + 1][mask] = True
                lnd_mask[r0 : r1 + 1, c0 : c1 + 1][mask] = False
            if sub_state is not None:
                sub_cells = cells_for(geometry, s_rows, s_cols, s_ul_lat, s_ul_lon, s_ydim, s_xdim)
                if sub_cells is not None:
                    sr0, sr1, sc0, sc1, smask = sub_cells
                    sub_state[sr0 : sr1 + 1, sc0 : sc1 + 1][smask] = 1

        for geometry, _ in layers["SOUNDG"]:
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
        for geometry, _ in layers["SLCONS"]:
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

        for geometry, _ in layers["LNDARE"]:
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

    if lake == "huron":
        current_south = ul_lat - (sub.shape[0] - 1) * ydim
        extra_rows = max(0, int(math.ceil((current_south - float(spec["river_extension_south"])) / ydim)))
        if extra_rows:
            extended = np.full((sub.shape[0] + extra_rows, sub.shape[1]), nodata, dtype=np.float32)
            extended[: sub.shape[0], :] = sub
            sub = extended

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

    rows, cols = sub.shape

    if spec.get("soo_postprocess"):
        sub = postprocess_soo_grid(sub, ul_lat, ul_lon, ydim, xdim, nodata)
    if lake in LAKE_ENC_CELLS:
        sub = apply_enc_chart_data(sub, ul_lat, ul_lon, ydim, xdim, nodata, cells=LAKE_ENC_CELLS[lake])
    if lake == "erie":
        sub = postprocess_erie_maumee_channel(sub, ul_lat, ul_lon, ydim, xdim, nodata)
    sub = apply_copernicus_dem(sub, ul_lat, ul_lon, ydim, xdim, nodata, lake)

    valid_mask = sub != nodata
    valid_vals = sub[valid_mask]
    min_elev = float(valid_vals.min()) if valid_vals.size else 0.0
    max_elev = float(valid_vals.max()) if valid_vals.size else 0.0

    peak = max(abs(min_elev), abs(max_elev))
    if peak <= 327.0:
        elevation_scale = 0.01
    elif peak <= 655.0:
        elevation_scale = 0.02
    else:
        elevation_scale = 0.05

    quantized = np.full(sub.shape, NODATA_INT16, dtype="<i2")
    scaled = np.rint(valid_vals / elevation_scale)
    scaled = np.clip(scaled, -32767, 32767)
    quantized[valid_mask] = scaled.astype("<i2")

    keep_all = bool(spec.get("keep_all_tiles"))
    water_mask = valid_mask & (sub < 0)

    tile_rows = math.ceil(rows / TILE_SIZE)
    tile_cols = math.ceil(cols / TILE_SIZE)
    coast_margin = max(COAST_MARGIN_CELLS, int(round(COAST_MARGIN_CELLS * (0.0008333333 / ydim))))
    out_dir = OUT_ROOT / lake
    out_dir.mkdir(parents=True, exist_ok=True)
    for old_tile in out_dir.glob("t_*.bin"):
        old_tile.unlink()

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
