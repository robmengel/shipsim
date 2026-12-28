"""Extract Overture Maps shoreline buildings into quantized binary chunks for streaming."""

from __future__ import annotations

import argparse
import json
import math
import struct
import subprocess
import time
from pathlib import Path

import duckdb
import numpy as np
from shapely import Point, Polygon, STRtree, from_wkb
from shapely.geometry.polygon import orient

ROOT = Path(__file__).resolve().parent.parent
RAW_BUILDINGS_DIR = Path(__file__).resolve().parent / "raw" / "buildings"
BATHY_ROOT = ROOT / "public" / "data" / "bathymetry"
SHORELINE_ROOT = ROOT / "public" / "data" / "shorelines"
OUT_ROOT = ROOT / "public" / "data" / "buildings"

STAC_CATALOG_URL = "https://stac.overturemaps.org/catalog.json"
FALLBACK_RELEASE = "2026-11-18.0"
MAGIC = 0x53424C44  # "SBLD"

MAX_SHORE_DIST_M = 850.0
APRON_DIST_M = 120.0
MIN_AREA_M2 = 55.0
CHUNK_LAT_DEG = 0.025
CHUNK_LON_DEG = 0.035

R_EARTH = 6_371_000.0
M_LAT = (math.pi / 180.0) * R_EARTH
LAKE_ORIGIN_LATS: dict[str, float] = {
    "stclair": 42.45,
    "soo": 46.5026,
    "superior": 47.7,
    "michigan": 43.9,
    "huron": 44.8,
    "erie": 42.2,
    "ontario": 43.7,
}

SOO_ORIGIN_LAT = 46.5026
SOO_ORIGIN_LON = -84.3490
SOO_AX_E = math.sin(math.radians(95.0))
SOO_AX_N = math.cos(math.radians(95.0))
SOO_ST_E = math.cos(math.radians(95.0))
SOO_ST_N = -math.sin(math.radians(95.0))

LAKE_CORRIDORS: dict[str, list[dict[str, object]]] = {
    "stclair": [
        {"id": "stclair", "south": 41.90, "north": 43.20, "west": -83.24, "east": -82.38},
    ],
    "soo": [
        {"id": "soo", "south": 46.46, "north": 46.55, "west": -84.45, "east": -84.28},
    ],
    "erie": [
        {"id": "erie-toledo", "south": 41.61, "north": 41.80, "west": -83.57, "east": -83.25},
        {"id": "erie-detroit-mouth", "south": 41.95, "north": 42.10, "west": -83.22, "east": -83.06},
        {"id": "erie-cleveland", "south": 41.45, "north": 41.58, "west": -81.84, "east": -81.57},
        {"id": "erie-buffalo", "south": 42.78, "north": 42.97, "west": -78.98, "east": -78.80},
    ],
    "huron": [
        {"id": "huron-port-huron", "south": 42.95, "north": 43.12, "west": -82.48, "east": -82.34},
        {"id": "huron-detour", "south": 45.92, "north": 46.04, "west": -83.97, "east": -83.80},
        {"id": "straits", "south": 45.74, "north": 45.92, "west": -84.82, "east": -84.55},
    ],
    "michigan": [
        {"id": "michigan-chicago-gary", "south": 41.62, "north": 41.97, "west": -87.68, "east": -87.26},
        {"id": "michigan-milwaukee", "south": 42.94, "north": 43.10, "west": -87.95, "east": -87.84},
        {"id": "michigan-ludington", "south": 43.92, "north": 43.98, "west": -86.49, "east": -86.42},
        {"id": "straits", "south": 45.74, "north": 45.92, "west": -84.82, "east": -84.55},
    ],
    "superior": [
        {"id": "superior-duluth", "south": 46.66, "north": 46.84, "west": -92.19, "east": -91.97},
        {"id": "superior-two-harbors", "south": 46.99, "north": 47.05, "west": -91.72, "east": -91.62},
        {"id": "superior-marquette", "south": 46.51, "north": 46.62, "west": -87.45, "east": -87.33},
        {"id": "superior-thunder-bay", "south": 48.33, "north": 48.48, "west": -89.31, "east": -89.15},
    ],
    "ontario": [
        {"id": "ontario-toronto", "south": 43.58, "north": 43.68, "west": -79.48, "east": -79.25},
        {"id": "ontario-welland", "south": 43.18, "north": 43.26, "west": -79.31, "east": -79.15},
        {"id": "ontario-kingston", "south": 44.18, "north": 44.25, "west": -76.58, "east": -76.42},
    ],
}

