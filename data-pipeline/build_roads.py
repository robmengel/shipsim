"""Extract Overture Maps shoreline roads into quantized binary chunks for streaming."""

from __future__ import annotations

import argparse
import json
import math
import re
import struct
import time
from pathlib import Path

import duckdb
from shapely import LineString, from_wkb
from shapely.ops import substring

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
    grid_flags,
    is_excluded,
    lake_m_lon,
    load_bathy_corridor,
    load_shoreline_tree,
    load_water_mask_tree,
    point_in_shore_land,
    point_in_water_mask,
    sample_elev,
    soo_pool_lift,
)

RAW_ROADS_DIR = Path(__file__).resolve().parent / "raw" / "roads"
OUT_ROOT = ROOT / "public" / "data" / "roads"
MAGIC = 0x53524F44  # "SROD"
MAX_SEGMENT_M = 22.0
MIN_RUN_LEN_M = 6.0
MAX_VERTS_PER_RUN = 200

TIER_BY_CLASS: dict[str, int] = {
    "motorway": 0,
    "trunk": 0,
    "primary": 1,
    "secondary": 2,
    "tertiary": 3,
    "residential": 4,
    "unclassified": 4,
}

# Upper bits of the SROD tier byte. Low 5 bits stay the style tier (0..4).
FLAG_ELEVATED_DECK = 0x20  # Baked 3D deck height: client bypasses TerrainDraper and adds fascia skirts.

# Overture road_flags hidden from the surface scene (Lower Wacker, LSD lower deck, tunnels).
HIDDEN_ROAD_FLAGS = ("is_tunnel", "is_covered")

# Zones where Overture `is_bridge` spans are kept across water as elevated decks (Option B: closed
# bascules at real clearance). Outside these zones bridges are still severed at the shoreline so
# hand-modelled landmark bridges (bridges.json) and unknown clearances are never doubled up.
# (south, north, west, east, water_surface_m, default_clearance_m, overrides[(west_lon, east_lon, clearance_m)])
BRIDGE_DECK_ZONES: dict[str, tuple[tuple[float, float, float, float, float, float, tuple[tuple[float, float, float], ...]], ...]] = {
    "michigan": (
        # Chicago River Main Stem + lower branches. Water is the reversed river pool (-0.9 m LWD).
        # Loop bascules (Columbus -> Orleans and branch crossings) close at ~6.5 m (21 ft) clearance;
        # DuSable Lake Shore Drive's fixed double-deck span clears ~14.3 m (47 ft).
        (41.870, 41.900, -87.650, -87.608, -0.9, 6.5, ((-87.6190, -87.6080, 14.3),)),
    ),
}
DECK_STRUCTURE_M = 1.1  # girder + deck depth between clearance envelope and road surface
DECK_APPROACH_GRADE = 0.05  # 5 % approach ramps from the abutment up to deck height
DECK_MAX_GRADE = 0.16  # short downtown abutments may steepen up to this to reach clearance at the seawall
DECK_ABUTMENT_NEAR_M = 60.0  # run ends this close to the water are treated as street-level abutments
DECK_STREET_GRADE_M = 6.0  # matches URBAN_GRADE_ENVELOPES street grade in build_tiles.py

_FLAG_RULE_RE = re.compile(r"\{'values':\s*\[([^\]]*)\],\s*'between':\s*(NULL|None|\[([^,\]]+),\s*([^\]]+)\])\}")


def parse_flag_rules(flags_str: str) -> list[tuple[frozenset[str], float, float]]:
    """Parse Overture's stringified road_flags list into (flags, t0, t1) linear-referenced intervals."""
    rules: list[tuple[frozenset[str], float, float]] = []
    for m in _FLAG_RULE_RE.finditer(flags_str or ""):
        vals = frozenset(v.strip().strip("'\"") for v in m.group(1).split(",") if v.strip())
        if m.group(3) is None:
            t0, t1 = 0.0, 1.0
        else:
            t0, t1 = float(m.group(3)), float(m.group(4))
        rules.append((vals, max(0.0, min(t0, t1)), min(1.0, max(t0, t1))))
    return rules


def _merge_intervals(iv: list[tuple[float, float]]) -> list[tuple[float, float]]:
    out: list[tuple[float, float]] = []
    for a, b in sorted(iv):
        if out and a <= out[-1][1] + 1e-9:
            out[-1] = (out[-1][0], max(out[-1][1], b))
        else:
            out.append((a, b))
    return out


