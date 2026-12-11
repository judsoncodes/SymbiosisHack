"""Download every open dataset used by the ventilatory failure risk pipeline.

All sources here are openly downloadable without credentialing:

  vitaldb      VitalDB (CC BY 4.0): ~6,000 ventilated surgical cases with
               numeric ventilator, capnography and monitor tracks + arterial labs.
  eicu_demo    eICU-CRD Demo 2.0.1 (ODbL): ~2,500 ICU stays, vent charting + labs.
  mimic_demo   MIMIC-IV Clinical Database Demo 2.2 (ODbL): 100 ICU patients.
  mimic4wdb    MIMIC-IV Waveform Database 0.1.0 (ODbL): ICU numerics (RR, SpO2, HR...).
  bidmc        BIDMC PPG and Respiration (ODC-By): PPG + respiration waveforms.
  pb_waveforms Puritan Bennett ICU ventilator flow/pressure waveforms (Zenodo).
  ccvw         CCVW-ICU (CC BY 4.0): ICU pressure-support ventilator waveforms.
               Needs your Science Data Bank download-link list (--ccvw-links).
  ramic        RAMIC-I v3 (CC BY 4.0): ICU ventilator summaries + asynchrony.

Credentialed sources (full MIMIC-IV, eICU, HiRID, SICdb) are NOT downloaded:
apply on PhysioNet and add them once access is granted.

Usage:
  python client/scripts/data/download_datasets.py               # everything
  python client/scripts/data/download_datasets.py vitaldb eicu_demo
"""

from __future__ import annotations

import argparse
import concurrent.futures as futures
import csv
import gzip
import io
import json
import os
from pathlib import Path
import sys
import threading
import time
import zipfile

import requests

DEFAULT_ROOT = Path(os.environ.get("SYMB_DATA_DIR", Path.home() / "SymbHackss-data"))
SESSION_LOCAL = threading.local()
USER_AGENT = "symbhackss-dataset-downloader/1.0"

VITALDB_TRACKS = (
    # Ventilator (Draeger Primus)
    "Primus/TV", "Primus/MV", "Primus/RR_CO2", "Primus/ETCO2", "Primus/INCO2",
    "Primus/PIP_MBAR", "Primus/PPLAT_MBAR", "Primus/PEEP_MBAR", "Primus/MAWP_MBAR",
    "Primus/COMPLIANCE", "Primus/FIO2", "Primus/SET_TV_L", "Primus/SET_RR_IPPV",
    "Primus/SET_INTER_PEEP", "Primus/VENT_LEAK",
    # Monitor (Philips Solar 8000)
    "Solar8000/HR", "Solar8000/PLETH_SPO2", "Solar8000/ETCO2", "Solar8000/RR_CO2",
    "Solar8000/VENT_TV", "Solar8000/VENT_MV", "Solar8000/VENT_RR", "Solar8000/VENT_PIP",
    "Solar8000/VENT_PPLAT", "Solar8000/VENT_MEAS_PEEP", "Solar8000/VENT_COMPL",
    "Solar8000/ART_MBP", "Solar8000/NIBP_MBP", "Solar8000/BT",
)


def log(message):
    print(f"[download] {message}", flush=True)


def session():
    if not hasattr(SESSION_LOCAL, "value"):
        SESSION_LOCAL.value = requests.Session()
        SESSION_LOCAL.value.headers["User-Agent"] = USER_AGENT
    return SESSION_LOCAL.value


def fetch(url, destination: Path, retries=5, stream=False):
    """Download url to destination atomically; skip when it already exists."""
    if destination.exists() and destination.stat().st_size > 0:
        return "skipped"
    destination.parent.mkdir(parents=True, exist_ok=True)
    partial = destination.with_suffix(destination.suffix + ".part")
    for attempt in range(1, retries + 1):
        try:
            with session().get(url, stream=True, timeout=(20, 300)) as response:
                if response.status_code == 404:
                    return "missing"
                response.raise_for_status()
                with partial.open("wb") as file:
                    for chunk in response.iter_content(1 << 20):
                        file.write(chunk)
            partial.replace(destination)
            return "downloaded"
        except (requests.RequestException, OSError) as error:
            if attempt == retries:
                log(f"FAILED {url}: {error}")
                return "failed"
            time.sleep(2 * attempt)
    return "failed"


