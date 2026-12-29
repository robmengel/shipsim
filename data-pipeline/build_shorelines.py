"""Extract simplified NOAA ENC and cached OSM vector coastlines, islands, and harbor structures."""

from __future__ import annotations

import argparse
import json
import math
import re
import struct
import subprocess
import time
from pathlib import Path

import numpy as np
import pyogrio
from shapely import from_wkb, unary_union
from shapely.geometry import GeometryCollection, LineString, Point, Polygon, box
from shapely.geometry.polygon import orient
from shapely.ops import polygonize
from shapely.strtree import STRtree

from build_tiles import (
    LAKE_SPECS,
    RAW_DIR,
    WELLAND_LOCK_SLOTS,
    WELLAND_CHANNEL_WAYPOINTS,
    WELLAND_FLIGHT_EAST_WAYPOINTS,
    WELLAND_FLIGHT_WEST_WAYPOINTS,
    parse_hdr,
)
from enc_config import ENC_ROOT, LAKE_ENC_CELLS, PORT_SHORELINE_BOXES

ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = ROOT / "public" / "data" / "shorelines"
OSM_CACHE_PATH = Path(__file__).resolve().parent / "osm_canadian_ports.json"
OSM_RAW_DIR = Path(__file__).resolve().parent / "raw" / "osm"

LAKE_ORDER = ("stclair", "soo", "erie", "huron", "michigan", "superior", "ontario", "welland")
OSM_REL_URL = "https://api.openstreetmap.org/api/0.6/relation/{rel_id}/full.json"
OSM_MAP_URL = "https://api.openstreetmap.org/api/0.6/map.json?bbox={w:.5f},{s:.5f},{e:.5f},{n:.5f}"

MIN_POLY_AREA_DEG2 = 4e-9
MIN_STRUCT_AREA_DEG2 = 5e-8
MIN_STRUCT_LINE_LEN_DEG = 0.00035
ISLAND_MAX_AREA_DEG2 = 0.006
COASTAL_APRON_DEG = 0.00085
WALL_WATER_BUFFER_DEG = 0.00012
STRUCT_HALF_WIDTH_DEG = 0.00007
SIMPLIFY_TOL_DEG = 0.00005
MIN_WALL_LEN_DEG = 0.00003
WATER_MASK_DEG = 0.0014
WATER_MASK_SIMPLIFY_DEG = 0.00007

_REL_WAYS_CACHE: dict[int, list[LineString]] = {}


def _collect_polygons(geom: object, min_area: float = MIN_POLY_AREA_DEG2) -> list[Polygon]:
    if geom is None or geom.is_empty:
        return []
    parts = getattr(geom, "geoms", [geom])
    out: list[Polygon] = []
    for part in parts:
        if part.geom_type == "Polygon":
            if part.area >= min_area:
                out.append(orient(part, 1.0))
        elif hasattr(part, "geoms"):
            out.extend(_collect_polygons(part, min_area=min_area))
    return out


def _collect_lines(geom: object) -> list[LineString]:
    if geom is None or geom.is_empty:
        return []
    parts = getattr(geom, "geoms", [geom])
    out: list[LineString] = []
    for part in parts:
        if part.geom_type == "LineString":
            if part.length >= MIN_WALL_LEN_DEG and len(part.coords) >= 2:
                out.append(part)
        elif hasattr(part, "geoms"):
            out.extend(_collect_lines(part))
    return out


def _ring_to_latlon(coords: object) -> list[list[float]]:
    return [[round(float(lat), 6), round(float(lon), 6)] for lon, lat in coords]


def _serialize_polys(polys: list[Polygon]) -> list[dict]:
    out: list[dict] = []
    for poly in polys:
        entry: dict[str, object] = {"outer": _ring_to_latlon(poly.exterior.coords)}
        if poly.interiors:
            entry["holes"] = [_ring_to_latlon(ring.coords) for ring in poly.interiors]
        out.append(entry)
    return out


def _extract_shoreline_layers(
    land: object,
    water: object,
    structures: object,
    clip_box: Polygon,
    water_mask_exclude: object | None = None,
) -> dict[str, object]:
    b = clip_box.bounds
    inner_box = box(b[0] + 0.001, b[1] + 0.001, b[2] - 0.001, b[3] - 0.001)

    islands_raw: list[Polygon] = []
    mainland_raw: list[Polygon] = []
    for poly in _collect_polygons(land):
        if poly.area < ISLAND_MAX_AREA_DEG2 and inner_box.contains(poly):
            islands_raw.append(poly)
        else:
            mainland_raw.append(poly)

    coastal_band = water.buffer(COASTAL_APRON_DEG, quad_segs=3)
    mainland_apron = unary_union(mainland_raw).intersection(coastal_band)

    islands_simp = _collect_polygons(unary_union(islands_raw).simplify(SIMPLIFY_TOL_DEG, preserve_topology=True))
    apron_geom = mainland_apron.simplify(SIMPLIFY_TOL_DEG, preserve_topology=True)
    apron_polys = _collect_polygons(apron_geom)
    struct_polys = _collect_polygons(
        unary_union(structures).intersection(clip_box).simplify(SIMPLIFY_TOL_DEG, preserve_topology=True),
        min_area=MIN_STRUCT_AREA_DEG2,
    )

    water_touch = water.buffer(WALL_WATER_BUFFER_DEG, quad_segs=2)
    wall_geom = apron_geom.boundary.intersection(water_touch).intersection(inner_box)
    mainland_walls = _collect_lines(wall_geom)

    shore_all = unary_union([land, structures])
    water_band = shore_all.buffer(WATER_MASK_DEG, quad_segs=1)
    wm_geom = water.intersection(water_band)
    if water_mask_exclude is not None:
        wm_geom = wm_geom.difference(water_mask_exclude)
    water_mask_polys = _collect_polygons(wm_geom.simplify(WATER_MASK_SIMPLIFY_DEG, preserve_topology=True))

    return {
        "islands": _serialize_polys(islands_simp),
        "coastalAprons": _serialize_polys(apron_polys),
        "structures": _serialize_polys(struct_polys),
        "mainlandWalls": [_ring_to_latlon(line.coords) for line in mainland_walls],
        "waterMask": _serialize_polys(water_mask_polys),
    }