def split_by_flag_rules(rules: list[tuple[frozenset[str], float, float]]) -> list[tuple[float, float, bool]]:
    """Visible (t0, t1, is_bridge) pieces along a segment after removing hidden (tunnel/covered) intervals."""
    hidden = _merge_intervals([(a, b) for v, a, b in rules if any(f in v for f in HIDDEN_ROAD_FLAGS)])
    bridge = _merge_intervals([(a, b) for v, a, b in rules if "is_bridge" in v])
    cuts = {0.0, 1.0}
    for a, b in hidden + bridge:
        cuts.update((a, b))
    pts = sorted(cuts)
    pieces: list[tuple[float, float, bool]] = []
    for a, b in zip(pts[:-1], pts[1:]):
        if b - a < 1e-6:
            continue
        mid = 0.5 * (a + b)
        if any(h0 <= mid <= h1 for h0, h1 in hidden):
            continue
        is_br = any(b0 <= mid <= b1 for b0, b1 in bridge)
        if pieces and pieces[-1][2] == is_br and abs(pieces[-1][1] - a) < 1e-9:
            pieces[-1] = (pieces[-1][0], b, is_br)
        else:
            pieces.append((a, b, is_br))
    return pieces


def bridge_deck_zone(lake: str, lat: float, lon: float) -> tuple[float, float] | None:
    """(water_surface_m, clearance_m) when a bridge at this point should be kept as an elevated deck."""
    for south, north, west, east, water_m, clear_m, overrides in BRIDGE_DECK_ZONES.get(lake, ()):
        if south <= lat <= north and west <= lon <= east:
            for o_w, o_e, o_clear in overrides:
                if o_w <= lon <= o_e:
                    return water_m, o_clear
            return water_m, clear_m
    return None


def apply_deck_profile(run: list[tuple[float, float, float]], deck_tops: list[float | None]) -> list[tuple[float, float, float]]:
    """Raise an elevated run to deck height over water with graded approach ramps from both abutments."""
    target = max((d for d in deck_tops if d is not None), default=None)
    if target is None or len(run) < 2:
        return run
    m_lat = 111_320.0
    cum = [0.0]
    for i in range(1, len(run)):
        lon0, lat0, _ = run[i - 1]
        lon1, lat1, _ = run[i]
        cos_l = max(math.cos(math.radians(0.5 * (lat0 + lat1))), 0.3)
        cum.append(cum[-1] + math.hypot((lon1 - lon0) * m_lat * cos_l, (lat1 - lat0) * m_lat))
    total = cum[-1]
    y_a = run[0][2] if deck_tops[0] is None else math.inf
    y_b = run[-1][2] if deck_tops[-1] is None else math.inf
    # Steepen short approaches so the deck reaches clearance by the seawall (real Loop bascules sit
    # at Upper Wacker grade); long viaducts like Lake Shore Drive keep a gentle 5 % grade.
    first_w = next(i for i, d in enumerate(deck_tops) if d is not None)
    last_w = max(i for i, d in enumerate(deck_tops) if d is not None)
    # Overture bridge segments often end right at the seawall where the sampled bank is low; real
    # downtown abutments meet the street grid, so short abutments are anchored at street grade.
    if math.isfinite(y_a) and cum[first_w] < DECK_ABUTMENT_NEAR_M:
        y_a = max(y_a, min(target - 1.0, DECK_STREET_GRADE_M))
    if math.isfinite(y_b) and total - cum[last_w] < DECK_ABUTMENT_NEAR_M:
        y_b = max(y_b, min(target - 1.0, DECK_STREET_GRADE_M))
    g_a = min(DECK_MAX_GRADE, max(DECK_APPROACH_GRADE, (target - y_a) / max(cum[first_w], 1.0))) if math.isfinite(y_a) else 0.0
    g_b = min(DECK_MAX_GRADE, max(DECK_APPROACH_GRADE, (target - y_b) / max(total - cum[last_w], 1.0))) if math.isfinite(y_b) else 0.0
    out: list[tuple[float, float, float]] = []
    for i, (lon, lat, y_ground) in enumerate(run):
        ramp = min(y_a + g_a * cum[i], y_b + g_b * (total - cum[i]))
        out.append((lon, lat, max(y_ground, min(target, ramp))))
    return out


def discover_overture_road_urls(bbox: dict[str, float]) -> tuple[str, list[str]]:
    release = FALLBACK_RELEASE
    try:
        catalog = _curl_json(STAC_CATALOG_URL)
        if isinstance(catalog.get("latest"), str) and catalog["latest"]:
            release = catalog["latest"]
    except Exception as exc:
        print(f"[roads] STAC root lookup failed ({exc}); using fallback release {release}")

    col_url = f"https://stac.overturemaps.org/{release}/transportation/segment/collection.json"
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
        raise RuntimeError(f"No Overture transportation STAC items overlap {bbox}")
    return release, urls


