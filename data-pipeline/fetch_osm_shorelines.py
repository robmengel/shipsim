"""Fetch and simplify OpenStreetMap Detroit River shoreline & island polygons into public/data/shorelines/detroit.json."""

from __future__ import annotations

import json
import math
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
RAW_PATH = Path(__file__).resolve().parent / "raw" / "osm_detroit_river.json"
OUT_PATH = ROOT / "public" / "data" / "shorelines" / "detroit.json"

DETROIT_RIVER_REL_ID = 5678328
OSM_URL = f"https://api.openstreetmap.org/api/0.6/relation/{DETROIT_RIVER_REL_ID}/full.json"

# Corridor bounds matching stclair Detroit River section (Windmill Pt / Peche Island -> Ambassador Bridge)
BOUNDS = {
    "north": 42.375,
    "south": 42.260,
    "west": -83.100,
    "east": -82.890,
}


def download_osm() -> dict:
    if not RAW_PATH.exists():
        RAW_PATH.parent.mkdir(parents=True, exist_ok=True)
        print(f"[osm] Downloading {OSM_URL} ...")
        subprocess.run(
            [
                "curl",
                "-fSL",
                "--retry",
                "3",
                "--retry-delay",
                "2",
                "-H",
                "Accept: application/json",
                "-H",
                "User-Agent: shipsim/0.1 (Great Lakes simulator)",
                OSM_URL,
                "-o",
                str(RAW_PATH),
            ],
            check=True,
        )
    else:
        print(f"[osm] Using cached {RAW_PATH}")
    return json.loads(RAW_PATH.read_text(encoding="utf-8"))


def stitch_ways(ways: list[list[int]]) -> list[list[int]]:
    """Stitch unordered OSM way node-ID sequences into closed rings."""
    remaining = [list(w) for w in ways if len(w) >= 2]
    rings: list[list[int]] = []
    while remaining:
        ring = remaining.pop(0)
        changed = True
        while changed and ring[0] != ring[-1]:
            changed = False
            for i, w in enumerate(remaining):
                if w[0] == ring[-1]:
                    ring.extend(w[1:])
                    remaining.pop(i)
                    changed = True
                    break
                if w[-1] == ring[-1]:
                    ring.extend(reversed(w[:-1]))
                    remaining.pop(i)
                    changed = True
                    break
                if w[-1] == ring[0]:
                    ring = w[:-1] + ring
                    remaining.pop(i)
                    changed = True
                    break
                if w[0] == ring[0]:
                    ring = list(reversed(w[1:])) + ring
                    remaining.pop(i)
                    changed = True
                    break
        if len(ring) >= 4:
            if ring[0] != ring[-1]:
                ring.append(ring[0])
            rings.append(ring)
    return rings


def _perp_dist(p: tuple[float, float], a: tuple[float, float], b: tuple[float, float]) -> float:
    dx, dy = b[0] - a[0], b[1] - a[1]
    if dx == 0.0 and dy == 0.0:
        return math.hypot(p[0] - a[0], p[1] - a[1])
    t = max(0.0, min(1.0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy)))
    return math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy))


def simplify_rdp(pts: list[tuple[float, float]], eps: float) -> list[tuple[float, float]]:
    if len(pts) <= 3:
        return pts
    stack = [(0, len(pts) - 1)]
    keep = [False] * len(pts)
    keep[0] = True
    keep[-1] = True
    while stack:
        lo, hi = stack.pop()
        max_d = -1.0
        idx = -1
        for i in range(lo + 1, hi):
            d = _perp_dist(pts[i], pts[lo], pts[hi])
            if d > max_d:
                max_d = d
                idx = i
        if max_d > eps and idx != -1:
            keep[idx] = True
            stack.append((lo, idx))
            stack.append((idx, hi))
    return [p for p, k in zip(pts, keep) if k]


def ring_intersects_bounds(pts: list[tuple[float, float]], b: dict[str, float]) -> bool:
    lats = [p[0] for p in pts]
    lons = [p[1] for p in pts]
    return not (max(lats) < b["south"] or min(lats) > b["north"] or max(lons) < b["west"] or min(lons) > b["east"])


def ring_area_deg2(pts: list[tuple[float, float]]) -> float:
    a = 0.0
    for i in range(len(pts) - 1):
        a += pts[i][1] * pts[i + 1][0] - pts[i + 1][1] * pts[i][0]
    return abs(a) * 0.5


def main() -> None:
    data = download_osm()
    nodes: dict[int, tuple[float, float]] = {}
    ways: dict[int, list[int]] = {}
    rel = None

    for el in data["elements"]:
        t = el["type"]
        if t == "node":
            nodes[el["id"]] = (float(el["lat"]), float(el["lon"]))
        elif t == "way":
            ways[el["id"]] = el["nodes"]
        elif t == "relation" and el["id"] == DETROIT_RIVER_REL_ID:
            rel = el

    if rel is None:
        raise RuntimeError(f"Relation {DETROIT_RIVER_REL_ID} not found in OSM payload")

    outer_ways = [ways[m["ref"]] for m in rel["members"] if m["type"] == "way" and m.get("role") == "outer" and m["ref"] in ways]
    inner_ways = [ways[m["ref"]] for m in rel["members"] if m["type"] == "way" and m.get("role") == "inner" and m["ref"] in ways]

    outer_rings_ids = stitch_ways(outer_ways)
    inner_rings_ids = stitch_ways(inner_ways)

    def process_rings(rings_ids: list[list[int]], min_area: float, eps: float) -> list[list[list[float]]]:
        out: list[list[list[float]]] = []
        for rids in rings_ids:
            pts = [nodes[nid] for nid in rids if nid in nodes]
            if len(pts) < 4 or not ring_intersects_bounds(pts, BOUNDS):
                continue
            if ring_area_deg2(pts) < min_area:
                continue
            simp = simplify_rdp(pts, eps)
            if len(simp) < 4:
                continue
            out.append([[round(lat, 6), round(lon, 6)] for lat, lon in simp])
        return out

    # ~4m simplification tolerance (0.00004 deg)
    water_outer = process_rings(outer_rings_ids, min_area=1e-7, eps=0.00004)
    islands = process_rings(inner_rings_ids, min_area=2e-7, eps=0.00004)

    payload = {
        "lake": "stclair",
        "source": f"OpenStreetMap relation/{DETROIT_RIVER_REL_ID} (ODbL)",
        "bounds": BOUNDS,
        "waterOuter": water_outer,
        "islands": islands,
    }
    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUT_PATH.write_text(json.dumps(payload, separators=(",", ":")) + "\n", encoding="utf-8")
    size_kb = OUT_PATH.stat().st_size / 1024
    total_pts = sum(len(r) for r in water_outer) + sum(len(r) for r in islands)
    print(f"[osm] Wrote {OUT_PATH}: {len(water_outer)} outer ring(s), {len(islands)} island(s), {total_pts} pts ({size_kb:.1f} KB)")


if __name__ == "__main__":
    main()
