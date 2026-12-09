"""Extract simplified NOAA ENC and cached OSM vector coastlines, islands, and harbor structures."""

from __future__ import annotations

import argparse
import json
import math
import subprocess
import time
from pathlib import Path

import numpy as np
import pyogrio
from shapely import from_wkb, unary_union
from shapely.geometry import GeometryCollection, LineString, Point, Polygon, box
from shapely.geometry.polygon import orient
from shapely.ops import polygonize

from build_tiles import LAKE_SPECS, RAW_DIR, parse_hdr
from enc_config import ENC_ROOT, LAKE_ENC_CELLS, PORT_SHORELINE_BOXES

ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = ROOT / "public" / "data" / "shorelines"
OSM_CACHE_PATH = Path(__file__).resolve().parent / "osm_canadian_ports.json"
OSM_RAW_DIR = Path(__file__).resolve().parent / "raw" / "osm"

LAKE_ORDER = ("stclair", "soo", "erie", "huron", "michigan", "superior", "ontario")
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
        is_us5 = cell.startswith("US5")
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


def _fetch_osm_box(lake: str, spec: dict[str, object]) -> dict[str, object]:
    s, w, n, e = float(spec["south"]), float(spec["west"]), float(spec["north"]), float(spec["east"])
    rel_id = int(spec["osm_relation_id"])
    clip_box = box(w, s, e, n)
    print(f"[osm] Building {spec['id']} from OSM rel {rel_id} + harbor map boxes ...")

    lake_lines: list[object] = []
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

    grid, ulx, uly, xdim, ydim, nodata = _load_dem(lake)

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
    if not water_faces:
        raise RuntimeError(f"OSM polygonize produced no water faces for {spec['id']}")

    line_struct = (
        unary_union(struct_lines).buffer(STRUCT_HALF_WIDTH_DEG, quad_segs=2) if struct_lines else GeometryCollection()
    )
    structures = unary_union([*struct_polys, line_struct]).intersection(clip_box)
    water = unary_union([*water_faces, *small_water]).intersection(clip_box).difference(structures)
    land = clip_box.difference(water).difference(structures)
    return _extract_shoreline_layers(land, water, structures, clip_box)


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
        if not cell.startswith("US5"):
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

    # Collect LIGHTS across US5 (authoritative) + US4 outside US5 first.
    for scale in ("US5", "US4"):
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
                if scale == "US4" and us5_cov is not None and us5_cov.contains(pt):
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
    for scale in ("US5", "US4"):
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
                    if scale == "US4" and us5_cov is not None and us5_cov.contains(pt):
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
        f"{len(structures)} structures, {len(walls)} walls, {len(markers)} markers -> {out_path.name} ({size_kb:.1f} KB)"
    )
    return cache_dirty


def main() -> None:
    parser = argparse.ArgumentParser(description="Build vector shoreline overlays for ShipSim.")
    parser.add_argument("--lake", default="all", choices=["all", *LAKE_ORDER])
    parser.add_argument("--fetch-osm", action="store_true", help="Refresh cached Canadian OSM port geometries.")
    args = parser.parse_args()

    osm_cache: dict[str, dict[str, object]] = {}
    if OSM_CACHE_PATH.exists():
        osm_cache = json.loads(OSM_CACHE_PATH.read_text(encoding="utf-8"))

    lakes = LAKE_ORDER if args.lake == "all" else (args.lake,)
    cache_dirty = False
    for lake in lakes:
        cache_dirty |= build_lake(lake, args.fetch_osm, osm_cache)

    if cache_dirty:
        OSM_CACHE_PATH.write_text(json.dumps(osm_cache, separators=(",", ":")) + "\n", encoding="utf-8")
        print(f"[shorelines] Updated {OSM_CACHE_PATH} ({OSM_CACHE_PATH.stat().st_size / 1024:.1f} KB)")


if __name__ == "__main__":
    main()
