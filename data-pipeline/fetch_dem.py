"""Download Copernicus GLO-30 1-arcsecond GeoTIFF tiles covering the Great Lakes shorelines."""

from __future__ import annotations

import argparse
import json
import math
import subprocess
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DEM_RAW_DIR = Path(__file__).resolve().parent / "raw" / "dem"
BATHY_ROOT = ROOT / "public" / "data" / "bathymetry"
RAW_DIR = Path(__file__).resolve().parent / "raw"

ALL_LAKES = ("stclair", "soo", "erie", "huron", "michigan", "superior", "ontario", "welland")
FALLBACK_BOUNDS: dict[str, tuple[float, float, float, float]] = {
    "stclair": (41.90, 43.20, -83.24, -82.38),
    "soo": (46.40, 46.56, -84.64, -84.22),
    "erie": (41.40, 43.00, -83.60, -78.80),
    "huron": (42.26, 46.15, -84.90, -79.70),
    "michigan": (41.60, 46.15, -88.05, -84.70),
    "superior": (46.40, 49.05, -92.25, -84.20),
    "ontario": (43.15, 44.30, -79.90, -76.00),
    "welland": (42.83, 43.28, -79.31, -79.15),
}


def dem_tile_name(lat_deg: int, lon_deg: int) -> str:
    ns = f"N{lat_deg:02d}" if lat_deg >= 0 else f"S{abs(lat_deg):02d}"
    ew = f"E{lon_deg:03d}" if lon_deg >= 0 else f"W{abs(lon_deg):03d}"
    return f"Copernicus_DSM_COG_10_{ns}_00_{ew}_00_DEM"


def required_dem_tiles_for_bounds(south: float, north: float, west: float, east: float) -> list[tuple[int, int]]:
    tiles: list[tuple[int, int]] = []
    for la in range(math.floor(south), math.floor(north) + 1):
        for lo in range(math.floor(west), math.floor(east) + 1):
            tiles.append((la, lo))
    return tiles


def required_dem_tiles_for_lake(lake: str) -> list[tuple[int, int]]:
    manifest_path = BATHY_ROOT / lake / "manifest.json"
    if not manifest_path.exists():
        bounds = FALLBACK_BOUNDS[lake]
        return required_dem_tiles_for_bounds(*bounds)

    m = json.loads(manifest_path.read_text(encoding="utf-8"))
    ts = int(m["tileSize"])
    tmask = m.get("tileMask")
    ul_lat = float(m["ulLat"])
    ul_lon = float(m["ulLon"])
    dlat = float(m["dLat"])
    dlon = float(m["dLon"])
    rows = int(m["rows"])
    cols = int(m["cols"])
    trows = int(m["tileRows"])
    tcols = int(m["tileCols"])

    tiles: set[tuple[int, int]] = set()
    for tr in range(trows):
        for tc in range(tcols):
            if tmask and tmask[tr * tcols + tc] == "0":
                continue
            lat_hi = ul_lat - tr * ts * dlat
            lat_lo = ul_lat - min(rows - 1, (tr + 1) * ts) * dlat
            lon_lo = ul_lon + tc * ts * dlon
            lon_hi = ul_lon + min(cols - 1, (tc + 1) * ts) * dlon
            for tile in required_dem_tiles_for_bounds(lat_lo, lat_hi, lon_lo, lon_hi):
                tiles.add(tile)
    return sorted(tiles)


def _download_one_tile(lat_deg: int, lon_deg: int) -> str:
    name = dem_tile_name(lat_deg, lon_deg)
    tif_path = DEM_RAW_DIR / f"{name}.tif"
    missing_path = DEM_RAW_DIR / f"{name}.missing"
    if tif_path.exists():
        return f"cached:{name}"
    if missing_path.exists():
        return f"missing:{name}"

    url = f"https://copernicus-dem-30m.s3.amazonaws.com/{name}/{name}.tif"
    tmp_path = DEM_RAW_DIR / f"{name}.tmp.tif"
    if tmp_path.exists():
        tmp_path.unlink()

    res = subprocess.run(
        ["curl", "-sSL", "--retry", "3", "--retry-delay", "2", "-o", str(tmp_path), "-w", "%{http_code}", url],
        capture_output=True,
        text=True,
        check=False,
    )
    code = res.stdout.strip()
    if code == "404":
        if tmp_path.exists():
            tmp_path.unlink()
        missing_path.write_text("404 water-only tile\n", encoding="utf-8")
        return f"water404:{name}"
    if res.returncode != 0 or code != "200" or not tmp_path.exists():
        if tmp_path.exists():
            tmp_path.unlink()
        raise RuntimeError(f"Failed downloading {url}: status={code} rc={res.returncode} {res.stderr.strip()}")

    tmp_path.replace(tif_path)
    return f"downloaded:{name}"


def fetch_dem_for_lakes(lakes: tuple[str, ...]) -> None:
    DEM_RAW_DIR.mkdir(parents=True, exist_ok=True)
    needed: set[tuple[int, int]] = set()
    for lake in lakes:
        needed.update(required_dem_tiles_for_lake(lake))

    ordered = sorted(needed)
    print(f"[dem] Ensuring {len(ordered)} Copernicus GLO-30 1x1 deg DEM tiles for {', '.join(lakes)} ...")
    counts = {"cached": 0, "downloaded": 0, "missing": 0, "water404": 0}
    with ThreadPoolExecutor(max_workers=6) as pool:
        futures = [pool.submit(_download_one_tile, la, lo) for la, lo in ordered]
        for fut in as_completed(futures):
            status = fut.result()
            kind = status.split(":", 1)[0]
            counts[kind] = counts.get(kind, 0) + 1
    print(
        f"[dem] Ready: {counts['downloaded']} downloaded, {counts['cached']} cached, "
        f"{counts['missing'] + counts['water404']} open-water skipped"
    )


def main() -> None:
    parser = argparse.ArgumentParser(description="Fetch Copernicus GLO-30 30m DEM tiles for ShipSim.")
    parser.add_argument("--lake", default="all", choices=["all", *ALL_LAKES])
    args = parser.parse_args()
    lakes = ALL_LAKES if args.lake == "all" else (args.lake,)
    fetch_dem_for_lakes(lakes)


if __name__ == "__main__":
    main()