def _extract_enc_box(lake: str, spec: dict[str, object]) -> dict[str, object]:
    clip_box = box(float(spec["west"]), float(spec["south"]), float(spec["east"]), float(spec["north"]))
    bbox = clip_box.bounds
    cells = LAKE_ENC_CELLS[lake]

    us4_lnd: list[object] = []
    us4_dep: list[object] = []
    us4_drg: list[object] = []
    us4_struct_poly: list[object] = []
    us4_struct_line: list[object] = []

    us5_lnd: list[object] = []
    us5_dep: list[object] = []
    us5_drg: list[object] = []
    us5_struct_poly: list[object] = []
    us5_struct_line: list[object] = []

    for cell in cells:
        path = ENC_ROOT / cell / f"{cell}.000"
        if not path.exists():
            raise FileNotFoundError(f"Missing NOAA ENC {path}. Run fetch_bathymetry.py --lake {lake} first.")
        is_us5 = cell.startswith(("US5", "CA5", "US6", "CA6"))
        lnd_dst = us5_lnd if is_us5 else us4_lnd
        dep_dst = us5_dep if is_us5 else us4_dep
        drg_dst = us5_drg if is_us5 else us4_drg
        sp_dst = us5_struct_poly if is_us5 else us4_struct_poly
        sl_dst = us5_struct_line if is_us5 else us4_struct_line
        available = {str(row[0]) for row in pyogrio.list_layers(path)}

        if "LNDARE" in available:
            _, _, geoms, _ = pyogrio.raw.read(path, layer="LNDARE", bbox=bbox)
            for g in geoms:
                if g is not None:
                    geom = from_wkb(g)
                    if not geom.is_empty:
                        lnd_dst.append(geom)

        if "SLCONS" in available:
            _, _, geoms, _ = pyogrio.raw.read(path, layer="SLCONS", bbox=bbox)
            for g in geoms:
                if g is None:
                    continue
                geom = from_wkb(g)
                if geom.is_empty:
                    continue
                if geom.geom_type in ("Polygon", "MultiPolygon"):
                    sp_dst.append(geom)
                    lnd_dst.append(geom)
                elif geom.geom_type in ("LineString", "MultiLineString"):
                    sl_dst.append(geom)

        if "DEPARE" in available:
            meta, _, geoms, cols = pyogrio.raw.read(path, layer="DEPARE", bbox=bbox)
            fields = list(meta["fields"])
            d1_idx = fields.index("DRVAL1") if "DRVAL1" in fields else None
            for i, g in enumerate(geoms):
                if g is None:
                    continue
                v1 = cols[d1_idx][i] if d1_idx is not None else None
                if v1 is None or not math.isfinite(float(v1)):
                    continue
                geom = from_wkb(g)
                if not geom.is_empty:
                    dep_dst.append(geom)

        if "DRGARE" in available:
            _, _, geoms, _ = pyogrio.raw.read(path, layer="DRGARE", bbox=bbox)
            for g in geoms:
                if g is None:
                    continue
                geom = from_wkb(g)
                if not geom.is_empty:
                    drg_dst.append(geom)
                    dep_dst.append(geom)

    l4 = unary_union(us4_lnd)
    d4 = unary_union(us4_dep)
    l5 = unary_union(us5_lnd)
    d5 = unary_union(us5_dep)
    drgare = unary_union(us4_drg + us5_drg)

    land = l4.difference(d5).union(l5).intersection(clip_box)
    water = d4.difference(l4).difference(l5).union(d5.difference(l5)).intersection(clip_box)

    # Offshore piers & breakwaters extend into water past LNDARE while staying clear of dredged canals.
    line_slc = unary_union(us4_struct_line + us5_struct_line).intersection(clip_box)
    jutting_lines = line_slc.difference(land.buffer(0.00005))
    jutting_segs = [ln for ln in _collect_lines(jutting_lines) if ln.length >= MIN_STRUCT_LINE_LEN_DEG]
    buffered_piers = (
        unary_union(jutting_segs).buffer(STRUCT_HALF_WIDTH_DEG, quad_segs=2).intersection(water).difference(drgare)
        if jutting_segs
        else GeometryCollection()
    )
    struct_polys = unary_union(us4_struct_poly + us5_struct_poly).intersection(clip_box).difference(drgare)
    structures = unary_union([struct_polys, buffered_piers])

    # Avoid enclosing breakwaters twice inside water minus structures.
    water = water.difference(structures)
    water_mask_exclude = None
    if lake == "soo":
        lat0, lon0 = 46.5026, -84.3490
        d2r = math.pi / 180.0
        r_earth = 6_371_000.0
        cos_lat0 = math.cos(lat0 * d2r)
        ax_e, ax_n = math.sin(95.0 * d2r), math.cos(95.0 * d2r)
        st_e, st_n = math.cos(95.0 * d2r), -math.sin(95.0 * d2r)

        def st_poly(s0: float, s1: float, t0: float, t1: float) -> Polygon:
            pts = []
            for s_val, t_val in ((s0, t0), (s1, t0), (s1, t1), (s0, t1)):
                e = s_val * ax_e + t_val * st_e
                n = s_val * ax_n + t_val * st_n
                pts.append((lon0 + e / (d2r * r_earth * cos_lat0), lat0 + n / (d2r * r_earth)))
            return Polygon(pts)

        water_mask_exclude = st_poly(-645.0, 645.0, -475.0, 220.0)
        soo_mask = unary_union([water_mask_exclude, box(-84.3693, 46.50255, -84.3550, 46.50338)])
        land = land.difference(soo_mask)
        structures = structures.difference(soo_mask)
    return _extract_shoreline_layers(land, water, structures, clip_box, water_mask_exclude=water_mask_exclude)


def _load_osm_relation_ways(rel_id: int) -> list[LineString]:
    if rel_id in _REL_WAYS_CACHE:
        return _REL_WAYS_CACHE[rel_id]

    OSM_RAW_DIR.mkdir(parents=True, exist_ok=True)
    cache_path = OSM_RAW_DIR / f"rel_{rel_id}.json"
    if not cache_path.exists():
        part_path = OSM_RAW_DIR / f"rel_{rel_id}.json.part"
        url = OSM_REL_URL.format(rel_id=rel_id)
        print(f"[osm] Downloading relation {rel_id} from api.openstreetmap.org ...")
        res = subprocess.run(
            [
                "curl",
                "-sSfL",
                "--max-time",
                "60",
                "-H",
                "User-Agent: shipsim/0.1 (Great Lakes simulator)",
                "-o",
                str(part_path),
                url,
            ],
            capture_output=True,
            text=True,
        )
        if res.returncode != 0:
            part_path.unlink(missing_ok=True)
            raise RuntimeError(f"Failed downloading OSM relation {rel_id}: {res.stderr.strip()}")
        part_path.replace(cache_path)

    payload = json.loads(cache_path.read_text(encoding="utf-8"))
    els = payload.get("elements", [])
    nodes: dict[int, tuple[float, float]] = {
        int(el["id"]): (float(el["lon"]), float(el["lat"]))
        for el in els
        if el.get("type") == "node"
    }
    ways: list[LineString] = []
    for el in els:
        if el.get("type") != "way":
            continue
        coords = [nodes[int(nid)] for nid in el.get("nodes", []) if int(nid) in nodes]
        if len(coords) >= 2:
            ways.append(LineString(coords))
    _REL_WAYS_CACHE[rel_id] = ways
    return ways


def _append_valid_poly(dst: list[Polygon], coords: list[tuple[float, float]]) -> None:
    p = Polygon(coords)
    if not p.is_valid:
        p = p.buffer(0)
    if p.is_empty:
        return
    if p.geom_type == "Polygon":
        dst.append(p)
    elif hasattr(p, "geoms"):
        for sub in p.geoms:
            if sub.geom_type == "Polygon" and not sub.is_empty:
                dst.append(sub)


