"""Extract Overture Maps ground surfaces (land use, cover, parking, plazas) into quantized binary chunks."""

from __future__ import annotations

import argparse
import json
import math
import struct
import time
from pathlib import Path

import duckdb
import numpy as np
from shapely import Polygon, STRtree, from_wkb, unary_union
from shapely.geometry import box
from shapely.geometry.polygon import orient

from build_buildings import (
    CHUNK_LAT_DEG,
    CHUNK_LON_DEG,
    FALLBACK_RELEASE,
    LAKE_CORRIDORS,
    M_LAT,
    ROOT,
    STAC_CATALOG_URL,
    _clamp_i16,
    _configure_duckdb_http,
    _curl_json,
    _soo_local_st,
    lake_m_lon,
    load_bathy_corridor,
    load_shoreline_polys,
    load_shoreline_tree,
    load_water_mask_tree,
    point_in_shore_land,
    sample_elev,
    soo_pool_lift,
)

RAW_SURFACES_DIR = Path(__file__).resolve().parent / "raw" / "surfaces"
OUT_ROOT = ROOT / "public" / "data" / "surfaces"
MAGIC = 0x53535246  # "SSRF"

SIMPLIFY_TOL_DEG = 0.000018
MIN_AREA_COARSE_M2 = 180.0
MIN_AREA_DETAIL_M2 = 80.0
MAX_POLY_SPAN_M = 600.0
MAX_POLY_HOLES = 180
MAX_POLY_VERTS = 2000
MAX_SPLIT_DEPTH = 6

SURFACE_NAMES = (
    "urban",
    "residential",
    "commercial",
    "industrial",
    "brownfield",
    "railway",
    "wetland",
    "park",
    "forest",
    "beach",
    "pitch",
    "plaza",
    "parking",
)


def _discover_theme_urls(theme: str, bbox: dict[str, float]) -> tuple[str, list[str]]:
    release = FALLBACK_RELEASE
    try:
        catalog = _curl_json(STAC_CATALOG_URL)
        if isinstance(catalog.get("latest"), str) and catalog["latest"]:
            release = catalog["latest"]
    except Exception as exc:
        print(f"[surfaces] STAC root lookup failed ({exc}); using fallback release {release}")

    col_url = f"https://stac.overturemaps.org/{release}/base/{theme}/collection.json"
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
    return release, urls