POINT_EXCLUSIONS: dict[str, list[tuple[float, float, float]]] = {
    "stclair": [
        (42.32895, -83.03985, 185.0),  # detroit-rencen
        (42.3263, -83.0479, 160.0),    # detroit-cobo-hall
    ],
}

BRIDGE_EXCLUSIONS: dict[
    str,
    list[tuple[tuple[float, float], tuple[float, float], float, float, float]],
] = {
    "stclair": [
        ((42.309423, -83.072435), (42.314314, -83.075602), 250.0, 250.0, 35.0),  # ambassador-bridge
        ((42.28522, -83.094369), (42.289995, -83.101486), 250.0, 250.0, 35.0),   # gordie-howe-bridge
        ((42.340042, -82.996597), (42.345087, -83.000398), 250.0, 250.0, 35.0),  # belle-isle-bridge
        ((42.999133, -82.424993), (42.998546, -82.422029), 250.0, 250.0, 35.0),  # blue-water-north
        ((42.998745, -82.425017), (42.998178, -82.422117), 250.0, 250.0, 35.0),  # blue-water-south
    ],
    "erie": [
        ((41.659345, -83.510523), (41.662116, -83.512527), 250.0, 250.0, 35.0),  # toledo-veterans-skyway
        ((41.659173, -83.511017), (41.661895, -83.512878), 250.0, 250.0, 35.0),  # toledo-craig-memorial
        ((41.651227, -83.52638), (41.653327, -83.528797), 250.0, 250.0, 35.0),   # toledo-mlk-bridge
        ((41.641204, -83.534944), (41.640936, -83.532149), 250.0, 250.0, 35.0),  # toledo-anthony-wayne
    ],
    "huron": [
        ((45.810555, -84.72889), (45.820716, -84.72743), 2050.0, 1450.0, 35.0),  # mackinac-bridge
        ((42.999133, -82.424993), (42.998546, -82.422029), 250.0, 250.0, 35.0),  # blue-water-north
        ((42.998745, -82.425017), (42.998178, -82.422117), 250.0, 250.0, 35.0),  # blue-water-south
    ],
    "michigan": [
        ((45.810555, -84.72889), (45.820716, -84.72743), 2050.0, 1450.0, 35.0),  # mackinac-bridge
    ],
    "superior": [
        ((46.778548, -92.092577), (46.779375, -92.093162), 40.0, 40.0, 22.0),   # duluth-aerial-lift
    ],
}

_STAC_JSON_CACHE: dict[str, dict] = {}


def lake_m_lon(lake: str) -> float:
    return M_LAT * math.cos(math.radians(LAKE_ORIGIN_LATS[lake]))

SILO_CLASSES = {"silo", "grain_elevator"}
INDUSTRIAL_CLASSES = {"industrial", "warehouse", "factory", "hangar", "storage_tank", "manufacturing"}
PITCHED_CLASSES = {"house", "detached", "semidetached_house", "bungalow", "cabin", "barn"}

FLAG_PITCHED_ROOF = 0x10
FLAG_SILO_TANK = 0x20
FLAG_GLASS_FACADE = 0x40
FLAG_ROOF_MECH = 0x80
COMMERCIAL_CLASSES = {
    "commercial",
    "retail",
    "office",
    "civic",
    "hospital",
    "school",
    "hotel",
    "apartments",
    "university",
    "public",
}


def _curl_json(url: str) -> dict:
    cached = _STAC_JSON_CACHE.get(url)
    if cached is not None:
        return cached
    raw = subprocess.check_output(["curl", "-fsSL", "--retry", "3", "--retry-delay", "2", url])
    parsed = json.loads(raw)
    _STAC_JSON_CACHE[url] = parsed
    return parsed


def discover_overture_parquet_urls(bbox: dict[str, float]) -> tuple[str, list[str]]:
    release = FALLBACK_RELEASE
    try:
        catalog = _curl_json(STAC_CATALOG_URL)
        if isinstance(catalog.get("latest"), str) and catalog["latest"]:
            release = catalog["latest"]
    except Exception as exc:
        print(f"[buildings] STAC root lookup failed ({exc}); using fallback release {release}")

    col_url = f"https://stac.overturemaps.org/{release}/buildings/building/collection.json"
    col = _curl_json(col_url)
    links = [l for l in col.get("links", []) if l.get("rel") == "item"]
    item_bboxes = col.get("extent", {}).get("spatial", {}).get("bbox", [])[1:]

    urls: list[str] = []
    w, s, e, n = float(bbox["west"]), float(bbox["south"]), float(bbox["east"]), float(bbox["north"])
    for i, item_bbox in enumerate(item_bboxes):
        if i >= len(links) or len(item_bbox) < 4:
            continue
        iw, is_, ie, in_ = item_bbox[:4]
        if ie >= w and iw <= e and in_ >= s and is_ <= n:
            item = _curl_json(links[i]["href"])
            aws_href = item.get("assets", {}).get("aws", {}).get("href")
            if aws_href:
                urls.append(str(aws_href))
    if not urls:
        raise RuntimeError(f"No Overture building STAC items overlap {bbox}")
    return release, urls