def _fetch_osm_map_box(
    w: float, s: float, e: float, n: float, depth: int = 0
) -> tuple[list[Polygon], list[Polygon], list[LineString]]:
    OSM_RAW_DIR.mkdir(parents=True, exist_ok=True)
    cache_path = OSM_RAW_DIR / f"map_{w:.5f}_{s:.5f}_{e:.5f}_{n:.5f}.json"

    if cache_path.exists():
        payload = json.loads(cache_path.read_text(encoding="utf-8"))
    else:
        url = OSM_MAP_URL.format(w=w, s=s, e=e, n=n)
        res = subprocess.run(
            [
                "curl",
                "-sS",
                "-w",
                "\n%{http_code}",
                "--max-time",
                "30",
                "-H",
                "User-Agent: shipsim/0.1 (Great Lakes simulator)",
                url,
            ],
            capture_output=True,
        )
        if res.returncode != 0:
            raise RuntimeError(f"curl error fetching OSM map bbox ({w},{s},{e},{n}): {res.stderr.decode(errors='ignore')}")
        body, _, code_bytes = res.stdout.rpartition(b"\n")
        status = code_bytes.decode(errors="ignore").strip()
        if status == "400":
            if depth < 3:
                mx, my = (w + e) * 0.5, (s + n) * 0.5
                sw_all: list[Polygon] = []
                sp_all: list[Polygon] = []
                sl_all: list[LineString] = []
                for qw, qs, qe, qn in ((w, s, mx, my), (mx, s, e, my), (w, my, mx, n), (mx, my, e, n)):
                    time.sleep(0.5)
                    sw, sp, sl = _fetch_osm_map_box(qw, qs, qe, qn, depth + 1)
                    sw_all.extend(sw)
                    sp_all.extend(sp)
                    sl_all.extend(sl)
                return sw_all, sp_all, sl_all
            print(f"[osm] Warning: skipping dense bbox ({w:.4f},{s:.4f},{e:.4f},{n:.4f}) after depth {depth} HTTP 400")
            return [], [], []
        if status != "200":
            raise RuntimeError(f"OSM map API returned HTTP {status} for ({w},{s},{e},{n}): {body[:200]!r}")
        part_path = cache_path.with_suffix(".json.part")
        part_path.write_bytes(body)
        part_path.replace(cache_path)
        payload = json.loads(body.decode("utf-8"))

    els = payload.get("elements", [])
    nodes: dict[int, tuple[float, float]] = {
        int(el["id"]): (float(el["lon"]), float(el["lat"]))
        for el in els
        if el.get("type") == "node"
    }
    small_water: list[Polygon] = []
    struct_polys: list[Polygon] = []
    struct_lines: list[LineString] = []
    for el in els:
        if el.get("type") != "way":
            continue
        tags = el.get("tags", {})
        man_made = tags.get("man_made")
        nat = tags.get("natural")
        if man_made not in ("breakwater", "pier", "mole", "groyne") and nat != "water":
            continue
        coords = [nodes[int(nid)] for nid in el.get("nodes", []) if int(nid) in nodes]
        if len(coords) < 2:
            continue
        if man_made in ("breakwater", "pier", "mole", "groyne"):
            if len(coords) >= 4 and coords[0] == coords[-1]:
                _append_valid_poly(struct_polys, coords)
            else:
                struct_lines.append(LineString(coords))
        elif nat == "water" and len(coords) >= 4 and coords[0] == coords[-1]:
            _append_valid_poly(small_water, coords)
    return small_water, struct_polys, struct_lines


def _load_dem(dataset: str) -> tuple[np.memmap, float, float, float, float, float]:
    hdr = parse_hdr(RAW_DIR / f"{dataset}_lld" / f"{dataset}_lld.hdr")
    nrows, ncols = int(hdr["NROWS"]), int(hdr["NCOLS"])
    grid = np.memmap(RAW_DIR / f"{dataset}_lld" / f"{dataset}_lld.flt", dtype="<f4", mode="r", shape=(nrows, ncols))
    return grid, float(hdr["ULXMAP"]), float(hdr["ULYMAP"]), float(hdr["XDIM"]), float(hdr["YDIM"]), float(hdr["NODATA"])


def _extract_osm_seamarks_from_cache(boxes: tuple[dict[str, object], ...]) -> list[dict[str, object]]:
    """Extract OpenSeaMap / OSM seamark:* buoys, beacons, and pierhead lights from cached map boxes."""
    markers: list[dict[str, object]] = []
    seen: set[tuple[str, int, int]] = set()
    valid_types = {
        "buoy_lateral": ("buoy", None),
        "beacon_lateral": ("beacon", "pole"),
        "light_minor": ("beacon", "pole"),
        "light_major": ("beacon", "tower"),
        "buoy_safe_water": ("buoy", "spar"),
        "buoy_cardinal": ("buoy", "spar"),
        "buoy_special_purpose": ("buoy", "can"),
    }
    for spec in boxes:
        for hw, hs, he, hn in spec.get("osm_harbor_boxes", ()):
            cache_path = OSM_RAW_DIR / f"map_{float(hw):.5f}_{float(hs):.5f}_{float(he):.5f}_{float(hn):.5f}.json"
            if not cache_path.exists():
                continue
            payload = json.loads(cache_path.read_text(encoding="utf-8"))
            for el in payload.get("elements", []):
                if el.get("type") != "node":
                    continue
                tags = el.get("tags", {})
                stype = str(tags.get("seamark:type", ""))
                if stype not in valid_types:
                    continue
                kind, def_shape = valid_types[stype]
                lat, lon = float(el["lat"]), float(el["lon"])
                br, bc = int(round(lat / 0.00018)), int(round(lon / 0.00024))
                if (kind, br, bc) in seen:
                    continue
                seen.add((kind, br, bc))
                raw_col = (
                    tags.get("seamark:buoy_lateral:colour")
                    or tags.get("seamark:beacon_lateral:colour")
                    or tags.get("seamark:light:colour")
                    or "white"
                )
                color = raw_col if raw_col in ("red", "green", "yellow", "white") else "white"
                lcol = tags.get("seamark:light:colour")
                lit = bool(lcol or stype in ("light_minor", "light_major"))
                entry: dict[str, object] = {
                    "lat": round(lat, 5),
                    "lon": round(lon, 5),
                    "kind": kind,
                    "color": color,
                }
                if lit:
                    entry["lit"] = True
                    if lcol in ("red", "green", "yellow", "white") and lcol != color:
                        entry["lightColor"] = lcol
                shape = def_shape or ("nun" if color == "red" else "can")
                entry["shape"] = shape
                char = tags.get("seamark:light:character")
                if char:
                    entry["rhythm"] = str(char)
                per = tags.get("seamark:light:period")
                if per:
                    try:
                        entry["period"] = float(per)
                    except ValueError:
                        pass
                markers.append(entry)
    return markers


def _welland_water_corridor_poly() -> object:
    """Guaranteed continuous Welland Canal water corridor matching dredged centerline."""
    lines = [
        LineString([(lon, lat) for lat, lon in WELLAND_CHANNEL_WAYPOINTS]),
        LineString([(lon, lat) for lat, lon in WELLAND_FLIGHT_WEST_WAYPOINTS]),
        LineString([(lon, lat) for lat, lon in WELLAND_FLIGHT_EAST_WAYPOINTS]),
    ]
    return unary_union(lines).buffer(0.00048, quad_segs=2)


def _welland_lock_masks() -> object:
    """Mask out engineered 3D lock complexes in Welland so ShorelineMesh never fights LockMesh."""
    d2r = math.pi / 180.0
    r_earth = 6_371_000.0
    lat0, lon0 = 43.05, -79.22
    cos0 = math.cos(lat0 * d2r)
    polys: list[Polygon] = []
    for s_lat, s_lon, hdg_deg, half_len, t_c, _ in WELLAND_LOCK_SLOTS:
        oe = (s_lon - lon0) * d2r * r_earth * cos0
        on = (s_lat - lat0) * d2r * r_earth
        rad = hdg_deg * d2r
        ax_e, ax_n = math.sin(rad), math.cos(rad)
        st_e, st_n = math.cos(rad), -math.sin(rad)
        pts = []
        for s_val, t_val in (
            (-half_len - 18.0, t_c - 42.0),
            (half_len + 18.0, t_c - 42.0),
            (half_len + 18.0, t_c + 42.0),
            (-half_len - 18.0, t_c + 42.0),
        ):
            e = oe + s_val * ax_e + t_val * st_e
            n = on + s_val * ax_n + t_val * st_n
            pts.append((lon0 + e / (d2r * r_earth * cos0), lat0 + n / (d2r * r_earth)))
        polys.append(Polygon(pts))
    return unary_union(polys)