def _build_theme_select(theme: str, url_list_sql: str, cols: set[str], bbox: dict[str, float]) -> str | None:
    sub_expr = "LOWER(COALESCE(CAST(subtype AS VARCHAR), ''))" if "subtype" in cols else "''"
    cls_expr = "LOWER(COALESCE(CAST(class AS VARCHAR), ''))" if "class" in cols else "''"

    if theme == "land_cover":
        case_sql = f"""
            CASE
              WHEN {sub_expr} = 'urban' THEN 0
              WHEN {sub_expr} = 'barren' THEN 4
              WHEN {sub_expr} = 'wetland' THEN 6
              WHEN {sub_expr} IN ('forest', 'shrub') THEN 8
              ELSE -1
            END
        """
    elif theme == "land_use":
        case_sql = f"""
            CASE
              WHEN {sub_expr} = 'pedestrian' THEN 11
              WHEN {sub_expr} = 'recreation' AND {cls_expr} IN ('pitch', 'track', 'stadium') THEN 10
              WHEN {sub_expr} = 'recreation' AND {cls_expr} IN ('playground', 'golf_course', 'park', 'recreation_ground') THEN 7
              WHEN {sub_expr} IN ('park', 'horticulture') THEN 7
              WHEN {sub_expr} = 'managed' AND {cls_expr} = 'grass' THEN 7
              WHEN {sub_expr} = 'agriculture' AND {cls_expr} = 'meadow' THEN 7
              WHEN {sub_expr} = 'forest' THEN 8
              WHEN {sub_expr} = 'transportation' AND {cls_expr} = 'railway' THEN 5
              WHEN {sub_expr} = 'transportation' THEN 3
              WHEN {sub_expr} = 'developed' AND {cls_expr} IN ('brownfield', 'construction', 'landfill', 'quarry', 'greenfield') THEN 4
              WHEN {sub_expr} = 'developed' AND {cls_expr} IN ('industrial', 'works', 'port', 'harbour', 'garages', 'military') THEN 3
              WHEN ({sub_expr} = 'developed' AND {cls_expr} IN ('commercial', 'retail', 'civic', 'institutional')) OR {sub_expr} = 'medical' THEN 2
              WHEN {sub_expr} IN ('residential', 'cemetery', 'religious', 'education') THEN 1
              ELSE -1
            END
        """
    elif theme == "infrastructure":
        case_sql = f"""
            CASE
              WHEN {cls_expr} = 'parking' THEN 12
              WHEN {cls_expr} IN ('apron', 'runway', 'pier', 'quay') THEN 3
              ELSE -1
            END
        """
    elif theme == "land":
        case_sql = f"""
            CASE
              WHEN {sub_expr} = 'sand' THEN 9
              WHEN {sub_expr} IN ('forest', 'shrub') THEN 8
              WHEN {sub_expr} = 'grass' THEN 7
              WHEN {sub_expr} = 'wetland' THEN 6
              WHEN {sub_expr} = 'rock' THEN 4
              ELSE -1
            END
        """
    else:
        return None

    return f"""
        SELECT
          ST_AsWKB(geometry) AS wkb,
          ({case_sql}) AS surf_cls,
          bbox.xmin AS xmin,
          bbox.ymin AS ymin,
          bbox.xmax AS xmax,
          bbox.ymax AS ymax
        FROM read_parquet([{url_list_sql}], hive_partitioning=false)
        WHERE bbox.xmin <= {float(bbox['east'])} AND bbox.xmax >= {float(bbox['west'])}
          AND bbox.ymin <= {float(bbox['north'])} AND bbox.ymax >= {float(bbox['south'])}
          AND ST_GeometryType(geometry) IN ('POLYGON', 'MULTIPOLYGON')
          AND ({case_sql}) >= 0
    """


def fetch_corridor_surfaces_parquet(cid: str, bbox: dict[str, float], cache_path: Path, refresh: bool) -> str:
    release_path = cache_path.with_suffix(".release.txt")
    if cache_path.exists() and not refresh:
        print(f"[surfaces] Using cached raw Overture parquet: {cache_path}")
        if release_path.exists():
            return release_path.read_text(encoding="utf-8").strip() or FALLBACK_RELEASE
        return FALLBACK_RELEASE

    cache_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = cache_path.with_suffix(".tmp.parquet")
    if tmp_path.exists():
        tmp_path.unlink()

    themes = ("land_use", "infrastructure", "land", "land_cover")
    theme_urls: dict[str, list[str]] = {}
    release = FALLBACK_RELEASE
    for theme in themes:
        rel, urls = _discover_theme_urls(theme, bbox)
        release = rel
        if urls:
            theme_urls[theme] = urls

    print(f"[surfaces] Querying Overture {release} base layers for {cid} ...")
    for use_ca in (True, False):
        con = duckdb.connect(":memory:")
        try:
            _configure_duckdb_http(con, use_ca=use_ca)
            selects: list[str] = []
            for theme, urls in theme_urls.items():
                url_list_sql = ", ".join("'" + u.replace("'", "''") + "'" for u in urls)
                desc = con.execute(
                    f"DESCRIBE SELECT * FROM read_parquet([{url_list_sql}], hive_partitioning=false) LIMIT 1"
                ).fetchall()
                cols = {str(r[0]) for r in desc}
                sel = _build_theme_select(theme, url_list_sql, cols, bbox)
                if sel:
                    selects.append(sel)
            if not selects:
                raise RuntimeError(f"No Overture base parquet datasets overlap {cid}")
            union_sql = "\nUNION ALL\n".join(selects)
            con.execute(
                f"COPY ({union_sql}) TO '{str(tmp_path).replace("'", "''")}' (FORMAT PARQUET, COMPRESSION ZSTD);"
            )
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
    print(f"[surfaces] Cached {cache_path.name} ({size_mb:.2f} MB)")
    return release