def _configure_duckdb_http(con: duckdb.DuckDBPyConnection, use_ca: bool = True) -> None:
    con.execute("INSTALL httpfs; LOAD httpfs;")
    con.execute("INSTALL spatial; LOAD spatial;")
    con.execute("SET enable_http_metadata_cache=true;")
    if use_ca and Path("/etc/ssl/cert.pem").exists():
        con.execute("SET ca_cert_file='/etc/ssl/cert.pem';")


def fetch_corridor_parquet(lake: str, bbox: dict[str, float], cache_path: Path, refresh: bool) -> str:
    release_path = cache_path.with_suffix(".release.txt")
    if cache_path.exists() and not refresh:
        print(f"[buildings] Using cached raw Overture parquet: {cache_path}")
        if release_path.exists():
            return release_path.read_text(encoding="utf-8").strip() or FALLBACK_RELEASE
        return FALLBACK_RELEASE

    release, urls = discover_overture_parquet_urls(bbox)

    cache_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = cache_path.with_suffix(".tmp.parquet")
    if tmp_path.exists():
        tmp_path.unlink()

    print(f"[buildings] Querying Overture {release} ({len(urls)} parquet part(s)) for {lake} ...")
    url_list_sql = ", ".join("'" + u.replace("'", "''") + "'" for u in urls)

    for use_ca in (True, False):
        con = duckdb.connect(":memory:")
        try:
            _configure_duckdb_http(con, use_ca=use_ca)
            desc = con.execute(f"DESCRIBE SELECT geometry FROM read_parquet([{url_list_sql}], hive_partitioning=false) LIMIT 1").fetchall()
            geom_type = str(desc[0][1]) if desc else ""
            wkb_expr = "ST_AsWKB(geometry)" if "GEOMETRY" in geom_type.upper() else "geometry"
            sql = f"""
                COPY (
                  SELECT
                    {wkb_expr} AS wkb,
                    CAST(height AS DOUBLE) AS height,
                    CAST(num_floors AS DOUBLE) AS num_floors,
                    CAST(class AS VARCHAR) AS bclass,
                    CAST(subtype AS VARCHAR) AS bsubtype,
                    bbox.xmin AS xmin,
                    bbox.ymin AS ymin,
                    bbox.xmax AS xmax,
                    bbox.ymax AS ymax
                  FROM read_parquet([{url_list_sql}], hive_partitioning=false)
                  WHERE bbox.xmin <= {bbox['east']} AND bbox.xmax >= {bbox['west']}
                    AND bbox.ymin <= {bbox['north']} AND bbox.ymax >= {bbox['south']}
                ) TO '{str(tmp_path).replace("'", "''")}' (FORMAT PARQUET, COMPRESSION ZSTD);
            """
            con.execute(sql)
            break
        except duckdb.Error as exc:
            msg = str(exc)
            if use_ca and ("ca_cert_file" in msg or "unrecognized configuration parameter" in msg.lower()):
                con.close()
                continue
            con.close()
            raise
        finally:
            try:
                con.close()
            except Exception:
                pass

    tmp_path.replace(cache_path)
    release_path.write_text(release + "\n", encoding="utf-8")
    size_mb = cache_path.stat().st_size / (1024 * 1024)
    print(f"[buildings] Cached {cache_path.name} ({size_mb:.2f} MB)")
    return release


