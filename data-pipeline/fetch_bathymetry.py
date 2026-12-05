"""Download NOAA NCEI Great Lakes bathymetry grids into data-pipeline/raw/."""

from __future__ import annotations

import argparse
import shutil
import subprocess
import tarfile
from pathlib import Path

RAW_DIR = Path(__file__).resolve().parent / "raw"

ALL_DATASETS = ("erie", "huron", "michigan", "ontario", "superior")

SOURCES = {
    "stclair": ("erie", "https://www.ngdc.noaa.gov/mgg/greatlakes/erie/data/binary_float/erie_lld.flt.tar.gz"),
    "erie": ("erie", "https://www.ngdc.noaa.gov/mgg/greatlakes/erie/data/binary_float/erie_lld.flt.tar.gz"),
    "huron": ("huron", "https://www.ngdc.noaa.gov/mgg/greatlakes/huron/data/binary_float/huron_lld.flt.tar.gz"),
    "michigan": ("michigan", "https://www.ngdc.noaa.gov/mgg/greatlakes/michigan/data/binary_float/michigan_lld.flt.tar.gz"),
    "ontario": ("ontario", "https://www.ngdc.noaa.gov/mgg/greatlakes/ontario/data/binary_float/ontario_lld.flt.tar.gz"),
    "superior": ("superior", "https://www.ngdc.noaa.gov/mgg/greatlakes/superior/data/binary_float/superior_lld.flt.tar.gz"),
}


def fetch_lake(lake: str) -> Path:
    if lake not in SOURCES:
        raise ValueError(f"Unknown lake '{lake}'. Expected one of: {', '.join(SOURCES)}")

    dataset, url = SOURCES[lake]
    target_dir = RAW_DIR / f"{dataset}_lld"
    flt_path = target_dir / f"{dataset}_lld.flt"
    hdr_path = target_dir / f"{dataset}_lld.hdr"
    if flt_path.exists() and hdr_path.exists():
        print(f"[fetch] Using existing {flt_path}")
        return flt_path

    RAW_DIR.mkdir(parents=True, exist_ok=True)
    archive_path = RAW_DIR / f"{dataset}_lld.flt.tar.gz"
    if not archive_path.exists():
        print(f"[fetch] Downloading {url} ...")
        # Python 3.13 on macOS can lack system CA roots; curl uses the OS trust store.
        subprocess.run(
            ["curl", "-fSL", "--retry", "3", "--retry-delay", "2", url, "-o", str(archive_path)],
            check=True,
        )

    print(f"[fetch] Extracting {archive_path} -> {RAW_DIR} ...")
    with tarfile.open(archive_path, "r:gz") as tf:
        for member in tf.getmembers():
            if not member.isfile():
                continue
            if Path(member.name).suffix.lower() not in {".flt", ".hdr", ".prj"}:
                continue
            out = RAW_DIR / member.name
            out.parent.mkdir(parents=True, exist_ok=True)
            with tf.extractfile(member) as src, out.open("wb") as dst:
                shutil.copyfileobj(src, dst)

    if not flt_path.exists():
        raise FileNotFoundError(f"Expected {flt_path} after extraction")
    print(f"[fetch] Ready: {flt_path} ({flt_path.stat().st_size:,} bytes)")
    return flt_path


def main() -> None:
    parser = argparse.ArgumentParser(description="Fetch NOAA NCEI Great Lakes binary float bathymetry.")
    parser.add_argument("--lake", default="stclair", choices=["all", *sorted(SOURCES.keys())])
    args = parser.parse_args()
    if args.lake == "all":
        for ds in ALL_DATASETS:
            fetch_lake(ds)
    else:
        fetch_lake(args.lake)


if __name__ == "__main__":
    main()