def _collect_polygons(geom: object) -> list[Polygon]:
    if geom is None or geom.is_empty:
        return []
    if geom.geom_type == "Polygon":
        return [geom]
    if hasattr(geom, "geoms"):
        out: list[Polygon] = []
        for part in geom.geoms:
            out.extend(_collect_polygons(part))
        return out
    return []


def _mask_to_union(
    mask: np.ndarray,
    ul_lat: float,
    ul_lon: float,
    dlat: float,
    dlon: float,
    r_offset: int,
    c_offset: int,
) -> object:
    """Convert a small boolean bathymetry sub-grid to a Shapely union via horizontal run-length boxes."""
    if not np.any(mask):
        return box(0, 0, 0, 0)
    boxes = []
    rows, cols = mask.shape
    for r in range(rows):
        row = mask[r]
        if not np.any(row):
            continue
        padded = np.concatenate(([False], row, [False]))
        starts = np.flatnonzero(~padded[:-1] & padded[1:])
        ends = np.flatnonzero(padded[:-1] & ~padded[1:])
        lat_top = ul_lat - (r_offset + r - 0.5) * dlat
        lat_bot = ul_lat - (r_offset + r + 0.5) * dlat
        for c0, c1 in zip(starts, ends):
            lon_l = ul_lon + (c_offset + int(c0) - 0.5) * dlon
            lon_r = ul_lon + (c_offset + int(c1) - 0.5) * dlon
            boxes.append(box(lon_l, lat_bot, lon_r, lat_top))
    return unary_union(boxes) if boxes else box(0, 0, 0, 0)


def _soo_lock_footprint_poly() -> Polygon:
    lat0, lon0 = 46.5026, -84.3490
    d2r = math.pi / 180.0
    r_earth = 6_371_000.0
    cos0 = math.cos(lat0 * d2r)
    ax_e, ax_n = math.sin(95.0 * d2r), math.cos(95.0 * d2r)
    st_e, st_n = math.cos(95.0 * d2r), -math.sin(95.0 * d2r)
    pts = []
    for s_val, t_val in ((-645.0, -475.0), (645.0, -475.0), (645.0, 220.0), (-645.0, 220.0)):
        e = s_val * ax_e + t_val * st_e
        n = s_val * ax_n + t_val * st_n
        pts.append((lon0 + e / (d2r * r_earth * cos0), lat0 + n / (d2r * r_earth)))
    return Polygon(pts)


def _tree_intersection_union(tree: STRtree | None, polys: list[Polygon], cbox: Polygon) -> object:
    if tree is None:
        return box(0, 0, 0, 0)
    hits = [polys[int(i)] for i in tree.query(cbox) if polys[int(i)].intersects(cbox)]
    return unary_union(hits).intersection(cbox) if hits else box(0, 0, 0, 0)


def _poly_area_m2(poly: Polygon, deg2_to_m2: float) -> float:
    return float(poly.area) * deg2_to_m2


def _split_oversized_poly(poly: Polygon, mid_lat: float, deg2_to_m2: float, depth: int = 0) -> list[Polygon]:
    """Recursively bisect only huge or ultra-complex polygons; runtime TerrainDraper handles slopes."""
    if depth >= MAX_SPLIT_DEPTH:
        return [poly]
    minx, miny, maxx, maxy = poly.bounds
    cos_l = max(math.cos(math.radians(mid_lat)), 0.3)
    width_m = (maxx - minx) * M_LAT * cos_l
    height_m = (maxy - miny) * M_LAT
    needs_split = (
        len(poly.interiors) > MAX_POLY_HOLES
        or len(poly.exterior.coords) > MAX_POLY_VERTS
        or width_m > MAX_POLY_SPAN_M
        or height_m > MAX_POLY_SPAN_M
    )
    if not needs_split:
        return [poly]

    if width_m >= height_m:
        midx = 0.5 * (minx + maxx)
        halves = (box(minx, miny, midx, maxy), box(midx, miny, maxx, maxy))
    else:
        midy = 0.5 * (miny + maxy)
        halves = (box(minx, miny, maxx, midy), box(minx, midy, maxx, maxy))

    out: list[Polygon] = []
    for half in halves:
        clipped = poly.intersection(half)
        for p in _collect_polygons(clipped):
            if _poly_area_m2(p, deg2_to_m2) >= 20.0:
                out.extend(_split_oversized_poly(p, mid_lat, deg2_to_m2, depth + 1))
    return out if out else [poly]