def load_bathy_corridor(lake: str, bbox: dict[str, float]) -> dict:
    tile_dir = BATHY_ROOT / lake
    manifest = json.loads((tile_dir / "manifest.json").read_text(encoding="utf-8"))
    ul_lat, ul_lon = float(manifest["ulLat"]), float(manifest["ulLon"])
    dlat, dlon = float(manifest["dLat"]), float(manifest["dLon"])
    rows, cols = int(manifest["rows"]), int(manifest["cols"])
    ts = int(manifest["tileSize"])
    tile_cols = int(manifest["tileCols"])
    tile_mask = manifest.get("tileMask")
    omitted_elev = float(manifest.get("omittedElevation", 15.0))
    nodata = int(manifest["nodata"])
    elev_scale = float(manifest["elevationScale"])

    pad_lat, pad_lon = 0.02, 0.03
    r0 = max(0, int(math.floor((ul_lat - (bbox["north"] + pad_lat)) / dlat)))
    r1 = min(rows, int(math.ceil((ul_lat - (bbox["south"] - pad_lat)) / dlat)) + 1)
    c0 = max(0, int(math.floor((bbox["west"] - pad_lon - ul_lon) / dlon)))
    c1 = min(cols, int(math.ceil((bbox["east"] + pad_lon - ul_lon) / dlon)) + 1)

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
            valid = sub != nodata
            patch[pr0:pr1, pc0:pc1] = np.where(valid, sub.astype(np.float32) * elev_scale, np.nan)

    mid_lat = 0.5 * (bbox["south"] + bbox["north"])
    dlat_m = dlat * 111_320.0
    dlon_m = dlon * 111_320.0 * math.cos(math.radians(mid_lat))
    cell_m = min(dlat_m, dlon_m)

    water = np.isfinite(patch) & (patch < 0.0)

    def dilate(mask: np.ndarray, dist_m: float) -> np.ndarray:
        steps = max(1, int(math.ceil(dist_m / cell_m)))
        cur = mask.copy()
        for _ in range(steps):
            p = np.pad(cur, 1, constant_values=False)
            cur = (
                p[:-2, :-2] | p[:-2, 1:-1] | p[:-2, 2:]
                | p[1:-1, :-2] | p[1:-1, 1:-1] | p[1:-1, 2:]
                | p[2:, :-2] | p[2:, 1:-1] | p[2:, 2:]
            )
        return cur

    coastal_band = dilate(water, MAX_SHORE_DIST_M)
    near_apron = dilate(water, APRON_DIST_M)

    # Composite high-resolution harbor insets (e.g. 0.5" Chicago River) so narrow rivers and
    # downtown grades are sampled at ~15 m instead of the ~92 m parent grid.
    insets: list[dict] = []
    for meta in manifest.get("insets", []) or []:
        in_ul_lat, in_ul_lon = float(meta["ulLat"]), float(meta["ulLon"])
        in_dlat, in_dlon = float(meta["dLat"]), float(meta["dLon"])
        in_rows, in_cols = int(meta["rows"]), int(meta["cols"])
        in_south = in_ul_lat - (in_rows - 1) * in_dlat
        in_east = in_ul_lon + (in_cols - 1) * in_dlon
        if in_south > bbox["north"] or in_ul_lat < bbox["south"] or in_ul_lon > bbox["east"] or in_east < bbox["west"]:
            continue
        path = tile_dir / str(meta["file"])
        if not path.exists():
            print(f"[bathy] inset {meta.get('id')} listed in manifest but missing: {path}")
            continue
        raw = np.fromfile(path, dtype="<i2").reshape((in_rows, in_cols))
        grid = np.where(raw != int(meta["nodata"]), raw.astype(np.float32) * float(meta["elevationScale"]), np.nan)
        insets.append(
            {
                "ulLat": in_ul_lat,
                "ulLon": in_ul_lon,
                "dLat": in_dlat,
                "dLon": in_dlon,
                "south": in_south,
                "east": in_east,
                "grid": grid,
            }
        )

    return {
        "ulLat": ul_lat,
        "ulLon": ul_lon,
        "dLat": dlat,
        "dLon": dlon,
        "r0": r0,
        "c0": c0,
        "patch": patch,
        "coastalBand": coastal_band,
        "nearApron": near_apron,
        "insets": insets,
    }


def _bilinear(grid: np.ndarray, fr: float, fc: float) -> float | None:
    ri0 = int(math.floor(fr))
    ci0 = int(math.floor(fc))
    if ri0 < 0 or ci0 < 0 or ri0 + 1 >= grid.shape[0] or ci0 + 1 >= grid.shape[1]:
        return None
    wr = fr - ri0
    wc = fc - ci0
    z00 = float(grid[ri0, ci0])
    z01 = float(grid[ri0, ci0 + 1])
    z10 = float(grid[ri0 + 1, ci0])
    z11 = float(grid[ri0 + 1, ci0 + 1])
    if any(math.isnan(v) for v in (z00, z01, z10, z11)):
        return None
    top = z00 + (z01 - z00) * wc
    bot = z10 + (z11 - z10) * wc
    return top + (bot - top) * wr


def sample_elev(bathy: dict, lat: float, lon: float) -> float | None:
    for ins in bathy.get("insets", ()):
        if ins["south"] <= lat <= ins["ulLat"] and ins["ulLon"] <= lon <= ins["east"]:
            v = _bilinear(ins["grid"], (ins["ulLat"] - lat) / ins["dLat"], (lon - ins["ulLon"]) / ins["dLon"])
            if v is not None:
                return v
    return _bilinear(
        bathy["patch"],
        (bathy["ulLat"] - lat) / bathy["dLat"] - bathy["r0"],
        (lon - bathy["ulLon"]) / bathy["dLon"] - bathy["c0"],
    )


