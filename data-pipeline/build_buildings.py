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

CORRIDOR_SPECS: dict[str, dict[str, float]] = {
    "stclair": {"south": 41.90, "north": 43.20, "west": -83.24, "east": -82.38},
    "erie": {"south": 41.61, "north": 41.80, "west": -83.57, "east": -83.25},
}

POINT_EXCLUSIONS: dict[str, list[tuple[float, float, float]]] = {
    "stclair": [
        (42.32895, -83.03985, 185.0),  # detroit-rencen
        (42.3263, -83.0479, 160.0),    # detroit-cobo-hall
    ],
    "erie": [],
}

BRIDGE_EXCLUSIONS: dict[str, list[tuple[tuple[float, float], tuple[float, float]]]] = {
    "stclair": [
        ((42.309423, -83.072435), (42.314314, -83.075602)),  # ambassador-bridge
        ((42.28522, -83.094369), (42.289995, -83.101486)),   # gordie-howe-bridge
        ((42.340042, -82.996597), (42.345087, -83.000398)),  # belle-isle-bridge
        ((42.999133, -82.424993), (42.998546, -82.422029)),  # blue-water-north
        ((42.998745, -82.425017), (42.998178, -82.422117)),  # blue-water-south
    ],
    "erie": [
        ((41.659345, -83.510523), (41.662116, -83.512527)),  # toledo-veterans-skyway
        ((41.659173, -83.511017), (41.661895, -83.512878)),  # toledo-craig-memorial
        ((41.651227, -83.52638), (41.653327, -83.528797)),   # toledo-mlk-bridge
        ((41.641204, -83.534944), (41.640936, -83.532149)),  # toledo-anthony-wayne
    ],
}

SILO_CLASSES = {"silo", "grain_elevator"}
INDUSTRIAL_CLASSES = {"industrial", "warehouse", "factory", "hangar", "storage_tank", "manufacturing"}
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
    raw = subprocess.check_output(["curl", "-fsSL", "--retry", "3", "--retry-delay", "2", url])
    return json.loads(raw)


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
    w, s, e, n = bbox["west"], bbox["south"], bbox["east"], bbox["north"]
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
    }


def sample_elev(bathy: dict, lat: float, lon: float) -> float | None:
    patch: np.ndarray = bathy["patch"]
    fr = (bathy["ulLat"] - lat) / bathy["dLat"] - bathy["r0"]
    fc = (lon - bathy["ulLon"]) / bathy["dLon"] - bathy["c0"]
    ri0 = int(math.floor(fr))
    ci0 = int(math.floor(fc))
    if ri0 < 0 or ci0 < 0 or ri0 + 1 >= patch.shape[0] or ci0 + 1 >= patch.shape[1]:
        return None
    wr = fr - ri0
    wc = fc - ci0
    z00 = float(patch[ri0, ci0])
    z01 = float(patch[ri0, ci0 + 1])
    z10 = float(patch[ri0 + 1, ci0])
    z11 = float(patch[ri0 + 1, ci0 + 1])
    if any(math.isnan(v) for v in (z00, z01, z10, z11)):
        return None
    top = z00 + (z01 - z00) * wc
    bot = z10 + (z11 - z10) * wc
    return top + (bot - top) * wr


def grid_flags(bathy: dict, lat: float, lon: float) -> tuple[bool, bool]:
    ri = int(round((bathy["ulLat"] - lat) / bathy["dLat"])) - bathy["r0"]
    ci = int(round((lon - bathy["ulLon"]) / bathy["dLon"])) - bathy["c0"]
    coastal: np.ndarray = bathy["coastalBand"]
    if ri < 0 or ci < 0 or ri >= coastal.shape[0] or ci >= coastal.shape[1]:
        return False, False
    return bool(coastal[ri, ci]), bool(bathy["nearApron"][ri, ci])