def build_lake_surfaces(lake: str, refresh: bool) -> None:
    t0 = time.perf_counter()
    corridors = LAKE_CORRIDORS[lake]
    min_lat = min(float(c["south"]) for c in corridors)
    min_lon = min(float(c["west"]) for c in corridors)
    world_m_lon = lake_m_lon(lake)

    shore_tree, shore_polys = load_shoreline_tree(lake)
    apron_tree, apron_polys = load_shoreline_polys(lake, ("islands", "coastalAprons"))
    struct_tree, struct_polys = load_shoreline_polys(lake, ("structures",))
    mask_tree, mask_polys = load_water_mask_tree(lake)
    soo_lock_poly = _soo_lock_footprint_poly() if lake == "soo" else None

    chunks: dict[tuple[int, int], list[tuple[int, list[tuple[int, int, int]], list[list[tuple[int, int, int]]]]]] = {}
    class_counts = {name: 0 for name in SURFACE_NAMES}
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
        cache_path = RAW_SURFACES_DIR / f"{cid}.parquet"
        rel = fetch_corridor_surfaces_parquet(cid, bbox, cache_path, refresh=refresh)
        releases.add(rel)

        bathy = load_bathy_corridor(lake, bbox)
        cr_min = int(math.floor((bbox["south"] - min_lat) / CHUNK_LAT_DEG))
        cr_max = int(math.floor((bbox["north"] - min_lat) / CHUNK_LAT_DEG))
        cc_min = int(math.floor((bbox["west"] - min_lon) / CHUNK_LON_DEG))
        cc_max = int(math.floor((bbox["east"] - min_lon) / CHUNK_LON_DEG))

        con = duckdb.connect(":memory:")
        cur = con.execute(
            f"""
            SELECT wkb, surf_cls, xmin, ymin, xmax, ymax
            FROM read_parquet('{str(cache_path).replace("'", "''")}')
            """
        )

        # Bin geometry per chunk and surf_cls
        chunk_bins: dict[tuple[int, int], dict[int, list[Polygon]]] = {}
        while True:
            batch = cur.fetchmany(5_000)
            if not batch:
                break
            for wkb, surf_cls, xmin, ymin, xmax, ymax in batch:
                raw_count += 1
                if wkb is None or xmin is None or ymin is None or xmax is None or ymax is None:
                    continue
                if float(xmax) < bbox["west"] or float(xmin) > bbox["east"]:
                    continue
                if float(ymax) < bbox["south"] or float(ymin) > bbox["north"]:
                    continue
                geom = from_wkb(bytes(wkb))
                if not geom.is_valid:
                    geom = geom.buffer(0)
                polys = _collect_polygons(geom)
                if not polys:
                    continue
                cls_id = int(surf_cls)
                b0 = max(cr_min, int(math.floor((max(bbox["south"], float(ymin)) - min_lat) / CHUNK_LAT_DEG)))
                b1 = min(cr_max, int(math.floor((min(bbox["north"], float(ymax)) - min_lat) / CHUNK_LAT_DEG)))
                c0 = max(cc_min, int(math.floor((max(bbox["west"], float(xmin)) - min_lon) / CHUNK_LON_DEG)))
                c1 = min(cc_max, int(math.floor((min(bbox["east"], float(xmax)) - min_lon) / CHUNK_LON_DEG)))
                for cr in range(b0, b1 + 1):
                    clat0 = min_lat + cr * CHUNK_LAT_DEG
                    clat1 = clat0 + CHUNK_LAT_DEG
                    for cc in range(c0, c1 + 1):
                        clon0 = min_lon + cc * CHUNK_LON_DEG
                        clon1 = clon0 + CHUNK_LON_DEG
                        cbox = box(clon0, clat0, clon1, clat1)
                        bin_cls = chunk_bins.setdefault((cr, cc), {}).setdefault(cls_id, [])
                        for p in polys:
                            if p.intersects(cbox):
                                bin_cls.append(p)
        con.close()

        ul_lat = bathy["ulLat"]
        ul_lon = bathy["ulLon"]
        dlat = bathy["dLat"]
        dlon = bathy["dLon"]
        r_off = bathy["r0"]
        c_off = bathy["c0"]
        patch = bathy["patch"]
        coastal_band = bathy["coastalBand"]

        for (cr, cc), by_cls in sorted(chunk_bins.items()):
            clat0 = max(bbox["south"], min_lat + cr * CHUNK_LAT_DEG)
            clat1 = min(bbox["north"], min_lat + (cr + 1) * CHUNK_LAT_DEG)
            clon0 = max(bbox["west"], min_lon + cc * CHUNK_LON_DEG)
            clon1 = min(bbox["east"], min_lon + (cc + 1) * CHUNK_LON_DEG)
            if clat0 >= clat1 or clon0 >= clon1:
                continue

            pr0 = max(0, int(math.floor((ul_lat - clat1) / dlat)) - r_off - 1)
            pr1 = min(patch.shape[0], int(math.ceil((ul_lat - clat0) / dlat)) - r_off + 2)
            pc0 = max(0, int(math.floor((clon0 - ul_lon) / dlon)) - c_off - 1)
            pc1 = min(patch.shape[1], int(math.ceil((clon1 - ul_lon) / dlon)) - c_off + 2)
            if pr0 >= pr1 or pc0 >= pc1:
                continue

            coastal_sub = coastal_band[pr0:pr1, pc0:pc1]
            if not np.any(coastal_sub):
                continue

            cbox = box(clon0, clat0, clon1, clat1)
            coastal_geom = _mask_to_union(coastal_sub, ul_lat, ul_lon, dlat, dlon, r_off + pr0, c_off + pc0).intersection(cbox)
            if coastal_geom.is_empty:
                continue

            apron_clip = _tree_intersection_union(apron_tree, apron_polys, cbox)
            patch_sub = patch[pr0:pr1, pc0:pc1]
            water_mask = (~np.isfinite(patch_sub)) | (patch_sub < 0.0)
            bathy_water_geom = _mask_to_union(
                water_mask, ul_lat, ul_lon, dlat, dlon, r_off + pr0, c_off + pc0
            ).intersection(cbox)
            if not bathy_water_geom.is_empty and not apron_clip.is_empty:
                bathy_water_geom = bathy_water_geom.difference(apron_clip)
            if not bathy_water_geom.is_empty:
                bathy_water_geom = bathy_water_geom.buffer(0.000005, quad_segs=1)

            wmask_geom = _tree_intersection_union(mask_tree, mask_polys, cbox)
            if not wmask_geom.is_empty and not apron_clip.is_empty:
                wmask_geom = wmask_geom.difference(apron_clip)
            if not wmask_geom.is_empty:
                wmask_geom = wmask_geom.buffer(0.000005, quad_segs=1)

            struct_geom = _tree_intersection_union(struct_tree, struct_polys, cbox)

            land_clip = coastal_geom
            for cut in (bathy_water_geom, wmask_geom, struct_geom):
                if not cut.is_empty:
                    land_clip = land_clip.difference(cut)
            if soo_lock_poly is not None and soo_lock_poly.intersects(cbox):
                land_clip = land_clip.difference(soo_lock_poly)
            if land_clip.is_empty:
                continue

            mid_lat = 0.5 * (clat0 + clat1)
            cos_mid = max(math.cos(math.radians(mid_lat)), 0.3)
            deg2_to_m2 = (M_LAT * M_LAT) * cos_mid

            center_lat = struct.unpack("<f", struct.pack("<f", min_lat + (cr + 0.5) * CHUNK_LAT_DEG))[0]
            center_lon = struct.unpack("<f", struct.pack("<f", min_lon + (cc + 0.5) * CHUNK_LON_DEG))[0]

            def to_dm_ring(coords: object) -> list[tuple[int, int]]:
                raw_pts = list(coords)[:-1]
                out_dm: list[tuple[int, int]] = []
                for vlon, vlat in raw_pts:
                    vx_dm = _clamp_i16((float(vlon) - center_lon) * world_m_lon * 10.0)
                    vn_dm = _clamp_i16((float(vlat) - center_lat) * M_LAT * 10.0)
                    if not out_dm or out_dm[-1] != (vx_dm, vn_dm):
                        out_dm.append((vx_dm, vn_dm))
                if len(out_dm) >= 2 and out_dm[-1] == out_dm[0]:
                    out_dm.pop()
                return out_dm

            def elev_at_dm(vx_dm: int, vn_dm: int) -> int:
                vlon = center_lon + (vx_dm * 0.1) / world_m_lon
                vlat = center_lat + (vn_dm * 0.1) / M_LAT
                elev = sample_elev(bathy, vlat, vlon)
                on_shore = point_in_shore_land(shore_tree, shore_polys, vlon, vlat)
                e_val = elev if elev is not None else 0.0
                base_elev = max(e_val + 0.28, 2.55) if on_shore else (e_val + 0.28)
                base_y = base_elev + soo_pool_lift(lake, vlat, vlon)
                return _clamp_i16(base_y * 10.0)

            def encode_dm_ring(coords: object) -> list[tuple[int, int, int]]:
                ring_xy = [(int(round(x)), int(round(y))) for x, y in list(coords)[:-1]]
                clean_xy: list[tuple[int, int]] = []
                for pt in ring_xy:
                    if not clean_xy or clean_xy[-1] != pt:
                        clean_xy.append(pt)
                if len(clean_xy) >= 2 and clean_xy[-1] == clean_xy[0]:
                    clean_xy.pop()
                return [(vx_dm, vn_dm, elev_at_dm(vx_dm, vn_dm)) for vx_dm, vn_dm in clean_xy]

            occupied = box(0, 0, 0, 0)
            chunk_list = chunks.setdefault((cr, cc), [])

            for cls_id in range(len(SURFACE_NAMES) - 1, -1, -1):
                raw_polys = by_cls.get(cls_id)
                if not raw_polys:
                    continue
                geom = unary_union(raw_polys).intersection(land_clip)
                if not occupied.is_empty:
                    geom = geom.difference(occupied)
                if geom.is_empty:
                    continue

                simp = geom.simplify(SIMPLIFY_TOL_DEG, preserve_topology=True)
                if not wmask_geom.is_empty and simp.intersects(wmask_geom):
                    simp = simp.difference(wmask_geom)
                if not bathy_water_geom.is_empty and simp.intersects(bathy_water_geom):
                    simp = simp.difference(bathy_water_geom)
                if soo_lock_poly is not None and simp.intersects(soo_lock_poly):
                    simp = simp.difference(soo_lock_poly)
                min_area_m2 = MIN_AREA_COARSE_M2 if cls_id <= 4 else MIN_AREA_DETAIL_M2
                kept_for_cls: list[Polygon] = []
                for p in _collect_polygons(simp):
                    if _poly_area_m2(p, deg2_to_m2) >= min_area_m2:
                        kept_for_cls.append(p)
                if not kept_for_cls:
                    continue

                kept_geom = unary_union(kept_for_cls)
                occupied = kept_geom if occupied.is_empty else occupied.union(kept_geom)

                for kp in kept_for_cls:
                    for sub_p in _split_oversized_poly(kp, mid_lat, deg2_to_m2):
                        outer_dm = to_dm_ring(sub_p.exterior.coords)
                        if len(outer_dm) < 3 or len(outer_dm) > 65535:
                            continue
                        holes_dm: list[list[tuple[int, int]]] = []
                        for hole in sub_p.interiors:
                            if len(holes_dm) >= 255:
                                break
                            hole_poly = Polygon(hole)
                            is_water_hole = (
                                (not wmask_geom.is_empty and hole_poly.intersects(wmask_geom))
                                or (not bathy_water_geom.is_empty and hole_poly.intersects(bathy_water_geom))
                            )
                            if not is_water_hole and _poly_area_m2(hole_poly, deg2_to_m2) < min_area_m2:
                                continue
                            h_dm = to_dm_ring(hole.coords)
                            if 3 <= len(h_dm) <= 65535:
                                holes_dm.append(h_dm)

                        dm_poly = Polygon(outer_dm, holes_dm)
                        needs_repair = (not dm_poly.is_valid) or any(
                            dm_poly.exterior.distance(h) < 0.15 for h in dm_poly.interiors
                        )
                        if not needs_repair and len(dm_poly.interiors) > 1:
                            ints = list(dm_poly.interiors)
                            for hi in range(len(ints)):
                                if any(ints[hi].distance(ints[hj]) < 0.15 for hj in range(hi + 1, len(ints))):
                                    needs_repair = True
                                    break
                        dm_parts = _collect_polygons(dm_poly.buffer(0)) if needs_repair else [dm_poly]

                        for dp in dm_parts:
                            if float(dp.area) * 0.01 < 20.0:
                                continue
                            dp = orient(dp, 1.0)
                            rp_dm = dp.representative_point()
                            rp_lon = center_lon + (float(rp_dm.x) * 0.1) / world_m_lon
                            rp_lat = center_lat + (float(rp_dm.y) * 0.1) / M_LAT
                            if not point_in_shore_land(shore_tree, shore_polys, rp_lon, rp_lat):
                                rp_elev = sample_elev(bathy, rp_lat, rp_lon)
                                if rp_elev is None or rp_elev < 0.0:
                                    continue

                            outer_enc = encode_dm_ring(dp.exterior.coords)
                            if len(outer_enc) < 3 or len(outer_enc) > 65535:
                                continue
                            holes_enc: list[list[tuple[int, int, int]]] = []
                            for h in dp.interiors:
                                if len(holes_enc) >= 255:
                                    break
                                h_enc = encode_dm_ring(h.coords)
                                if 3 <= len(h_enc) <= 65535:
                                    holes_enc.append(h_enc)
                            chunk_list.append((cls_id, outer_enc, holes_enc))
                            class_counts[SURFACE_NAMES[cls_id]] += 1
                            kept_count += 1

    out_dir = OUT_ROOT / lake
    out_dir.mkdir(parents=True, exist_ok=True)
    for old_bin in out_dir.glob("s_*.bin"):
        old_bin.unlink()

    chunk_metas: list[dict[str, object]] = []
    total_bytes = 0
    for (cr, cc), items in sorted(chunks.items()):
        if not items:
            continue
        center_lat = struct.unpack("<f", struct.pack("<f", min_lat + (cr + 0.5) * CHUNK_LAT_DEG))[0]
        center_lon = struct.unpack("<f", struct.pack("<f", min_lon + (cc + 0.5) * CHUNK_LON_DEG))[0]
        buf = bytearray()
        buf.extend(struct.pack("<IIff", MAGIC, len(items), center_lat, center_lon))
        for cls_id, outer_verts, hole_list in items:
            buf.extend(struct.pack("<BBH", cls_id, len(hole_list), len(outer_verts)))
            for vx, vn, vy in outer_verts:
                buf.extend(struct.pack("<hhh", vx, vn, vy))
            for h_verts in hole_list:
                buf.extend(struct.pack("<H", len(h_verts)))
                for vx, vn, vy in h_verts:
                    buf.extend(struct.pack("<hhh", vx, vn, vy))

        fname = f"s_{cr}_{cc}.bin"
        (out_dir / fname).write_bytes(buf)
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
        "totalPolygons": kept_count,
        "classes": class_counts,
        "chunks": chunk_metas,
    }
    (out_dir / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    elapsed = time.perf_counter() - t0
    print(
        f"[surfaces] {lake}: {kept_count:,} polys from {raw_count:,} raw -> "
        f"{len(chunk_metas)} chunks ({total_bytes / (1024 * 1024):.2f} MB) in {elapsed:.1f}s"
    )


def main() -> None:
    parser = argparse.ArgumentParser(description="Build streamed Overture shoreline surface chunks for ShipSim.")
    parser.add_argument("--lake", default="all", choices=["all", *LAKE_CORRIDORS.keys()])
    parser.add_argument("--refresh", action="store_true", help="Re-query remote Overture GeoParquet files.")
    args = parser.parse_args()
    lakes = tuple(LAKE_CORRIDORS.keys()) if args.lake == "all" else (args.lake,)
    for lake in lakes:
        build_lake_surfaces(lake, refresh=args.refresh)


if __name__ == "__main__":
    main()