def _fetch_osm_box(lake: str, spec: dict[str, object]) -> dict[str, object]:
    s, w, n, e = float(spec["south"]), float(spec["west"]), float(spec["north"]), float(spec["east"])
    rel_ids = [int(spec["osm_relation_id"])] + [int(r) for r in spec.get("osm_extra_relation_ids", ())]
    clip_box = box(w, s, e, n)
    print(f"[osm] Building {spec['id']} from OSM rels {rel_ids} + harbor map boxes ...")

    lake_lines: list[object] = []
    for rel_id in rel_ids:
        for way in _load_osm_relation_ways(rel_id):
            minx, miny, maxx, maxy = way.bounds
            if maxx < w or minx > e or maxy < s or miny > n:
                continue
            clipped = way.intersection(clip_box)
            if not clipped.is_empty:
                lake_lines.append(clipped)

    small_water: list[Polygon] = []
    struct_polys: list[Polygon] = []
    struct_lines: list[LineString] = []
    for hw, hs, he, hn in spec.get("osm_harbor_boxes", ()):
        sw, sp, sl = _fetch_osm_map_box(float(hw), float(hs), float(he), float(hn))
        small_water.extend(sw)
        struct_polys.extend(sp)
        struct_lines.extend(sl)

    dem_ds = "erie" if str(spec.get("id", "")).startswith("erie") else ("ontario" if lake == "welland" else lake)
    grid, ulx, uly, xdim, ydim, nodata = _load_dem(dem_ds)

    def face_is_water(poly: Polygon) -> bool:
        b = poly.bounds
        pts = [poly.representative_point()]
        for fy in (0.25, 0.5, 0.75):
            for fx in (0.25, 0.5, 0.75):
                pt = Point(b[0] + fx * (b[2] - b[0]), b[1] + fy * (b[3] - b[1]))
                if poly.contains(pt):
                    pts.append(pt)
        vals = []
        for pt in pts:
            r = int(round((uly - pt.y) / ydim))
            c = int(round((pt.x - ulx) / xdim))
            if 0 <= r < grid.shape[0] and 0 <= c < grid.shape[1]:
                v = float(grid[r, c])
                if v != nodata:
                    vals.append(v)
        return float(np.median(vals)) < 0.0 if vals else False

    linework = unary_union([clip_box.boundary, *lake_lines])
    faces = list(polygonize(linework))
    water_faces = [f for f in faces if face_is_water(f)]
    if lake == "welland" or str(spec.get("id", "")) in ("ontario-welland", "erie-port-colborne"):
        water_faces.append(_welland_water_corridor_poly())
    if not water_faces:
        raise RuntimeError(f"OSM polygonize produced no water faces for {spec['id']}")

    line_struct = (
        unary_union(struct_lines).buffer(STRUCT_HALF_WIDTH_DEG, quad_segs=2) if struct_lines else GeometryCollection()
    )
    structures = unary_union([*struct_polys, line_struct]).intersection(clip_box)
    water = unary_union([*water_faces, *small_water]).intersection(clip_box).difference(structures)
    land = clip_box.difference(water).difference(structures)
    water_mask_exclude = None
    if lake == "welland":
        water_mask_exclude = _welland_lock_masks()
        land = land.difference(water_mask_exclude)
        structures = structures.difference(water_mask_exclude)
    return _extract_shoreline_layers(land, water, structures, clip_box, water_mask_exclude=water_mask_exclude)


def _s57_tokens(val: object) -> list[str]:
    if val is None:
        return []
    if isinstance(val, (list, tuple, np.ndarray)):
        out: list[str] = []
        for item in val:
            s = str(item).strip()
            if s and s.lower() not in ("nan", "none"):
                out.append(s)
        return out
    s = str(val).strip()
    if not s or s.lower() in ("nan", "none", "[]"):
        return []
    if s.startswith("[") and s.endswith("]"):
        return [t.strip("'\" ,") for t in s[1:-1].split() if t.strip("'\" ,")]
    return [s]


def _s57_color_from_tokens(tokens: list[str]) -> str | None:
    if not tokens:
        return None
    primary = tokens[0]
    mapping = {
        "1": "white",
        "3": "red",
        "4": "green",
        "6": "yellow",
        "11": "yellow",
    }
    if primary in mapping and len(tokens) == 1:
        return mapping[primary]
    # Striped white+red / white+green structures keep their navigation side color
    for tok in tokens:
        if tok in ("3", "4"):
            return mapping[tok]
    for tok in tokens:
        if tok in mapping:
            return mapping[tok]
    return None


def _lake_marker_bounds(lake: str) -> tuple[float, float, float, float]:
    manifest_path = ROOT / "public" / "data" / "bathymetry" / lake / "manifest.json"
    if manifest_path.exists():
        m = json.loads(manifest_path.read_text(encoding="utf-8"))
        south = float(m["ulLat"]) - (int(m["rows"]) - 1) * float(m["dLat"])
        east = float(m["ulLon"]) + (int(m["cols"]) - 1) * float(m["dLon"])
        return (float(m["ulLon"]), south, east, float(m["ulLat"]))
    spec = LAKE_SPECS.get(lake, {})
    if "north" in spec:
        return (float(spec["west"]), float(spec["south"]), float(spec["east"]), float(spec["north"]))
    boxes = PORT_SHORELINE_BOXES.get(lake, ())
    return (
        min(float(b["west"]) for b in boxes) - 0.5,
        min(float(b["south"]) for b in boxes) - 0.5,
        max(float(b["east"]) for b in boxes) + 0.5,
        max(float(b["north"]) for b in boxes) + 0.5,
    )