def run_parallel(jobs, workers, label):
    counts = {}
    with futures.ThreadPoolExecutor(workers) as pool:
        pending = [pool.submit(fetch, url, path) for url, path in jobs]
        for index, task in enumerate(futures.as_completed(pending), 1):
            status = task.result()
            counts[status] = counts.get(status, 0) + 1
            if index % 500 == 0 or index == len(pending):
                log(f"{label}: {index}/{len(pending)} {counts}")
    return counts


def extract_zip(archive: Path, target: Path):
    marker = target / ".extracted"
    if marker.exists():
        return
    with zipfile.ZipFile(archive) as bundle:
        bundle.extractall(target)
    marker.write_text(time.strftime("%Y-%m-%d %H:%M:%S"))


# --------------------------------------------------------------------------- sources

def vitaldb(root: Path, workers: int):
    base = root / "vitaldb"
    for name in ("trks", "cases", "labs"):
        fetch(f"https://api.vitaldb.net/{name}", base / f"{name}.csv")
    wanted = set(VITALDB_TRACKS)
    jobs = []
    with (base / "trks.csv").open(encoding="utf-8-sig", newline="") as file:
        for row in csv.DictReader(file):
            if row["tname"] in wanted:
                safe = row["tname"].replace("/", "__")
                jobs.append((f"https://api.vitaldb.net/{row['tid']}",
                             base / "tracks" / row["caseid"] / f"{safe}.csv"))
    log(f"vitaldb: {len(jobs)} numeric tracks across "
        f"{len({path.parent for _, path in jobs})} cases")
    run_parallel(jobs, workers, "vitaldb")


def physionet_zip(root: Path, name: str, project: str, version: str):
    base = root / name
    archive = base / f"{project}-{version}.zip"
    log(f"{name}: downloading {project} {version}")
    fetch(f"https://physionet.org/content/{project}/get-zip/{version}/", archive)
    if archive.exists():
        extract_zip(archive, base)
        log(f"{name}: extracted to {base}")


def mimic4wdb(root: Path, workers: int):
    base = root / "mimic4wdb"
    url = "https://physionet.org/files/mimic4wdb/0.1.0"
    fetch(f"{url}/RECORDS", base / "RECORDS")
    # Top-level RECORDS lists patient folders; each has its own RECORDS of "rec/rec" entries.
    patients = [line.strip("/") for line in (base / "RECORDS").read_text().split()]
    run_parallel([(f"{url}/{p}/RECORDS", base / p / "RECORDS") for p in patients], min(workers, 8), "mimic4wdb index")
    jobs = []
    for patient in patients:
        index = base / patient / "RECORDS"
        if not index.exists():
            continue
        for entry in index.read_text().split():
            folder, stem = entry.strip("/").split("/")[0], entry.strip("/").split("/")[-1]
            for name in (f"{stem}n.csv.gz", f"{stem}.hea"):
                jobs.append((f"{url}/{patient}/{folder}/{name}", base / patient / folder / name))
    run_parallel(jobs, min(workers, 8), "mimic4wdb numerics")


def bidmc(root: Path, workers: int):
    base = root / "bidmc"
    url = "https://physionet.org/files/bidmc/1.0.0/bidmc_csv"
    jobs = [
        (f"{url}/bidmc_{number:02d}_{part}", base / f"bidmc_{number:02d}_{part}")
        for number in range(1, 54)
        for part in ("Signals.csv", "Numerics.csv", "Breaths.csv", "Fix.txt")
    ]
    run_parallel(jobs, min(workers, 8), "bidmc")


