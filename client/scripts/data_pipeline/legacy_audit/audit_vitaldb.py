"""Read-only forensic audit of local VitalDB tracks. Writes a JSON summary; modifies nothing."""
import json, os, sys, time
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
import numpy as np
import pandas as pd

ROOT = Path.home() / "SymbHackss-data" / "vitaldb" / "tracks"
OUT = Path(sys.argv[1])
SPO2 = ["Solar8000__PLETH_SPO2"]
ETCO2 = ["Primus__ETCO2", "Solar8000__ETCO2"]
VENT = ["Primus__TV", "Solar8000__VENT_TV"]
RR = ["Primus__RR_CO2", "Solar8000__VENT_RR", "Solar8000__RR_CO2"]
HR = ["Solar8000__HR"]
HOLD_SPO2, HOLD_CO2 = 10.0, 20.0   # seconds a sample is carried forward; beyond = missing
ALL_TRACKS = None


def rd(case, name):
    p = ROOT / str(case) / f"{name}.csv"
    if not p.exists():
        return None
    try:
        df = pd.read_csv(p)
    except Exception:
        return None
    if df.shape[1] < 2 or df.empty:
        return None
    df = df.iloc[:, :2].dropna()
    return df.iloc[:, 0].to_numpy(float), df.iloc[:, 1].to_numpy(float)


def grid(series_list, n, hold, lo, hi):
    """1 Hz grid. Returns (value array with NaN for missing/implausible, raw array before plausibility)."""
    raw = np.full(n, np.nan)
    for s in series_list:
        if s is None:
            continue
        t, v = s
        idx = np.floor(t).astype(int)
        ok = (idx >= 0) & (idx < n)
        tmp = np.full(n, np.nan)
        tmp[idx[ok]] = v[ok]
        # carry forward up to hold seconds
        ser = pd.Series(tmp).ffill(limit=int(hold))
        arr = ser.to_numpy()
        m = np.isnan(raw)
        raw[m] = arr[m]
    val = np.where((raw >= lo) & (raw <= hi), raw, np.nan)
    return val, raw


def runs(mask):
    """Return list of (start, end_exclusive) for True runs."""
    m = np.concatenate([[0], mask.astype(np.int8), [0]])
    d = np.diff(m)
    s = np.flatnonzero(d == 1)
    e = np.flatnonzero(d == -1)
    return list(zip(s, e))


def episodes(ev, merge_gap):
    out = []
    for s, e in ev:
        if out and s - out[-1][1] < merge_gap:
            out[-1] = (out[-1][0], e)
        else:
            out.append((s, e))
    return out