def _extract_enc_markers(lake: str) -> list[dict[str, object]]:
    cells = LAKE_ENC_CELLS.get(lake, ())
    if not cells:
        return []
    bbox = _lake_marker_bounds(lake)
    clip_box = box(*bbox)

    # US5 coverage masks out overlapping coarse US4 features to prevent duplicates.
    us5_cov_polys: list[object] = []
    for cell in cells:
        if not cell.startswith(("US5", "CA5", "US6", "CA6")):
            continue
        path = ENC_ROOT / cell / f"{cell}.000"
        if not path.exists():
            continue
        available = {str(row[0]) for row in pyogrio.list_layers(path)}
        if "M_COVR" not in available:
            continue
        meta, _, geoms, cols = pyogrio.raw.read(path, layer="M_COVR", bbox=bbox)
        fields = list(meta["fields"])
        ci = fields.index("CATCOV") if "CATCOV" in fields else None
        for i, g in enumerate(geoms):
            if g is None:
                continue
            if ci is not None and str(cols[ci][i]) != "1":
                continue
            geom = from_wkb(g)
            if not geom.is_empty:
                us5_cov_polys.append(geom)
    us5_cov = unary_union(us5_cov_polys) if us5_cov_polys else None

    light_pts: list[tuple[float, float, str]] = []
    light_buckets: dict[tuple[int, int], list[int]] = {}

    def register_light(lat: float, lon: float, lcol: str) -> None:
        idx = len(light_pts)
        light_pts.append((lat, lon, lcol))
        br, bc = int(round(lat / 0.00025)), int(round(lon / 0.00035))
        light_buckets.setdefault((br, bc), []).append(idx)

    def match_light(lat: float, lon: float, consumed: set[int]) -> str | None:
        br, bc = int(round(lat / 0.00025)), int(round(lon / 0.00035))
        best_idx: int | None = None
        best_dist = 1e9
        for dr in (-1, 0, 1):
            for dc in (-1, 0, 1):
                for idx in light_buckets.get((br + dr, bc + dc), ()):
                    llat, llon, _ = light_pts[idx]
                    dlat = abs(lat - llat)
                    dlon = abs(lon - llon)
                    if dlat < 0.00016 and dlon < 0.00022:
                        d2 = dlat * dlat + dlon * dlon
                        if d2 < best_dist:
                            best_dist = d2
                            best_idx = idx
        if best_idx is None:
            return None
        consumed.add(best_idx)
        return light_pts[best_idx][2]

    # Process US6/CA6 and US5/CA5 (authoritative) + US4/CA4 outside higher-scale coverage first.
    for scale in (("US6", "CA6"), ("US5", "CA5"), ("US4", "CA4")):
        for cell in cells:
            if not cell.startswith(scale):
                continue
            path = ENC_ROOT / cell / f"{cell}.000"
            if not path.exists():
                continue
            available = {str(row[0]) for row in pyogrio.list_layers(path)}
            if "LIGHTS" not in available:
                continue
            meta, _, geoms, cols = pyogrio.raw.read(path, layer="LIGHTS", bbox=bbox)
            fields = list(meta["fields"])
            col_i = fields.index("COLOUR") if "COLOUR" in fields else None
            for i, g in enumerate(geoms):
                if g is None:
                    continue
                pt = from_wkb(g)
                if pt.geom_type != "Point" or not clip_box.contains(pt):
                    continue
                if "US4" in scale and us5_cov is not None and us5_cov.contains(pt):
                    continue
                lcol = _s57_color_from_tokens(_s57_tokens(cols[col_i][i] if col_i is not None else None)) or "white"
                register_light(float(pt.y), float(pt.x), lcol)

    markers: list[dict[str, object]] = []
    seen_buckets: set[tuple[str, int, int]] = set()
    consumed_lights: set[int] = set()

    def try_add(
        kind: str,
        lat: float,
        lon: float,
        color: str,
        lit: bool,
        light_color: str | None,
        shape: str | None,
    ) -> None:
        br = int(round(lat / 0.00018))
        bc = int(round(lon / 0.00024))
        for dr in (-1, 0, 1):
            for dc in (-1, 0, 1):
                if (kind, br + dr, bc + dc) in seen_buckets:
                    return
        seen_buckets.add((kind, br, bc))
        entry: dict[str, object] = {
            "lat": round(lat, 5),
            "lon": round(lon, 5),
            "kind": kind,
            "color": color,
        }
        if lit:
            entry["lit"] = True
            if light_color and light_color != color:
                entry["lightColor"] = light_color
        if shape:
            entry["shape"] = shape
        markers.append(entry)

    nav_layers = ("BOYLAT", "BCNLAT", "BOYSAW", "BOYCAR", "BOYISD", "BCNSPP", "BOYSPP")
    for scale in (("US6", "CA6"), ("US5", "CA5"), ("US4", "CA4")):
        for cell in cells:
            if not cell.startswith(scale):
                continue
            path = ENC_ROOT / cell / f"{cell}.000"
            if not path.exists():
                continue
            available = {str(row[0]) for row in pyogrio.list_layers(path)}
            for lyr in nav_layers:
                if lyr not in available:
                    continue
                meta, _, geoms, cols = pyogrio.raw.read(path, layer=lyr, bbox=bbox)
                fields = list(meta["fields"])
                col_i = fields.index("COLOUR") if "COLOUR" in fields else None
                cat_i = fields.index("CATLAM") if "CATLAM" in fields else None
                boy_i = fields.index("BOYSHP") if "BOYSHP" in fields else None
                bcn_i = fields.index("BCNSHP") if "BCNSHP" in fields else None
                for i, g in enumerate(geoms):
                    if g is None:
                        continue
                    pt = from_wkb(g)
                    if pt.geom_type != "Point" or not clip_box.contains(pt):
                        continue
                    if "US4" in scale and us5_cov is not None and us5_cov.contains(pt):
                        continue
                    lat, lon = float(pt.y), float(pt.x)
                    kind = "buoy" if lyr.startswith("BOY") else "beacon"
                    matched_light = match_light(lat, lon, consumed_lights)
                    col_toks = _s57_tokens(cols[col_i][i] if col_i is not None else None)
                    color = _s57_color_from_tokens(col_toks)
                    if color is None and cat_i is not None:
                        cat_toks = _s57_tokens(cols[cat_i][i])
                        if any(t in ("2", "4") for t in cat_toks):
                            color = "red"
                        elif any(t in ("1", "3") for t in cat_toks):
                            color = "green"
                    if color is None:
                        if lyr in ("BOYSAW", "BOYISD"):
                            color = "red"
                        elif lyr in ("BOYCAR", "BOYSPP"):
                            color = "yellow"
                        elif matched_light in ("red", "green", "yellow"):
                            color = matched_light
                        else:
                            color = "white"

                    shape: str | None = None
                    if kind == "buoy":
                        bshp = _s57_tokens(cols[boy_i][i] if boy_i is not None else None)
                        if "1" in bshp or "1.0" in bshp:
                            shape = "nun"
                        elif "2" in bshp or "2.0" in bshp:
                            shape = "can"
                        elif "5" in bshp or "5.0" in bshp:
                            shape = "spar"
                        else:
                            shape = "nun" if color == "red" else "can"
                    else:
                        bshp = _s57_tokens(cols[bcn_i][i] if bcn_i is not None else None)
                        shape = "tower" if any(t in ("3", "4") for t in bshp) else "pole"

                    try_add(kind, lat, lon, color, matched_light is not None, matched_light, shape)

    # Emit standalone pierhead/breakwater LIGHTS that had no parent buoy/beacon structure.
    for idx, (lat, lon, lcol) in enumerate(light_pts):
        if idx in consumed_lights:
            continue
        try_add("beacon", lat, lon, lcol if lcol in ("red", "green") else "white", True, lcol, "tower")

    return markers


def _load_commercial_berths() -> dict[str, list[tuple[float, float]]]:
    """Parse playable commercial berths from sim-core Ports.ts so commercial quays stay concrete."""
    ports_path = ROOT / "packages" / "sim-core" / "src" / "sim" / "world" / "Ports.ts"
    if not ports_path.exists():
        return {}
    txt = ports_path.read_text(encoding="utf-8")
    by_lake: dict[str, list[tuple[float, float]]] = {}
    for m in re.finditer(
        r'id:\s*["\']([^"\']+)["\'].*?lake:\s*["\']([^"\']+)["\'].*?lat:\s*([-\d.]+),\s*lon:\s*([-\d.]+)',
        txt,
        re.S,
    ):
        by_lake.setdefault(m.group(2), []).append((float(m.group(3)), float(m.group(4))))
    return by_lake


def _load_overture_landcover_surfaces(lake: str) -> tuple[list[Polygon], list[Polygon]]:
    """Load industrial/railway (cls 3,5) and residential/park/beach (cls 1,7,9) polygons from surface chunks."""
    sdir = ROOT / "public" / "data" / "surfaces" / lake
    man_path = sdir / "manifest.json"
    if not man_path.exists():
        return [], []
    man = json.loads(man_path.read_text(encoding="utf-8"))
    ind_polys: list[Polygon] = []
    rec_polys: list[Polygon] = []
    for chunk in man.get("chunks", []):
        key = chunk["key"]
        fp = sdir / f"s_{key}.bin"
        if not fp.exists():
            fp = sdir / f"c_{key}.bin"
        if not fp.exists():
            continue
        buf = fp.read_bytes()
        if len(buf) < 16:
            continue
        _magic, count, c_lat, c_lon = struct.unpack_from("<IIff", buf, 0)
        cos_lat = math.cos(math.radians(c_lat))
        off = 16
        for _ in range(count):
            if off + 4 > len(buf):
                break
            cls, num_holes, outer_n = struct.unpack_from("<BBH", buf, off)
            off += 4
            if cls in (1, 3, 5, 7, 9) and outer_n >= 3:
                pts: list[tuple[float, float]] = []
                for _ in range(outer_n):
                    if off + 6 > len(buf):
                        break
                    e, n, _y = struct.unpack_from("<hhh", buf, off)
                    off += 6
                    pts.append((c_lon + (e * 0.1) / (111195.0 * cos_lat), c_lat + (n * 0.1) / 111195.0))
                for _ in range(num_holes):
                    if off + 2 > len(buf):
                        break
                    (hc,) = struct.unpack_from("<H", buf, off)
                    off += 2 + hc * 6
                if len(pts) >= 3:
                    p = Polygon(pts)
                    if not p.is_empty:
                        if cls in (3, 5):
                            ind_polys.append(p)
                        else:
                            rec_polys.append(p)
            else:
                off += outer_n * 6
                for _ in range(num_holes):
                    if off + 2 > len(buf):
                        break
                    (hc,) = struct.unpack_from("<H", buf, off)
                    off += 2 + hc * 6
    return ind_polys, rec_polys