def pb_waveforms(root: Path, workers: int):
    base = root / "pb_waveforms"
    record = session().get("https://zenodo.org/api/records/14884306", timeout=60).json()
    (base).mkdir(parents=True, exist_ok=True)
    (base / "zenodo_record.json").write_text(json.dumps(record["metadata"], indent=2))
    jobs = [(item["links"]["self"], base / item["key"]) for item in record["files"]]
    run_parallel(jobs, 4, "pb_waveforms")
    for archive in base.glob("*.zip"):
        extract_zip(archive, base / archive.stem)


def ccvw(root: Path, workers: int, links: Path | None):
    base = root / "ccvw_icu"
    if links is None or not links.exists():
        log("ccvw: skipped. Pass --ccvw-links <file> with your Science Data Bank download "
            "links (one per line) from https://doi.org/10.57760/sciencedb.26222")
        return
    jobs = []
    for line in links.read_text(encoding="utf-8").splitlines():  # URLs contain spaces
        line = line.strip()
        if "fileName=" not in line:
            continue
        name = requests.utils.unquote(line.split("fileName=")[-1].split("&")[0])
        folder = "waveforms" if "Waveform" in line else "clinical"
        jobs.append((line.replace(" ", "%20"), base / folder / name))
    run_parallel(jobs, 2, "ccvw")


def ramic(root: Path, workers: int):
    base = root / "ramic-i"
    files = {
        "ramic_respiratorydata.tab": 338192,
        "ramic_asynchronydata.tab": 373825,
        "ramic_analyticaldata.tab": 338190,
        "ramic_dailyclinicaldata.tab": 338193,
        "RAMIC_codebook.tab": 373826,
        "readme_RAMIC.txt": 468567,
    }
    local = Path(__file__).resolve().parents[3] / "data" / "ramic-i"
    jobs = []
    for name, file_id in files.items():
        if (local / name).exists() and not (base / name).exists():
            base.mkdir(parents=True, exist_ok=True)
            (base / name).write_bytes((local / name).read_bytes())
        jobs.append((f"https://dataverse.csuc.cat/api/access/datafile/{file_id}?format=original", base / name))
    run_parallel(jobs, 2, "ramic")


SOURCES = ("vitaldb", "eicu_demo", "mimic_demo", "mimic4wdb", "bidmc", "pb_waveforms", "ccvw", "ramic")


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("sources", nargs="*", choices=[*SOURCES, []], help="Subset to download (default: all).")
    parser.add_argument("--root", type=Path, default=DEFAULT_ROOT, help=f"Data folder (default {DEFAULT_ROOT}).")
    parser.add_argument("--workers", type=int, default=16)
    parser.add_argument("--ccvw-links", type=Path, help="Text file of CCVW-ICU download links.")
    args = parser.parse_args()
    args.root.mkdir(parents=True, exist_ok=True)
    log(f"data folder: {args.root}")

    for source in args.sources or SOURCES:
        started = time.time()
        try:
            if source == "vitaldb":
                vitaldb(args.root, args.workers)
            elif source == "eicu_demo":
                physionet_zip(args.root, "eicu_demo", "eicu-crd-demo", "2.0.1")
            elif source == "mimic_demo":
                physionet_zip(args.root, "mimic_demo", "mimic-iv-demo", "2.2")
            elif source == "mimic4wdb":
                mimic4wdb(args.root, args.workers)
            elif source == "bidmc":
                bidmc(args.root, args.workers)
            elif source == "pb_waveforms":
                pb_waveforms(args.root, args.workers)
            elif source == "ccvw":
                ccvw(args.root, args.workers, args.ccvw_links)
            elif source == "ramic":
                ramic(args.root, args.workers)
        except Exception as error:  # keep going with the other sources
            log(f"{source}: ERROR {error!r}")
        log(f"{source}: finished in {time.time() - started:.0f}s")


if __name__ == "__main__":
    sys.exit(main())
