"""Clip, quantize (int16), and tile NOAA bathymetry grids into public/data/bathymetry/."""

from __future__ import annotations

import argparse
import json
import math
from pathlib import Path

import numpy as np
import pyogrio
from shapely import contains_xy, from_wkb

from enc_config import ENC_CELLS, ENC_ROOT

ROOT = Path(__file__).resolve().parent.parent
RAW_DIR = Path(__file__).resolve().parent / "raw"
OUT_ROOT = ROOT / "public" / "data" / "bathymetry"

LAKE_ORDER = ("stclair", "soo", "erie", "huron", "michigan", "superior", "ontario")
LAKE_SPECS: dict[str, dict] = {
    "stclair": {
        "dataset": "erie",
        "north": 43.20,
        "south": 42.26,
        "west": -83.10,
        "east": -82.38,
        "keep_all_tiles": True,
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


def apply_enc_chart_data(
    sub: np.ndarray,
    ul_lat: float,
    ul_lon: float,
    ydim: float,
    xdim: float,
    nodata: float,
) -> np.ndarray:
    """Apply official ENC land, dredged-depth, and sounding features to St. Clair tiles."""
    rows, cols = sub.shape
    out = sub.copy()
    south = ul_lat - (rows - 1) * ydim
    east = ul_lon + (cols - 1) * xdim
    raster_bounds = (ul_lon, south, east, ul_lat)
    layers: dict[str, list[tuple[str, object, dict[str, object]]]] = {
        "DEPARE": [],
        "LNDARE": [],
        "DRGARE": [],
        "SOUNDG": [],
    }

    for cell in ENC_CELLS:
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
                properties = {name: values[feature_idx] for name, values in zip(fields, columns)}
                layers[layer].append((cell, geometry, properties))

    def cells_for(geometry: object) -> tuple[int, int, int, int, np.ndarray] | None:
        min_lon, min_lat, max_lon, max_lat = geometry.bounds
        c0 = max(0, int(math.floor((min_lon - ul_lon) / xdim)))
        c1 = min(cols - 1, int(math.ceil((max_lon - ul_lon) / xdim)))
        r0 = max(0, int(math.floor((ul_lat - max_lat) / ydim)))
        r1 = min(rows - 1, int(math.ceil((ul_lat - min_lat) / ydim)))
        if r1 < r0 or c1 < c0:
            return None
        lon_grid = ul_lon + np.arange(c0, c1 + 1, dtype=np.float64)[None, :] * xdim
        lat_grid = ul_lat - np.arange(r0, r1 + 1, dtype=np.float64)[:, None] * ydim
        return r0, r1, c0, c1, contains_xy(geometry, lon_grid, lat_grid)

    # DRVAL1 is the charted minimum for the depth area; later US5 cells override general cells.
    for _, geometry, properties in layers["DEPARE"]:
        depth = properties.get("DRVAL1")
        if depth is None or not math.isfinite(float(depth)):
            continue
        raster_cells = cells_for(geometry)
        if raster_cells is None:
            continue
        r0, r1, c0, c1, mask = raster_cells
        patch = out[r0 : r1 + 1, c0 : c1 + 1]
        patch[mask] = -max(float(depth), 0.1)

    for _, geometry, properties in layers["DRGARE"]:
        depth = properties.get("DRVAL1")
        if depth is None or not math.isfinite(float(depth)):
            continue
        raster_cells = cells_for(geometry)
        if raster_cells is None:
            continue
        r0, r1, c0, c1, mask = raster_cells
        patch = out[r0 : r1 + 1, c0 : c1 + 1]
        patch[mask] = -float(depth)

    for _, geometry, _ in layers["SOUNDG"]:
        points = geometry.geoms if hasattr(geometry, "geoms") else (geometry,)
        for point in points:
            if not point.has_z or not math.isfinite(float(point.z)):
                continue
            row = int(round((ul_lat - point.y) / ydim))
            col = int(round((point.x - ul_lon) / xdim))
            if 0 <= row < rows and 0 <= col < cols:
                out[row, col] = -float(point.z)

    # Land is authoritative over generalized depths, dredged polygons, and soundings.
    for _, geometry, _ in layers["LNDARE"]:
        raster_cells = cells_for(geometry)
        if raster_cells is None:
            continue
        r0, r1, c0, c1, mask = raster_cells
        patch = out[r0 : r1 + 1, c0 : c1 + 1]
        patch[mask] = np.maximum(patch[mask], 1.8)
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
    if lake in ("stclair", "huron"):
        sub = apply_enc_chart_data(sub, ul_lat, ul_lon, ydim, xdim, nodata)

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
        wr0 = max(0, rs - COAST_MARGIN_CELLS)
        wr1 = min(rows, re + COAST_MARGIN_CELLS)
        for tc in range(tile_cols):
            cs = tc * TILE_SIZE
            ce = min(cols, cs + TILE_SIZE)
            if not keep_all:
                wc0 = max(0, cs - COAST_MARGIN_CELLS)
                wc1 = min(cols, ce + COAST_MARGIN_CELLS)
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