def _natcon_tokens(raw: object) -> set[str]:
    if raw is None:
        return set()
    return set(re.findall(r"\d+", str(raw)))


def _classify_structures(lake: str, structures: list[dict[str, object]]) -> tuple[int, int]:
    """Tag recreational marina docks with kind='timber' and leave commercial quays/breakwaters concrete."""
    if not structures:
        return 0, 0

    berths_by_lake = _load_commercial_berths()
    lake_berths = [Point(lon, lat) for lat, lon in berths_by_lake.get(lake, ())]
    ind_polys, rec_polys = _load_overture_landcover_surfaces(lake)
    ind_tree = STRtree(ind_polys) if ind_polys else None
    rec_tree = STRtree(rec_polys) if rec_polys else None

    slc_items: list[tuple[object, int | None, set[str], bool, bool]] = []
    poly_src_geoms: list[object] = []
    marina_geoms: list[object] = []
    comm_geoms: list[object] = []
    drg_geoms: list[object] = []
    deep_geoms: list[tuple[object, bool]] = []
    dep_us5_geoms: list[object] = []

    for cell in LAKE_ENC_CELLS.get(lake, ()):
        path = ENC_ROOT / cell / f"{cell}.000"
        if not path.exists():
            continue
        is_us5 = cell.startswith(("US5", "CA5", "US6", "CA6"))
        available = {str(row[0]) for row in pyogrio.list_layers(path)}

        if "SLCONS" in available:
            meta, _, geoms, cols = pyogrio.raw.read(path, layer="SLCONS")
            fields = list(meta["fields"])
            ci = fields.index("CATSLC") if "CATSLC" in fields else None
            ni = fields.index("NATCON") if "NATCON" in fields else None
            for i, g in enumerate(geoms):
                if g is None:
                    continue
                geom = from_wkb(g)
                if geom.is_empty:
                    continue
                cv = cols[ci][i] if ci is not None else None
                cint: int | None = None
                if cv is not None:
                    try:
                        fv = float(cv)
                        if math.isfinite(fv):
                            cint = int(fv)
                    except Exception:
                        cint = None
                ntoks = _natcon_tokens(cols[ni][i] if ni is not None else None)
                is_line = geom.geom_type in ("LineString", "MultiLineString")
                slc_items.append((geom, cint, ntoks, is_line, is_us5))
                if not is_line and geom.geom_type in ("Polygon", "MultiPolygon"):
                    poly_src_geoms.append(geom)

        if "SMCFAC" in available:
            _, _, geoms, _ = pyogrio.raw.read(path, layer="SMCFAC")
            marina_geoms.extend(from_wkb(g) for g in geoms if g is not None)

        if "PONTON" in available:
            _, _, geoms, _ = pyogrio.raw.read(path, layer="PONTON")
            marina_geoms.extend(from_wkb(g) for g in geoms if g is not None)

        if "HRBFAC" in available:
            meta, _, geoms, cols = pyogrio.raw.read(path, layer="HRBFAC")
            fields = list(meta["fields"])
            ci = fields.index("CATHAF") if "CATHAF" in fields else None
            for i, g in enumerate(geoms):
                if g is None:
                    continue
                toks = set(re.findall(r"\d+", str(cols[ci][i]))) if ci is not None and cols[ci][i] is not None else set()
                if "5" in toks:
                    marina_geoms.append(from_wkb(g))
                elif toks & {"1", "3", "6", "8", "10", "11"}:
                    comm_geoms.append(from_wkb(g))

        if "BERTHS" in available:
            _, _, geoms, _ = pyogrio.raw.read(path, layer="BERTHS")
            comm_geoms.extend(from_wkb(g) for g in geoms if g is not None)

        if "DRGARE" in available:
            _, _, geoms, _ = pyogrio.raw.read(path, layer="DRGARE")
            drg_geoms.extend(from_wkb(g) for g in geoms if g is not None)

        if "DEPARE" in available:
            meta, _, geoms, cols = pyogrio.raw.read(path, layer="DEPARE")
            fields = list(meta["fields"])
            di = fields.index("DRVAL1") if "DRVAL1" in fields else None
            if di is not None:
                for i, g in enumerate(geoms):
                    if g is None:
                        continue
                    v = cols[di][i]
                    if v is not None and math.isfinite(float(v)):
                        dg = from_wkb(g)
                        if is_us5:
                            dep_us5_geoms.append(dg)
                        if float(v) >= 5.4:
                            deep_geoms.append((dg, is_us5))

    osm_feats: list[tuple[object, str]] = []
    for spec in PORT_SHORELINE_BOXES.get(lake, ()):
        for hw, hs, he, hn in spec.get("osm_harbor_boxes", ()):
            cp = OSM_RAW_DIR / f"map_{float(hw):.5f}_{float(hs):.5f}_{float(he):.5f}_{float(hn):.5f}.json"
            if not cp.exists():
                continue
            payload = json.loads(cp.read_text(encoding="utf-8"))
            nodes = {
                int(el["id"]): (float(el["lon"]), float(el["lat"]))
                for el in payload.get("elements", [])
                if el.get("type") == "node"
            }
            for el in payload.get("elements", []):
                if el.get("type") != "way":
                    continue
                tags = el.get("tags", {})
                coords = [nodes[int(nid)] for nid in el.get("nodes", []) if int(nid) in nodes]
                if len(coords) < 2:
                    continue
                if tags.get("leisure") == "marina" and len(coords) >= 4:
                    mp = Polygon(coords).buffer(0)
                    if not mp.is_empty:
                        marina_geoms.append(mp)
                mm = tags.get("man_made")
                if mm not in ("pier", "breakwater", "mole", "groyne"):
                    continue
                g = Polygon(coords).buffer(0) if len(coords) >= 4 and coords[0] == coords[-1] else LineString(coords)
                if g.is_empty:
                    continue
                if g.geom_type in ("Polygon", "MultiPolygon"):
                    poly_src_geoms.append(g)
                if (
                    mm in ("breakwater", "mole", "groyne")
                    or tags.get("surface") in ("concrete", "asphalt", "paved")
                    or tags.get("material") in ("concrete", "stone", "metal")
                ):
                    osm_feats.append((g, "hard"))
                elif tags.get("floating") == "yes" or tags.get("surface") == "wood" or tags.get("material") == "wood":
                    osm_feats.append((g, "wood"))
                else:
                    osm_feats.append((g, "pier"))

    slc_tree = STRtree([item[0] for item in slc_items]) if slc_items else None
    poly_src_tree = STRtree(poly_src_geoms) if poly_src_geoms else None
    osm_tree = STRtree([item[0] for item in osm_feats]) if osm_feats else None
    marina_tree = STRtree(marina_geoms) if marina_geoms else None
    comm_tree = STRtree(comm_geoms) if comm_geoms else None
    drg_tree = STRtree(drg_geoms) if drg_geoms else None
    deep_tree = STRtree([item[0] for item in deep_geoms]) if deep_geoms else None
    dep_us5_tree = STRtree(dep_us5_geoms) if dep_us5_geoms else None

    polys: list[Polygon | None] = []
    eligible_flags: list[bool] = []
    timber_flags: list[bool] = []

    hard_cats = {1, 2, 3, 6, 7, 8, 9, 10, 12, 15}
    explicit_hard_cats = {1, 2, 3, 6, 7, 15}
    hard_natcons = {"1", "2", "3", "7"}

    for entry in structures:
        outer = entry.get("outer", [])
        if not isinstance(outer, list) or len(outer) < 3:
            polys.append(None)
            eligible_flags.append(False)
            timber_flags.append(False)
            continue
        poly = Polygon([(float(lon), float(lat)) for lat, lon in outer]).buffer(0)
        if poly.is_empty:
            polys.append(None)
            eligible_flags.append(False)
            timber_flags.append(False)
            continue

        c = poly.centroid
        m_lat = 111195.0
        m_lon = 111195.0 * math.cos(math.radians(c.y))
        ext = poly.exterior.coords if poly.geom_type == "Polygon" else max(poly.geoms, key=lambda g: g.area).exterior.coords
        pm = Polygon([((lon - c.x) * m_lon, (lat - c.y) * m_lat) for lon, lat in ext]).buffer(0)
        area = pm.area
        perim = pm.length
        eff_w = (2.0 * area / perim) if perim > 0 else 0.0
        minx, miny, maxx, maxy = pm.bounds
        span = math.hypot(maxx - minx, maxy - miny)

        # Tiny 3 m inner buffer prevents a jutting pier root from absorbing the shore seawall.
        inner = poly.buffer(0.00003)
        overlapping_slc = []
        if slc_tree is not None:
            for j in slc_tree.query(inner):
                item = slc_items[j]
                if item[0].intersects(inner):
                    overlapping_slc.append(item)
        has_us5_slc = any(item[4] for item in overlapping_slc)
        active_slc = [item for item in overlapping_slc if item[4]] if has_us5_slc else overlapping_slc

        pier_weight = 0.0
        hard_weight = 0.0
        explicit_hard_cat = False
        for g, cint, ntoks, is_line, _is_us5 in active_slc:
            inter = g.intersection(inner)
            if inter.is_empty:
                continue
            w = inter.length if is_line else (inter.area * 12000.0)
            if cint == 4 or "6" in ntoks:
                pier_weight += w
            if (cint in hard_cats) or bool(ntoks & hard_natcons):
                hard_weight += w
                if ((cint in explicit_hard_cats) or bool(ntoks & hard_natcons)) and w > 0.00015:
                    explicit_hard_cat = True

        osm_wood_w = 0.0
        osm_pier_w = 0.0
        osm_hard_w = 0.0
        if osm_tree is not None:
            for j in osm_tree.query(inner):
                g, kind = osm_feats[j]
                inter = g.intersection(inner)
                if inter.is_empty:
                    continue
                w = inter.length if g.geom_type != "Polygon" else (inter.area * 12000.0)
                if kind == "wood":
                    osm_wood_w += w
                elif kind == "pier":
                    osm_pier_w += w
                elif kind == "hard":
                    osm_hard_w += w

        is_enc_pier = pier_weight > 0 and pier_weight >= hard_weight * 1.2 and not explicit_hard_cat
        is_osm_wood = osm_wood_w > 0 and osm_wood_w >= osm_hard_w
        is_osm_pier = (osm_wood_w + osm_pier_w) > 0 and (osm_wood_w + osm_pier_w) >= osm_hard_w * 1.5
        is_hard_dom = explicit_hard_cat or (hard_weight > pier_weight * 0.85) or (osm_hard_w > (osm_wood_w + osm_pier_w) * 0.7)

        near_marina = marina_tree is not None and any(
            marina_geoms[j].distance(poly) <= 0.0030 for j in marina_tree.query(poly.buffer(0.0032))
        )
        near_comm = comm_tree is not None and any(
            comm_geoms[j].distance(poly) <= 0.00035 for j in comm_tree.query(poly.buffer(0.0005))
        )
        near_berth = any(b.distance(poly) <= 0.0025 for b in lake_berths)
        touches_drg = drg_tree is not None and any(
            drg_geoms[j].distance(poly) <= 0.00025 for j in drg_tree.query(poly.buffer(0.0003))
        )
        in_deep = False
        if deep_tree is not None:
            has_us5_dep = dep_us5_tree is not None and any(
                dep_us5_geoms[j].distance(poly) <= 0.00012 for j in dep_us5_tree.query(poly.buffer(0.00018))
            )
            for j in deep_tree.query(poly.buffer(0.00018)):
                dg, d_us5 = deep_geoms[j]
                if has_us5_dep and not d_us5:
                    continue
                if dg.distance(poly) <= 0.00012:
                    in_deep = True
                    break
        near_ind = ind_tree is not None and any(
            ind_polys[j].distance(poly) <= 0.0009 for j in ind_tree.query(poly.buffer(0.0010))
        )
        near_rec = rec_tree is not None and any(
            rec_polys[j].distance(poly) <= 0.0012 for j in rec_tree.query(poly.buffer(0.0013))
        )

        eligible = (
            not is_hard_dom
            and not near_comm
            and not near_berth
            and not touches_drg
            and not in_deep
            and not near_ind
            and eff_w <= 15.0
            and span <= 260.0
            and area <= 6500.0
        )
        timber = eligible and (
            is_osm_wood
            or (near_marina and (is_enc_pier or is_osm_pier or (pier_weight == 0 and hard_weight == 0 and osm_hard_w == 0)))
            or (near_rec and (is_enc_pier or is_osm_pier))
        )
        polys.append(poly)
        eligible_flags.append(eligible)
        timber_flags.append(timber)

    # Pass 2: propagate marina timber classification within ~110 m across eligible dock clusters.
    valid_polys = [(i, p) for i, p in enumerate(polys) if p is not None]
    ptree = STRtree([p for _, p in valid_polys]) if valid_polys else None
    if ptree is not None:
        changed = True
        while changed:
            changed = False
            for i, p in enumerate(polys):
                if p is None or not eligible_flags[i] or timber_flags[i]:
                    continue
                for k in ptree.query(p.buffer(0.0011)):
                    j = valid_polys[k][0]
                    if timber_flags[j] and polys[j] is not None and polys[j].distance(p) <= 0.0010:
                        timber_flags[i] = True
                        changed = True
                        break

    timber_count = 0
    for entry, poly, is_timber in zip(structures, polys, timber_flags):
        if is_timber:
            entry["kind"] = "timber"
            timber_count += 1
            cov = 0.0
            if poly is not None and poly_src_tree is not None and poly.area > 0:
                for j in poly_src_tree.query(poly):
                    ps = poly_src_geoms[j]
                    if ps.intersects(poly):
                        cov += ps.intersection(poly).area
            if poly is not None and (cov / max(poly.area, 1e-18)) >= 0.45:
                entry["exactWidth"] = True
            else:
                entry.pop("exactWidth", None)
        else:
            entry.pop("kind", None)
            entry.pop("exactWidth", None)
    return timber_count, len(structures) - timber_count