def grid_flags(bathy: dict, lat: float, lon: float) -> tuple[bool, bool]:
    ri = int(round((bathy["ulLat"] - lat) / bathy["dLat"])) - bathy["r0"]
    ci = int(round((lon - bathy["ulLon"]) / bathy["dLon"])) - bathy["c0"]
    coastal: np.ndarray = bathy["coastalBand"]
    if ri < 0 or ci < 0 or ri >= coastal.shape[0] or ci >= coastal.shape[1]:
        return False, False
    return bool(coastal[ri, ci]), bool(bathy["nearApron"][ri, ci])


def load_shoreline_polys(lake: str, keys: tuple[str, ...]) -> tuple[STRtree | None, list[Polygon]]:
    path = SHORELINE_ROOT / f"{lake}.json"
    if not path.exists():
        return None, []
    data = json.loads(path.read_text(encoding="utf-8"))
    polys: list[Polygon] = []

    def append_poly(geom: object) -> None:
        if geom is None or geom.is_empty:
            return
        if geom.geom_type == "Polygon":
            polys.append(geom)
        elif hasattr(geom, "geoms"):
            for part in geom.geoms:
                if part.geom_type == "Polygon" and not part.is_empty:
                    polys.append(part)

    for key in keys:
        for entry in data.get(key, []) or []:
            outer = entry.get("outer")
            if not outer or len(outer) < 3:
                continue
            holes = entry.get("holes") or []
            p = Polygon(
                [(lon, lat) for lat, lon in outer],
                [[(lon, lat) for lat, lon in h] for h in holes if len(h) >= 3],
            )
            if p.is_empty:
                continue
            if p.is_valid:
                polys.append(p)
            else:
                append_poly(p.buffer(0))
    if not polys:
        return None, []
    return STRtree(polys), polys


def load_shoreline_tree(lake: str) -> tuple[STRtree | None, list[Polygon]]:
    return load_shoreline_polys(lake, ("islands", "coastalAprons", "structures"))


def load_water_mask_tree(lake: str) -> tuple[STRtree | None, list[Polygon]]:
    return load_shoreline_polys(lake, ("waterMask",))


def _point_in_polys(tree: STRtree | None, polys: list[Polygon], lon: float, lat: float) -> bool:
    if tree is None:
        return False
    pt = Point(lon, lat)
    for idx in tree.query(pt):
        if polys[int(idx)].intersects(pt):
            return True
    return False


def point_in_shore_land(tree: STRtree | None, polys: list[Polygon], lon: float, lat: float) -> bool:
    return _point_in_polys(tree, polys, lon, lat)


def point_in_water_mask(tree: STRtree | None, polys: list[Polygon], lon: float, lat: float) -> bool:
    return _point_in_polys(tree, polys, lon, lat)


def _soo_local_st(lat: float, lon: float) -> tuple[float, float]:
    cos0 = math.cos(math.radians(SOO_ORIGIN_LAT))
    east = (lon - SOO_ORIGIN_LON) * M_LAT * cos0
    north = (lat - SOO_ORIGIN_LAT) * M_LAT
    return east * SOO_AX_E + north * SOO_AX_N, east * SOO_ST_E + north * SOO_ST_N


def soo_pool_lift(lake: str, lat: float, lon: float) -> float:
    if lake != "soo":
        return 0.0
    s, _ = _soo_local_st(lat, lon)
    u = max(0.0, min(1.0, (25.0 - s) / 50.0))
    return 6.40 * u * u * (3.0 - 2.0 * u)