def process(case):
    d = ROOT / str(case)
    present = {f.name[:-4]: f.stat().st_size for f in d.iterdir() if f.suffix == ".csv"}
    res = {"case": case, "tracks": {k: v for k, v in present.items()}}
    spo2s = [rd(case, n) for n in SPO2]
    co2s = [rd(case, n) for n in ETCO2]
    vts = [rd(case, n) for n in VENT]
    rrs = [rd(case, n) for n in RR]
    hrs = [rd(case, n) for n in HR]
    # sampling interval stats
    dts = {}
    for name, s in (("spo2", spo2s[0]), ("etco2_primus", co2s[0]), ("etco2_solar", co2s[1]), ("vt_primus", vts[0])):
        if s is not None and len(s[0]) > 5:
            dts[name] = float(np.median(np.diff(s[0])))
    res["dt"] = dts
    allt = [s[0].max() for s in (*spo2s, *co2s, *vts, *rrs, *hrs) if s is not None]
    if not allt:
        res["usable"] = False
        return res
    # ventilated span (breathing vt + rr present), as in build_vitaldb.py
    vt_v, _ = grid(vts, int(max(allt)) + 1, 90, 50, 1500) if any(v is not None for v in vts) else (None, None)
    rr_v, _ = grid(rrs, int(max(allt)) + 1, 90, 4, 60) if any(v is not None for v in rrs) else (None, None)
    n_all = int(max(allt)) + 1
    res["record_seconds"] = n_all
    if vt_v is None or rr_v is None or spo2s[0] is None:
        res["usable"] = False
        res["reason"] = "no vt/rr or no spo2"
        return res
    vent = ~np.isnan(vt_v) & ~np.isnan(rr_v)
    if vent.sum() < 3600:
        res["usable"] = False
        res["reason"] = "<60 min ventilated"
        return res
    first, last = np.flatnonzero(vent)[[0, -1]]
    n = last + 1
    sl = slice(first, n)
    res["usable"] = True
    res["span_seconds"] = int(n - first)
    res["has_etco2"] = any(c is not None for c in co2s)

    sp, sp_raw = grid(spo2s, n_all, HOLD_SPO2, 50, 100)
    co, co_raw = grid(co2s, n_all, HOLD_CO2, 10, 100) if res["has_etco2"] else (np.full(n_all, np.nan),) * 2
    hr, _ = grid(hrs, n_all, HOLD_SPO2, 25, 220)
    sp, sp_raw, co, co_raw, hr, vt_s = sp[sl], sp_raw[sl], co[sl], co_raw[sl], hr[sl], vt_v[sl]
    L = len(sp)
    res["miss"] = {
        "spo2_valid_pct": float(np.isfinite(sp).mean() * 100),
        "spo2_raw_implausible_pct": float((np.isfinite(sp_raw) & ~np.isfinite(sp)).mean() * 100),
        "etco2_valid_pct": float(np.isfinite(co).mean() * 100),
        "etco2_raw_implausible_pct": float((np.isfinite(co_raw) & ~np.isfinite(co)).mean() * 100),
        "hr_valid_pct": float(np.isfinite(hr).mean() * 100),
    }

    def detect(kind, valid):
        if kind == "spo2":
            cond, minlen = (valid < 90), 60
        else:
            cond, minlen = (valid > 50), 300
        cond = np.where(np.isfinite(valid), cond, False)
        ev = [(s, e) for s, e in runs(cond) if e - s >= minlen]
        return ev

    out = {}
    for kind, sig, raw in (("spo2", sp, sp_raw), ("etco2", co, co_raw)):
        if kind == "etco2" and not res["has_etco2"]:
            out[kind] = {"events": [], "episodes": [], "uncertain": []}
            continue
        ev = detect(kind, sig)
        # unfiltered variant: only drop NaN, no plausibility floor (raw)  -> impact of plausibility rule
        raw_cond = np.where(np.isfinite(raw), (raw < 90) if kind == "spo2" else (raw > 50), False)
        raw_ev = [(s, e) for s, e in runs(raw_cond) if e - s >= (60 if kind == "spo2" else 300)]
        eps = episodes(ev, 900)
        unc = []
        for s, e in eps:
            reasons = []
            seg = sig[s:e]
            # flatline: zero variance across episode of >=5 min
            vs = seg[np.isfinite(seg)]
            if len(vs) > 150 and np.ptp(vs) == 0:
                reasons.append("flatline")
            # abrupt onset: step from previous valid value
            pre = sig[max(0, s - 30):s]
            pre = pre[np.isfinite(pre)]
            if len(pre) and np.isfinite(sig[s]):
                step = pre[-1] - sig[s]
                if (kind == "spo2" and step >= 15) or (kind == "etco2" and -step >= 20):
                    reasons.append("abrupt_onset")
            # HR missing during spo2 episode (pleth signal not corroborated)
            if kind == "spo2":
                hseg = hr[s:e]
                if np.isfinite(hseg).mean() < 0.5:
                    reasons.append("hr_uncorroborated")
                # also: discontinuity - spo2 median within first/last 10s is within 3 pts of 90 => borderline, not artifact; skip
            if kind == "etco2":
                v = vt_s[s:e]
                if np.isfinite(v).mean() < 0.5:
                    reasons.append("ventilation_absent")
                if len(vs) and np.median(vs) > 90:
                    reasons.append("implausible_high")
            unc.append(reasons)
        # nonzero ratio helps spot capnography zero-fill (value 0 counts) for data quality
        zero_pct = float((co_raw == 0).mean() * 100) if kind == "etco2" else float((sp_raw == 0).mean() * 100)
        out[kind] = {"events": [(int(s), int(e)) for s, e in ev], "episodes": [(int(s), int(e)) for s, e in eps],
                     "uncertain": unc, "raw_event_count": len(raw_ev), "zero_pct": zero_pct}
    res["spo2"] = out["spo2"]
    res["etco2"] = out["etco2"]
    # minute-level repo definition reproduction (spo2<90 for >=2 consecutive min; etco2>=50 for >=3 consecutive min)
    nm = L // 60
    def minute_med(a):
        a = a[: nm * 60].reshape(nm, 60)
        with np.errstate(all="ignore"):
            return np.nanmedian(a, axis=1)
    import warnings
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        msp, mco = minute_med(sp), minute_med(co)
    h = runs(np.where(np.isfinite(msp), msp < 90, False)); h = [r for r in h if r[1]-r[0] >= 2]
    c = runs(np.where(np.isfinite(mco), mco >= 50, False)); c = [r for r in c if r[1]-r[0] >= 3]
    res["repo_def"] = {"hypox": len(h), "hyperc": len(c)}
    return res


if __name__ == "__main__":
    cases = sorted(int(p.name) for p in ROOT.iterdir() if p.is_dir())
    if len(sys.argv) > 2:
        cases = cases[: int(sys.argv[2])]
    t0 = time.time()
    results = []
    with ProcessPoolExecutor(max(1, (os.cpu_count() or 2) - 1)) as pool:
        for i, r in enumerate(pool.map(process, cases, chunksize=16), 1):
            results.append(r)
            if i % 500 == 0:
                print(i, round(time.time() - t0), flush=True)
    OUT.write_text(json.dumps(results))
    print("done", len(results), round(time.time() - t0))