def build_lake(lake: str, fetch_osm: bool, osm_cache: dict[str, dict[str, object]]) -> bool:
    boxes = PORT_SHORELINE_BOXES.get(lake, ())
    if not boxes:
        return False

    islands: list[dict] = []
    aprons: list[dict] = []
    structures: list[dict] = []
    walls: list[list[list[float]]] = []
    water_masks: list[dict] = []
    cache_dirty = False

    west = min(float(b["west"]) for b in boxes)
    south = min(float(b["south"]) for b in boxes)
    east = max(float(b["east"]) for b in boxes)
    north = max(float(b["north"]) for b in boxes)

    for spec in boxes:
        box_id = str(spec["id"])
        source = str(spec["source"])
        if source == "enc":
            layers = _extract_enc_box(lake, spec)
        else:
            if fetch_osm or box_id not in osm_cache:
                layers = _fetch_osm_box(lake, spec)
                osm_cache[box_id] = layers
                cache_dirty = True
            else:
                layers = osm_cache[box_id]

        islands.extend(layers["islands"])
        aprons.extend(layers["coastalAprons"])
        structures.extend(layers["structures"])
        walls.extend(layers["mainlandWalls"])
        water_masks.extend(layers.get("waterMask", []))

    sources_used = sorted({str(b["source"]) for b in boxes})
    source_desc = "NOAA S-57 ENCs + OpenStreetMap (ODbL)" if len(sources_used) > 1 else (
        "NOAA S-57 ENCs" if sources_used[0] == "enc" else "OpenStreetMap (ODbL)"
    )

    markers = _extract_enc_markers(lake)
    if any(str(b.get("source")) == "osm" for b in boxes):
        osm_markers = _extract_osm_seamarks_from_cache(boxes)
        if osm_markers:
            existing = {(m["kind"], round(float(m["lat"]), 4), round(float(m["lon"]), 4)) for m in markers}
            for om in osm_markers:
                key = (om["kind"], round(float(om["lat"]), 4), round(float(om["lon"]), 4))
                if key not in existing:
                    markers.append(om)
                    existing.add(key)

    if lake in ("welland", "ontario", "erie") and not any(c.startswith("CA5") for c in LAKE_ENC_CELLS.get(lake, ())):
        curated: list[dict[str, object]] = []
        if lake in ("welland", "ontario"):
            # Port Weller East/West outer pierhead lights, range lights & Lake Ontario entrance buoys
            curated.extend([
                {"lat": 43.2454, "lon": -79.2185, "kind": "beacon", "color": "red", "lit": True, "lightColor": "red", "shape": "tower", "rhythm": "Fl", "period": 4.0},
                {"lat": 43.2454, "lon": -79.2150, "kind": "beacon", "color": "green", "lit": True, "lightColor": "green", "shape": "tower", "rhythm": "Fl", "period": 4.0},
                {"lat": 43.2535, "lon": -79.2188, "kind": "buoy", "color": "red", "lit": True, "lightColor": "red", "shape": "nun", "rhythm": "Q", "period": 1.0},
                {"lat": 43.2535, "lon": -79.2148, "kind": "buoy", "color": "green", "lit": True, "lightColor": "green", "shape": "can", "rhythm": "Q", "period": 1.0},
                {"lat": 43.2375, "lon": -79.2182, "kind": "beacon", "color": "white", "lit": True, "lightColor": "white", "shape": "tower", "rhythm": "Iso", "period": 6.0},
                {"lat": 43.2265, "lon": -79.2154, "kind": "buoy", "color": "green", "lit": True, "lightColor": "green", "shape": "can"},
            ])
        if lake in ("welland", "erie"):
            # Port Colborne Gravelly Bay outer breakwater lights & entrance buoys
            curated.extend([
                {"lat": 42.8662, "lon": -79.2542, "kind": "beacon", "color": "red", "lit": True, "lightColor": "red", "shape": "tower", "rhythm": "Fl", "period": 4.0},
                {"lat": 42.8668, "lon": -79.2504, "kind": "beacon", "color": "green", "lit": True, "lightColor": "green", "shape": "tower", "rhythm": "Fl", "period": 4.0},
                {"lat": 42.8555, "lon": -79.2576, "kind": "buoy", "color": "red", "lit": True, "lightColor": "red", "shape": "nun", "rhythm": "Q", "period": 1.0},
                {"lat": 42.8555, "lon": -79.2534, "kind": "buoy", "color": "green", "lit": True, "lightColor": "green", "shape": "can", "rhythm": "Q", "period": 1.0},
                {"lat": 42.8788, "lon": -79.2501, "kind": "beacon", "color": "red", "lit": True, "lightColor": "red", "shape": "pole"},
                {"lat": 42.8790, "lon": -79.2473, "kind": "beacon", "color": "green", "lit": True, "lightColor": "green", "shape": "pole"},
            ])
        if lake == "welland":
            # Welland By-Pass & summit reach channel beacons
            curated.extend([
                {"lat": 43.0950, "lon": -79.2082, "kind": "beacon", "color": "red", "lit": True, "lightColor": "red", "shape": "pole"},
                {"lat": 43.0950, "lon": -79.2060, "kind": "beacon", "color": "green", "lit": True, "lightColor": "green", "shape": "pole"},
                {"lat": 43.0400, "lon": -79.2136, "kind": "beacon", "color": "red", "lit": True, "lightColor": "red", "shape": "pole"},
                {"lat": 43.0400, "lon": -79.2116, "kind": "beacon", "color": "green", "lit": True, "lightColor": "green", "shape": "pole"},
                {"lat": 42.9658, "lon": -79.2268, "kind": "beacon", "color": "red", "lit": True, "lightColor": "red", "shape": "pole"},
                {"lat": 42.9658, "lon": -79.2246, "kind": "beacon", "color": "green", "lit": True, "lightColor": "green", "shape": "pole"},
            ])
        existing = {(m["kind"], round(float(m["lat"]), 4), round(float(m["lon"]), 4)) for m in markers}
        for cm in curated:
            key = (cm["kind"], round(float(cm["lat"]), 4), round(float(cm["lon"]), 4))
            if key not in existing:
                markers.append(cm)
                existing.add(key)

    timber_count, concrete_count = _classify_structures(lake, structures)

    payload = {
        "lake": lake,
        "source": source_desc,
        "bounds": {"north": north, "south": south, "west": west, "east": east},
        "islands": islands,
        "coastalAprons": aprons,
        "structures": structures,
        "mainlandWalls": walls,
        "waterMask": water_masks,
        "markers": markers,
    }

    out_path = OUT_DIR / f"{lake}.json"
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(payload, separators=(",", ":")) + "\n", encoding="utf-8")
    size_kb = out_path.stat().st_size / 1024
    print(
        f"[shorelines] {lake}: {len(islands)} islands, {len(aprons)} aprons, "
        f"{len(structures)} structures ({timber_count} timber, {concrete_count} concrete/stone), "
        f"{len(walls)} walls, {len(markers)} markers -> {out_path.name} ({size_kb:.1f} KB)"
    )
    return cache_dirty