def is_excluded(lake: str, lat: float, lon: float) -> bool:
    if lake == "soo":
        s, t = _soo_local_st(lat, lon)
        if -645.0 <= s <= 645.0 and -475.0 <= t <= 220.0:
            return True

    for plat, plon, radius_m in POINT_EXCLUSIONS.get(lake, []):
        cos_l = math.cos(math.radians(plat))
        d = math.hypot((lon - plon) * M_LAT * cos_l, (lat - plat) * M_LAT)
        if d <= radius_m:
            return True

    for (a_lat, a_lon), (b_lat, b_lon), ext_a_m, ext_b_m, half_w_m in BRIDGE_EXCLUSIONS.get(lake, []):
        mid_lat = 0.5 * (a_lat + b_lat)
        mid_lon = 0.5 * (a_lon + b_lon)
        cos_l = math.cos(math.radians(mid_lat))
        ax = (a_lon - mid_lon) * M_LAT * cos_l
        ay = (a_lat - mid_lat) * M_LAT
        bx = (b_lon - mid_lon) * M_LAT * cos_l
        by = (b_lat - mid_lat) * M_LAT
        px = (lon - mid_lon) * M_LAT * cos_l
        py = (lat - mid_lat) * M_LAT

        dx, dy = bx - ax, by - ay
        seg_len = math.hypot(dx, dy)
        if seg_len < 1e-3:
            continue
        ux, uy = dx / seg_len, dy / seg_len
        ax_ext, ay_ext = ax - ux * ext_a_m, ay - uy * ext_a_m
        bx_ext, by_ext = bx + ux * ext_b_m, by + uy * ext_b_m
        edx, edy = bx_ext - ax_ext, by_ext - ay_ext
        elen2 = edx * edx + edy * edy
        t = max(0.0, min(1.0, ((px - ax_ext) * edx + (py - ay_ext) * edy) / elen2))
        dist = math.hypot(px - (ax_ext + t * edx), py - (ay_ext + t * edy))
        if dist <= half_w_m:
            return True
    return False


def _hash01(lat: float, lon: float) -> float:
    x = math.sin(lat * 12_989.8 + lon * 78_233.1) * 43_758.5453
    return x - math.floor(x)


def _infer_height_and_style(
    height: float | None,
    num_floors: float | None,
    bclass: str | None,
    bsubtype: str | None,
    area_m2: float,
    perimeter_m: float,
    n_verts: int,
    lat: float,
    lon: float,
) -> tuple[float, int]:
    h01 = _hash01(lat, lon)
    cls_val = (bclass or "").strip().lower()
    sub_val = (bsubtype or "").strip().lower()
    tags = {cls_val, sub_val} - {""}

    if height is not None and math.isfinite(height) and height >= 3.0:
        height_m = max(3.0, min(560.0, float(height)))
    elif num_floors is not None and math.isfinite(num_floors) and num_floors >= 1.0:
        height_m = max(3.5, min(540.0, float(num_floors) * 3.5 + 1.2))
    elif tags & SILO_CLASSES:
        height_m = 16.0 + 8.0 * h01
    elif tags & INDUSTRIAL_CLASSES:
        height_m = 9.5 + 5.0 * h01
    elif tags & COMMERCIAL_CLASSES:
        height_m = 8.5 + 5.5 * h01 + min(area_m2 / 500.0, 4.0)
    elif area_m2 >= 1200.0:
        height_m = 9.5 + 4.5 * h01
    elif area_m2 >= 450.0:
        height_m = 7.5 + 3.5 * h01
    else:
        height_m = 5.2 + 3.0 * h01

    if height_m >= 38.0:
        cat = 3  # High-Rise
    elif (tags & (INDUSTRIAL_CLASSES | SILO_CLASSES)) or (area_m2 >= 1200.0 and height_m < 24.0):
        cat = 1  # Industrial / Port
    elif height_m >= 12.5 or (tags & COMMERCIAL_CLASSES):
        cat = 2  # Commercial / Mid-Rise
    else:
        cat = 0  # Residential

    variant = int(h01 * 4.0) % 4
    flags = 0
    is_silo = bool(tags & (SILO_CLASSES | {"storage_tank", "tank", "bunker"})) or (
        cat == 1
        and area_m2 >= 50.0
        and perimeter_m > 1.0
        and (4.0 * math.pi * area_m2) / (perimeter_m * perimeter_m) >= 0.86
        and height_m >= 6.0
    )
    if is_silo:
        flags |= FLAG_SILO_TANK
    elif (cat == 0 and n_verts == 4 and height_m <= 11.5 and area_m2 <= 320.0) or (
        bool(tags & PITCHED_CLASSES) and n_verts == 4 and height_m <= 12.5 and area_m2 <= 360.0
    ):
        flags |= FLAG_PITCHED_ROOF

    if (cat == 3 and (variant in (0, 2, 3) or height_m >= 55.0)) or (
        cat == 2 and height_m >= 22.0 and variant == 2
    ):
        flags |= FLAG_GLASS_FACADE

    if cat in (2, 3) and not (flags & FLAG_SILO_TANK) and area_m2 >= 240.0 and height_m >= 12.0:
        flags |= FLAG_ROOF_MECH

    return height_m, (cat * 4 + variant) | flags


def _extract_polygon(geom: object) -> Polygon | None:
    if geom is None or geom.is_empty:
        return None
    if geom.geom_type == "Polygon":
        return geom
    if geom.geom_type == "MultiPolygon":
        best = max((g for g in geom.geoms if g.geom_type == "Polygon" and not g.is_empty), key=lambda p: p.area, default=None)
        return best
    return None