def load_shoreline_tree(lake: str) -> tuple[STRtree | None, list[Polygon]]:
    path = SHORELINE_ROOT / f"{lake}.json"
    if not path.exists():
        return None, []
    data = json.loads(path.read_text(encoding="utf-8"))
    polys: list[Polygon] = []
    for key in ("islands", "coastalAprons", "structures"):
        for entry in data.get(key, []) or []:
            outer = entry.get("outer")
            if not outer or len(outer) < 3:
                continue
            holes = entry.get("holes") or []
            p = Polygon(
                [(lon, lat) for lat, lon in outer],
                [[(lon, lat) for lat, lon in h] for h in holes if len(h) >= 3],
            )
            if not p.is_empty and p.is_valid:
                polys.append(p)
            elif not p.is_empty:
                fixed = p.buffer(0)
                if not fixed.is_empty and fixed.geom_type == "Polygon":
                    polys.append(fixed)
    if not polys:
        return None, []
    return STRtree(polys), polys


def point_in_shore_land(tree: STRtree | None, polys: list[Polygon], lon: float, lat: float) -> bool:
    if tree is None:
        return False
    pt = Point(lon, lat)
    for idx in tree.query(pt):
        if polys[int(idx)].intersects(pt):
            return True
    return False


def is_excluded(lake: str, lat: float, lon: float) -> bool:
    m_lat = 111_320.0
    for plat, plon, radius_m in POINT_EXCLUSIONS.get(lake, []):
        cos_l = math.cos(math.radians(plat))
        d = math.hypot((lon - plon) * m_lat * cos_l, (lat - plat) * m_lat)
        if d <= radius_m:
            return True

    for (a_lat, a_lon), (b_lat, b_lon) in BRIDGE_EXCLUSIONS.get(lake, []):
        mid_lat = 0.5 * (a_lat + b_lat)
        mid_lon = 0.5 * (a_lon + b_lon)
        cos_l = math.cos(math.radians(mid_lat))
        ax = (a_lon - mid_lon) * m_lat * cos_l
        ay = (a_lat - mid_lat) * m_lat
        bx = (b_lon - mid_lon) * m_lat * cos_l
        by = (b_lat - mid_lat) * m_lat
        px = (lon - mid_lon) * m_lat * cos_l
        py = (lat - mid_lat) * m_lat

        dx, dy = bx - ax, by - ay
        seg_len = math.hypot(dx, dy)
        if seg_len < 1e-3:
            continue
        ux, uy = dx / seg_len, dy / seg_len
        # Extend +/- 250 m along bridge axis to cover ramps/abutments
        ax_ext, ay_ext = ax - ux * 250.0, ay - uy * 250.0
        bx_ext, by_ext = bx + ux * 250.0, by + uy * 250.0
        edx, edy = bx_ext - ax_ext, by_ext - ay_ext
        elen2 = edx * edx + edy * edy
        t = max(0.0, min(1.0, ((px - ax_ext) * edx + (py - ay_ext) * edy) / elen2))
        dist = math.hypot(px - (ax_ext + t * edx), py - (ay_ext + t * edy))
        if dist <= 35.0:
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
    lat: float,
    lon: float,
) -> tuple[float, int]:
    h01 = _hash01(lat, lon)
    cls_val = (bclass or "").strip().lower()
    sub_val = (bsubtype or "").strip().lower()
    tags = {cls_val, sub_val} - {""}

    if height is not None and math.isfinite(height) and height >= 3.0:
        height_m = max(3.0, min(320.0, float(height)))
    elif num_floors is not None and math.isfinite(num_floors) and num_floors >= 1.0:
        height_m = max(3.5, min(300.0, float(num_floors) * 3.5 + 1.2))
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
    return height_m, cat * 4 + variant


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
    bbox = CORRIDOR_SPECS[lake]
    cache_path = RAW_BUILDINGS_DIR / f"{lake}.parquet"
    release = fetch_corridor_parquet(lake, bbox, cache_path, refresh=refresh)

    bathy = load_bathy_corridor(lake, bbox)
    shore_tree, shore_polys = load_shoreline_tree(lake)

    con = duckdb.connect(":memory:")
    cur = con.execute(
        f"""
        SELECT wkb, height, num_floors, bclass, bsubtype, xmin, ymin, xmax, ymax
        FROM read_parquet('{str(cache_path).replace("'", "''")}')
        """
    )

    m_lat = 111_320.0
    min_lat = bbox["south"]
    min_lon = bbox["west"]

    chunks: dict[tuple[int, int], list[tuple[int, int, int, list[tuple[float, float]]]]] = {}
    raw_count = 0
    kept_count = 0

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

            poly = _extract_polygon(from_wkb(bytes(wkb)))
            if poly is None or not poly.is_valid:
                if poly is not None:
                    poly = _extract_polygon(poly.buffer(0))
                if poly is None:
                    continue

            cos_c = max(math.cos(math.radians(c_lat)), 0.3)
            m_lon = m_lat * cos_c
            ext_ll = list(poly.exterior.coords)
            if len(ext_ll) < 4:
                continue

            # Water-vertex check: drop buildings sitting primarily on open deep water
            water_verts = 0
            vert_samples = ext_ll[:-1]
            for vx_lon, vy_lat in vert_samples:
                ve = sample_elev(bathy, vy_lat, vx_lon)
                if (ve is not None and ve < -0.3) and not point_in_shore_land(shore_tree, shore_polys, vx_lon, vy_lat):
                    water_verts += 1
            if vert_samples and (water_verts / len(vert_samples)) >= 0.5:
                continue

            poly_m = Polygon([((vx - c_lon) * m_lon, (vy - c_lat) * m_lat) for vx, vy in ext_ll])
            area_m2 = float(poly_m.area)
            has_tall_height = height is not None and math.isfinite(height) and float(height) >= 8.0
            if area_m2 < MIN_AREA_M2 and not has_tall_height:
                continue

            simp = poly_m.simplify(0.8, preserve_topology=True)
            if isinstance(simp, Polygon) and len(simp.exterior.coords) - 1 > 20:
                simp = poly_m.simplify(2.0, preserve_topology=True)
            if not isinstance(simp, Polygon) or len(simp.exterior.coords) - 1 > 24 or len(simp.exterior.coords) < 4:
                simp = poly_m.minimum_rotated_rectangle
            if not isinstance(simp, Polygon) or simp.is_empty:
                continue

            simp = orient(simp, 1.0)
            verts_m = list(simp.exterior.coords)[:-1]
            if not (3 <= len(verts_m) <= 24):
                continue

            height_m, style = _infer_height_and_style(height, num_floors, bclass, bsubtype, area_m2, c_lat, c_lon)
            e_base = elev_c if elev_c is not None else 2.0
            if is_apron or on_shore_poly:
                base_y = max(e_base + 0.28, 2.55)
            else:
                base_y = max(e_base + 0.28, 2.0)

            cr = int(math.floor((c_lat - min_lat) / CHUNK_LAT_DEG))
            cc = int(math.floor((c_lon - min_lon) / CHUNK_LON_DEG))
            chunk_lat = min_lat + (cr + 0.5) * CHUNK_LAT_DEG
            chunk_lon = min_lon + (cc + 0.5) * CHUNK_LON_DEG
            chunk_m_lon = m_lat * max(math.cos(math.radians(chunk_lat)), 0.3)
            off_e = (c_lon - chunk_lon) * chunk_m_lon
            off_n = (c_lat - chunk_lat) * m_lat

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
        center_lat = min_lat + (cr + 0.5) * CHUNK_LAT_DEG
        center_lon = min_lon + (cc + 0.5) * CHUNK_LON_DEG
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
    parser.add_argument("--lake", default="all", choices=["all", *CORRIDOR_SPECS.keys()])
    parser.add_argument("--refresh", action="store_true", help="Re-query remote Overture GeoParquet files.")
    args = parser.parse_args()
    lakes = tuple(CORRIDOR_SPECS.keys()) if args.lake == "all" else (args.lake,)
    for lake in lakes:
        build_lake_buildings(lake, refresh=args.refresh)


if __name__ == "__main__":
    main()