def fetch_corridor_roads_parquet(lake: str, bbox: dict[str, float], cache_path: Path, refresh: bool) -> str:
    release_path = cache_path.with_suffix(".release.txt")
    if cache_path.exists() and not refresh:
        print(f"[roads] Using cached raw Overture parquet: {cache_path}")
        if release_path.exists():
            return release_path.read_text(encoding="utf-8").strip() or FALLBACK_RELEASE
        return FALLBACK_RELEASE

    release, urls = discover_overture_road_urls(bbox)
    cache_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = cache_path.with_suffix(".tmp.parquet")
    if tmp_path.exists():
        tmp_path.unlink()

    print(f"[roads] Querying Overture {release} ({len(urls)} parquet part(s)) for {lake} ...")
    url_list_sql = ", ".join("'" + u.replace("'", "''") + "'" for u in urls)

    for use_ca in (True, False):
        con = duckdb.connect(":memory:")
        try:
            _configure_duckdb_http(con, use_ca=use_ca)
            desc = con.execute(
                f"DESCRIBE SELECT geometry FROM read_parquet([{url_list_sql}], hive_partitioning=false) LIMIT 1"
            ).fetchall()
            geom_type = str(desc[0][1]) if desc else ""
            wkb_expr = "ST_AsWKB(geometry)" if "GEOMETRY" in geom_type.upper() else "geometry"
            sql = f"""
                COPY (
                  SELECT
                    {wkb_expr} AS wkb,
                    CAST(class AS VARCHAR) AS rclass,
                    COALESCE(CAST(road_flags AS VARCHAR), '') AS flags_str,
                    COALESCE(list_min(list_transform(level_rules, lambda x: x.value)), 0) AS min_level,
                    bbox.xmin AS xmin,
                    bbox.ymin AS ymin,
                    bbox.xmax AS xmax,
                    bbox.ymax AS ymax
                  FROM read_parquet([{url_list_sql}], hive_partitioning=false)
                  WHERE subtype = 'road'
                    AND class IN ('motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'residential', 'unclassified')
                    AND bbox.xmin <= {bbox['east']} AND bbox.xmax >= {bbox['west']}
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
    print(f"[roads] Cached {cache_path.name} ({size_mb:.2f} MB)")
    return release


def _extract_lines(geom: object) -> list[LineString]:
    if geom is None or geom.is_empty:
        return []
    if geom.geom_type == "LineString":
        return [geom]
    if geom.geom_type in ("MultiLineString", "GeometryCollection"):
        out: list[LineString] = []
        for part in geom.geoms:
            out.extend(_extract_lines(part))
        return out
    return []


def _densify_coords(coords: list[tuple[float, float]]) -> list[tuple[float, float]]:
    if len(coords) < 2:
        return []
    m_lat = 111_320.0
    dense: list[tuple[float, float]] = [(float(coords[0][0]), float(coords[0][1]))]
    for i in range(len(coords) - 1):
        x0, y0 = float(coords[i][0]), float(coords[i][1])
        x1, y1 = float(coords[i + 1][0]), float(coords[i + 1][1])
        cos_l = max(math.cos(math.radians(0.5 * (y0 + y1))), 0.3)
        seg_m = math.hypot((x1 - x0) * m_lat * cos_l, (y1 - y0) * m_lat)
        n_sub = max(1, int(math.ceil(seg_m / MAX_SEGMENT_M)))
        for s in range(1, n_sub + 1):
            t = s / n_sub
            dense.append((x0 + (x1 - x0) * t, y0 + (y1 - y0) * t))
    return dense


def _run_length_m(run: list[tuple[float, float, float]]) -> float:
    if len(run) < 2:
        return 0.0
    m_lat = 111_320.0
    total = 0.0
    for i in range(len(run) - 1):
        lon0, lat0, _ = run[i]
        lon1, lat1, _ = run[i + 1]
        cos_l = max(math.cos(math.radians(0.5 * (lat0 + lat1))), 0.3)
        total += math.hypot((lon1 - lon0) * m_lat * cos_l, (lat1 - lat0) * m_lat)
    return total


def build_lake_roads(lake: str, refresh: bool) -> None:
    t0 = time.perf_counter()
    corridors = LAKE_CORRIDORS[lake]
    min_lat = min(float(c["south"]) for c in corridors)
    min_lon = min(float(c["west"]) for c in corridors)
    world_m_lon = lake_m_lon(lake)

    shore_tree, shore_polys = load_shoreline_tree(lake)
    mask_tree, mask_polys = load_water_mask_tree(lake)

    chunks: dict[tuple[int, int], list[tuple[int, list[tuple[float, float, float]]]]] = {}
    raw_count = 0
    kept_runs = 0
    elevated_runs = 0
    releases: set[str] = set()

    def emit_subrun(tier: int, sub_run: list[tuple[float, float, float]]) -> None:
        nonlocal kept_runs
        if len(sub_run) < 2 or _run_length_m(sub_run) < MIN_RUN_LEN_M:
            return
        mid = sub_run[len(sub_run) // 2]
        mid_lon, mid_lat, _ = mid
        cr = int(math.floor((mid_lat - min_lat) / CHUNK_LAT_DEG))
        cc = int(math.floor((mid_lon - min_lon) / CHUNK_LON_DEG))
        chunk_lat = struct.unpack("<f", struct.pack("<f", min_lat + (cr + 0.5) * CHUNK_LAT_DEG))[0]
        chunk_lon = struct.unpack("<f", struct.pack("<f", min_lon + (cc + 0.5) * CHUNK_LON_DEG))[0]
        local_verts = [
            ((vlon - chunk_lon) * world_m_lon, (vlat - chunk_lat) * M_LAT, vy)
            for vlon, vlat, vy in sub_run
        ]
        chunks.setdefault((cr, cc), []).append((tier, local_verts))
        kept_runs += 1

    def emit_run(tier: int, run: list[tuple[float, float, float]]) -> None:
        if len(run) <= MAX_VERTS_PER_RUN:
            emit_subrun(tier, run)
        else:
            step = MAX_VERTS_PER_RUN - 1
            for start in range(0, len(run) - 1, step):
                emit_subrun(tier, run[start : start + MAX_VERTS_PER_RUN])

    def process_piece(piece: LineString, tier: int, is_bridge: bool, bbox: dict[str, float], bathy: dict) -> None:
        nonlocal elevated_runs
        simp = piece.simplify(0.000015, preserve_topology=False)
        if simp.is_empty or len(simp.coords) < 2:
            return
        dense = _densify_coords(list(simp.coords))
        if len(dense) < 2:
            return

        runs: list[tuple[list[tuple[float, float, float]], list[float | None]]] = []
        cur_run: list[tuple[float, float, float]] = []
        cur_deck: list[float | None] = []

        def flush() -> None:
            nonlocal cur_run, cur_deck
            if len(cur_run) >= 2:
                runs.append((cur_run, cur_deck))
            cur_run = []
            cur_deck = []

        for lon, lat in dense:
            if not (bbox["south"] <= lat <= bbox["north"] and bbox["west"] <= lon <= bbox["east"]):
                flush()
                continue

            in_band, is_apron = grid_flags(bathy, lat, lon)
            if not in_band or is_excluded(lake, lat, lon):
                flush()
                continue

            elev = sample_elev(bathy, lat, lon)
            on_shore = point_in_shore_land(shore_tree, shore_polys, lon, lat)
            zone = bridge_deck_zone(lake, lat, lon) if is_bridge else None
            over_water = not on_shore and (
                (elev is not None and elev < -0.15) or point_in_water_mask(mask_tree, mask_polys, lon, lat)
            )

            if over_water and zone is None:
                flush()
                continue
            if elev is None and not on_shore and zone is None:
                flush()
                continue

            if cur_run and zone is None:
                p_lon, p_lat, _ = cur_run[-1]
                mid_lon = 0.5 * (p_lon + lon)
                mid_lat = 0.5 * (p_lat + lat)
                mid_elev = sample_elev(bathy, mid_lat, mid_lon)
                mid_shore = point_in_shore_land(shore_tree, shore_polys, mid_lon, mid_lat)
                if not mid_shore and (
                    (mid_elev is not None and mid_elev < -0.25)
                    or point_in_water_mask(mask_tree, mask_polys, mid_lon, mid_lat)
                ):
                    flush()

            e_val = elev if elev is not None and not over_water else 2.0
            base_elev = max(e_val + 0.28, 2.55) if (is_apron or on_shore or over_water) else max(e_val + 0.28, 2.0)
            base_y = base_elev + soo_pool_lift(lake, lat, lon)
            cur_run.append((lon, lat, base_y))
            if zone is not None and over_water:
                water_m, clear_m = zone
                cur_deck.append(water_m + clear_m + DECK_STRUCTURE_M)
            else:
                cur_deck.append(None)

        flush()

        for run, decks in runs:
            if any(d is not None for d in decks):
                emit_run(tier | FLAG_ELEVATED_DECK, apply_deck_profile(run, decks))
                elevated_runs += 1
            else:
                emit_run(tier, run)

    for corridor in corridors:
        cid = str(corridor["id"])
        bbox = {
            "south": float(corridor["south"]),
            "north": float(corridor["north"]),
            "west": float(corridor["west"]),
            "east": float(corridor["east"]),
        }
        cache_path = RAW_ROADS_DIR / f"{cid}.parquet"
        rel = fetch_corridor_roads_parquet(cid, bbox, cache_path, refresh=refresh)
        releases.add(rel)

        bathy = load_bathy_corridor(lake, bbox)
        con = duckdb.connect(":memory:")
        cur = con.execute(
            f"""
            SELECT wkb, rclass, flags_str, min_level, xmin, ymin, xmax, ymax
            FROM read_parquet('{str(cache_path).replace("'", "''")}')
            """
        )

        while True:
            batch = cur.fetchmany(10_000)
            if not batch:
                break
            for wkb, rclass, flags_str, min_level, xmin, ymin, xmax, ymax in batch:
                raw_count += 1
                if wkb is None or xmin is None or ymin is None or xmax is None or ymax is None:
                    continue
                tier = TIER_BY_CLASS.get(str(rclass or "").strip().lower())
                if tier is None:
                    continue
                if min_level is not None and int(min_level) < 0:
                    # Below-grade decks (Lower Wacker, Lower Michigan Ave). The cached parquet only
                    # carries min(level), so these cannot be sliced and are hidden whole.
                    continue
                pieces = split_by_flag_rules(parse_flag_rules(str(flags_str or "")))
                if not pieces:
                    continue

                geom = from_wkb(bytes(wkb))
                for line in _extract_lines(geom):
                    for p0, p1, is_bridge in pieces:
                        piece = line if (p0 <= 0.0 and p1 >= 1.0) else substring(line, p0, p1, normalized=True)
                        if piece.is_empty or piece.geom_type != "LineString" or len(piece.coords) < 2:
                            continue
                        process_piece(piece, tier, is_bridge, bbox, bathy)

        con.close()

    out_dir = OUT_ROOT / lake
    out_dir.mkdir(parents=True, exist_ok=True)
    for old_bin in out_dir.glob("r_*.bin"):
        old_bin.unlink()

    chunk_metas: list[dict[str, object]] = []
    total_bytes = 0
    for (cr, cc), items in sorted(chunks.items()):
        center_lat = struct.unpack("<f", struct.pack("<f", min_lat + (cr + 0.5) * CHUNK_LAT_DEG))[0]
        center_lon = struct.unpack("<f", struct.pack("<f", min_lon + (cc + 0.5) * CHUNK_LON_DEG))[0]
        buf = bytearray()
        buf.extend(struct.pack("<IIff", MAGIC, len(items), center_lat, center_lon))
        for tier, verts in items:
            buf.extend(struct.pack("<BB", tier, len(verts)))
            for vx, vn, vy in verts:
                buf.extend(struct.pack("<hhh", _clamp_i16(vx * 10.0), _clamp_i16(vn * 10.0), _clamp_i16(vy * 10.0)))

        fname = f"r_{cr}_{cc}.bin"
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
        "totalRoads": kept_runs,
        "chunks": chunk_metas,
    }
    (out_dir / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    elapsed = time.perf_counter() - t0
    print(
        f"[roads] {lake}: {kept_runs:,} polylines ({elevated_runs:,} elevated bridge decks) from {raw_count:,} raw segments -> "
        f"{len(chunk_metas)} chunks ({total_bytes / (1024 * 1024):.2f} MB) in {elapsed:.1f}s"
    )


def main() -> None:
    parser = argparse.ArgumentParser(description="Build streamed Overture shoreline road chunks for ShipSim.")
    parser.add_argument("--lake", default="all", choices=["all", *LAKE_CORRIDORS.keys()])
    parser.add_argument("--refresh", action="store_true", help="Re-query remote Overture GeoParquet files.")
    args = parser.parse_args()
    lakes = tuple(LAKE_CORRIDORS.keys()) if args.lake == "all" else (args.lake,)
    for lake in lakes:
        build_lake_roads(lake, refresh=args.refresh)


if __name__ == "__main__":
    main()