def main() -> None:
    parser = argparse.ArgumentParser(description="Build vector shoreline overlays for ShipSim.")
    parser.add_argument("--lake", default="all", choices=["all", *LAKE_ORDER])
    parser.add_argument("--fetch-osm", action="store_true", help="Refresh cached Canadian OSM port geometries.")
    parser.add_argument(
        "--classify-only",
        action="store_true",
        help="Tag recreational timber docks in existing public/data/shorelines/*.json without rebuilding geometries.",
    )
    args = parser.parse_args()

    lakes = LAKE_ORDER if args.lake == "all" else (args.lake,)
    if args.classify_only:
        for lake in lakes:
            out_path = OUT_DIR / f"{lake}.json"
            payload = json.loads(out_path.read_text(encoding="utf-8"))
            structures = payload.get("structures", [])
            timber_count, concrete_count = _classify_structures(lake, structures)
            out_path.write_text(json.dumps(payload, separators=(",", ":")) + "\n", encoding="utf-8")
            print(
                f"[shorelines] {lake}: classified {timber_count}/{len(structures)} timber docks, "
                f"{concrete_count} concrete/stone"
            )
        return

    osm_cache: dict[str, dict[str, object]] = {}
    if OSM_CACHE_PATH.exists():
        osm_cache = json.loads(OSM_CACHE_PATH.read_text(encoding="utf-8"))

    cache_dirty = False
    for lake in lakes:
        cache_dirty |= build_lake(lake, args.fetch_osm, osm_cache)

    if cache_dirty:
        OSM_CACHE_PATH.write_text(json.dumps(osm_cache, separators=(",", ":")) + "\n", encoding="utf-8")
        print(f"[shorelines] Updated {OSM_CACHE_PATH} ({OSM_CACHE_PATH.stat().st_size / 1024:.1f} KB)")


if __name__ == "__main__":
    main()
