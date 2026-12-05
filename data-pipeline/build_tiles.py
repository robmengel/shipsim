"""Clip, quantize (int16), and tile NOAA bathymetry grids into public/data/bathymetry/."""

from __future__ import annotations

import argparse
import json
import math
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
RAW_DIR = Path(__file__).resolve().parent / "raw"
OUT_ROOT = ROOT / "public" / "data" / "bathymetry"

LAKE_ORDER = ("stclair", "soo", "erie", "huron", "michigan", "superior", "ontario")
LAKE_SPECS: dict[str, dict] = {
    "stclair": {
        "dataset": "erie",
        "north": 42.70,
        "south": 42.28,
        "west": -83.06,
        "east": -82.38,
        "keep_all_tiles": True,
    },
    "soo": {
        "dataset": "superior",
        "north": 46.56,
        "south": 46.42,
        "west": -84.50,
        "east": -84.24,
        "keep_all_tiles": True,
        "soo_postprocess": True,
    },
    "erie": {"dataset": "erie"},
    "huron": {"dataset": "huron"},
    "michigan": {"dataset": "michigan"},
    "superior": {"dataset": "superior"},
    "ontario": {"dataset": "ontario"},
}

TILE_SIZE = 256
NODATA_INT16 = -32768
COAST_MARGIN_CELLS = 48  # ~4 km coastal land buffer around water
OMITTED_ELEVATION = 15.0


def parse_hdr(path: Path) -> dict[str, str]:
    hdr: dict[str, str] = {}
    for line in path.read_text(encoding="utf-8").splitlines():
        parts = line.strip().split()
        if len(parts) >= 2:
            hdr[parts[0].upper()] = parts[1]
    return hdr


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

    # Lower St. Marys (east of spillway/locks): offset NOAA Superior datum (+6.40 m) into lower pool.
    lower_water = valid & (out < 0) & (s >= 0)
    out[lower_water] = np.minimum(out[lower_water] + 6.40, -0.5)

    # Carve/deepen West Approach Canal (-4200 <= s <= 0, centered on locks).
    td = np.abs(t - 20.0)
    w_west = np.clip((195.0 - td) / 90.0, 0.0, 1.0) * ((s >= -4200.0) & (s <= 0.0) & valid)
    out = np.where(w_west > 0.05, np.minimum(out, -9.5 * w_west + (1.0 - w_west) * out), out)

    # Carve/deepen East Approach Canal (0 <= s <= 3500).
    w_east = np.clip((195.0 - td) / 90.0, 0.0, 1.0) * ((s > 0.0) & (s <= 3500.0) & valid)
    out = np.where(w_east > 0.05, np.minimum(out, -9.2 * w_east + (1.0 - w_east) * out), out)

    # Engineered concrete lock slot floor (-250 <= s <= 250, -45 <= t <= 95).
    lock_slot = valid & (s >= -250.0) & (s <= 250.0) & (t >= -45.0) & (t <= 95.0)
    out[lock_slot] = -9.75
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
    rows, cols = sub.shape
    ul_lat = uly - r0 * ydim
    ul_lon = ulx + c0 * xdim

    if spec.get("soo_postprocess"):
        sub = postprocess_soo_grid(sub, ul_lat, ul_lon, ydim, xdim, nodata)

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