def _clamp_i16(val: float) -> int:
    return max(-32767, min(32767, int(round(val))))


def build_lake_buildings(lake: str, refresh: bool) -> None:
    t0 = time.perf_counter()
    corridors = LAKE_CORRIDORS[lake]
    min_lat = min(float(c["south"]) for c in corridors)
    min_lon = min(float(c["west"]) for c in corridors)
    world_m_lon = lake_m_lon(lake)

    shore_tree, shore_polys = load_shoreline_tree(lake)
    mask_tree, mask_polys = load_water_mask_tree(lake)

    chunks: dict[tuple[int, int], list[tuple[int, int, int, list[tuple[float, float]]]]] = {}
    raw_count = 0
    kept_count = 0
    releases: set[str] = set()

    for corridor in corridors:
        cid = str(corridor["id"])
        bbox = {
            "south": float(corridor["south"]),
            "north": float(corridor["north"]),
            "west": float(corridor["west"]),
            "east": float(corridor["east"]),
        }
        cache_path = RAW_BUILDINGS_DIR / f"{cid}.parquet"
        rel = fetch_corridor_parquet(cid, bbox, cache_path, refresh=refresh)
        releases.add(rel)

        bathy = load_bathy_corridor(lake, bbox)
        con = duckdb.connect(":memory:")
        cur = con.execute(
            f"""
            SELECT wkb, height, num_floors, bclass, bsubtype, xmin, ymin, xmax, ymax
            FROM read_parquet('{str(cache_path).replace("'", "''")}')
            """
        )

        while True:
            batch = cur.fetchmany(10_000)
            if not batch:
                break
            for wkb, height, num_floors, bclass, bsubtype, xmin, ymin, xmax, ymax in batch:
                raw_count += 1
                if wkb is None or xmin is None or ymin is None or xmax is None or ymax is None:
                    continue
                c_lat = 0.5 * (float(ymin) + float(ymax))
                c_lon = 0.5 * (float(xmin) + float(xmax))
                if not (bbox["south"] <= c_lat <= bbox["north"] and bbox["west"] <= c_lon <= bbox["east"]):
                    continue

                in_band, is_apron = grid_flags(bathy, c_lat, c_lon)
                if not in_band:
                    continue
                if is_excluded(lake, c_lat, c_lon):
                    continue

                elev_c = sample_elev(bathy, c_lat, c_lon)
                on_shore_poly = point_in_shore_land(shore_tree, shore_polys, c_lon, c_lat)
                if not ((elev_c is not None and elev_c >= 0.0) or on_shore_poly):
                    continue
                if not on_shore_poly and point_in_water_mask(mask_tree, mask_polys, c_lon, c_lat):
                    continue

                poly = _extract_polygon(from_wkb(bytes(wkb)))
                if poly is None or not poly.is_valid:
                    if poly is not None:
                        poly = _extract_polygon(poly.buffer(0))
                    if poly is None:
                        continue

                ext_ll = list(poly.exterior.coords)
                if len(ext_ll) < 4:
                    continue

                # Water-vertex check: drop buildings extending into open water or clipped shoreline strip
                water_verts = 0
                vert_samples = ext_ll[:-1]
                for vx_lon, vy_lat in vert_samples:
                    if point_in_shore_land(shore_tree, shore_polys, vx_lon, vy_lat):
                        continue
                    ve = sample_elev(bathy, vy_lat, vx_lon)
                    if (ve is not None and ve < -0.3) or point_in_water_mask(mask_tree, mask_polys, vx_lon, vy_lat):
                        water_verts += 1
                if vert_samples and (water_verts / len(vert_samples)) >= 0.5:
                    continue

                cos_c = max(math.cos(math.radians(c_lat)), 0.3)
                phys_m_lon = M_LAT * cos_c
                poly_world = Polygon([((vx - c_lon) * world_m_lon, (vy - c_lat) * M_LAT) for vx, vy in ext_ll])
                area_m2 = float(poly_world.area) * (phys_m_lon / world_m_lon)
                has_tall_height = height is not None and math.isfinite(height) and float(height) >= 8.0
                if area_m2 < MIN_AREA_M2 and not has_tall_height:
                    continue

                simp = poly_world.simplify(0.8, preserve_topology=True)
                if isinstance(simp, Polygon) and len(simp.exterior.coords) - 1 > 20:
                    simp = poly_world.simplify(2.0, preserve_topology=True)
                if not isinstance(simp, Polygon) or len(simp.exterior.coords) - 1 > 24 or len(simp.exterior.coords) < 4:
                    simp = poly_world.minimum_rotated_rectangle
                if not isinstance(simp, Polygon) or simp.is_empty:
                    continue

                simp = orient(simp, 1.0)
                verts_m = list(simp.exterior.coords)[:-1]
                if not (3 <= len(verts_m) <= 24):
                    continue

                height_m, style = _infer_height_and_style(
                    height,
                    num_floors,
                    bclass,
                    bsubtype,
                    area_m2,
                    float(simp.length),
                    len(verts_m),
                    c_lat,
                    c_lon,
                )
                e_base = elev_c if elev_c is not None else 2.0
                base_elev = max(e_base + 0.28, 2.55) if (is_apron or on_shore_poly) else max(e_base + 0.28, 2.0)
                base_y = base_elev + soo_pool_lift(lake, c_lat, c_lon)

                cr = int(math.floor((c_lat - min_lat) / CHUNK_LAT_DEG))
                cc = int(math.floor((c_lon - min_lon) / CHUNK_LON_DEG))
                chunk_lat = struct.unpack("<f", struct.pack("<f", min_lat + (cr + 0.5) * CHUNK_LAT_DEG))[0]
                chunk_lon = struct.unpack("<f", struct.pack("<f", min_lon + (cc + 0.5) * CHUNK_LON_DEG))[0]
                off_e = (c_lon - chunk_lon) * world_m_lon
                off_n = (c_lat - chunk_lat) * M_LAT

                chunk_verts = [(off_e + vx, off_n + vy) for vx, vy in verts_m]
                base_y_dm = _clamp_i16(base_y * 10.0)
                height_dm = max(10, min(65535, int(round(height_m * 10.0))))
                chunks.setdefault((cr, cc), []).append((base_y_dm, height_dm, style, chunk_verts))
                kept_count += 1

        con.close()

    out_dir = OUT_ROOT / lake
    out_dir.mkdir(parents=True, exist_ok=True)
    for old_bin in out_dir.glob("c_*.bin"):
        old_bin.unlink()

    chunk_metas: list[dict[str, object]] = []
    total_bytes = 0
    for (cr, cc), items in sorted(chunks.items()):
        center_lat = struct.unpack("<f", struct.pack("<f", min_lat + (cr + 0.5) * CHUNK_LAT_DEG))[0]
        center_lon = struct.unpack("<f", struct.pack("<f", min_lon + (cc + 0.5) * CHUNK_LON_DEG))[0]
        buf = bytearray()
        buf.extend(struct.pack("<IIff", MAGIC, len(items), center_lat, center_lon))
        for base_y_dm, height_dm, style, verts in items:
            buf.extend(struct.pack("<hHBB", base_y_dm, height_dm, style, len(verts)))
            for vx, vy in verts:
                buf.extend(struct.pack("<hh", _clamp_i16(vx * 10.0), _clamp_i16(vy * 10.0)))

        fname = f"c_{cr}_{cc}.bin"
        out_path = out_dir / fname
        out_path.write_bytes(buf)
        nbytes = len(buf)
        total_bytes += nbytes
        chunk_metas.append(
            {
                "key": f"{cr}_{cc}",
                "lat": round(center_lat, 6),
                "lon": round(center_lon, 6),
                "count": len(items),
                "bytes": nbytes,
            }
        )

    release = ", ".join(sorted(releases)) or FALLBACK_RELEASE
    manifest = {
        "lake": lake,
        "version": 1,
        "source": f"Overture Maps {release}",
        "chunkLatDeg": CHUNK_LAT_DEG,
        "chunkLonDeg": CHUNK_LON_DEG,
        "minLat": min_lat,
        "minLon": min_lon,
        "totalBuildings": kept_count,
        "chunks": chunk_metas,
    }
    (out_dir / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    elapsed = time.perf_counter() - t0
    print(
        f"[buildings] {lake}: {kept_count:,} / {raw_count:,} buildings -> "
        f"{len(chunk_metas)} chunks ({total_bytes / (1024 * 1024):.2f} MB) in {elapsed:.1f}s"
    )


def main() -> None:
    parser = argparse.ArgumentParser(description="Build streamed Overture shoreline building chunks for ShipSim.")
    parser.add_argument("--lake", default="all", choices=["all", *LAKE_CORRIDORS.keys()])
    parser.add_argument("--refresh", action="store_true", help="Re-query remote Overture GeoParquet files.")
    args = parser.parse_args()
    lakes = tuple(LAKE_CORRIDORS.keys()) if args.lake == "all" else (args.lake,)
    for lake in lakes:
        build_lake_buildings(lake, refresh=args.refresh)


if __name__ == "__main__":
    main()
