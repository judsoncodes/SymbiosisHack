"""Post-hoc, development-only Model A counts and review plots. No training."""

import argparse
from collections import Counter
from pathlib import Path
from types import SimpleNamespace
import json

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
import pandas as pd

from .pipeline_config import VITAL_TRACKS
from .pipeline_io import atomic_write, sha256_file, write_json, write_table
from .vitaldb_events import phase_bounds
from .vitaldb_labels import classify
from .vitaldb_scan import CASE_COLUMNS, read_case


SEED = 731
REVIEW_SIZE = 30
SIGNAL_TITLES = {"spo2": "SpO₂", "hr": "Heart rate", "etco2": "EtCO₂",
                 "rr": "Respiratory rate", "mv": "Minute ventilation", "vt": "Tidal volume",
                 "pip": "Peak inspiratory pressure"}


def dev_table(source, name, patients):
    table = pd.read_parquet(source / f"{name}.parquet", filters=[("subjectid", "in", sorted(patients))])
    if not set(table.subjectid) <= patients:
        raise ValueError("Locked test subject reached Model A review")
    return table


def summarize(events, decisions, field):
    accepted = events.loc[events[field]]
    positive = decisions.loc[decisions.status.eq("positive")]
    linked = accepted.loc[accepted.event_id.isin(positive.event_id)]
    return {"episodes": len(accepted), "subjects_with_events": accepted.subjectid.nunique(),
            "prediction_linked_episodes": len(linked), "prediction_linked_subjects": linked.subjectid.nunique(),
            "decisions": decisions.status.value_counts().to_dict()}


def assign_alternative(events):
    events = events.copy()
    phase_known = ~events.phase_start.eq("ambiguous") & ~events.phase_end.eq("ambiguous")
    phase = events.phase_start.eq("maintenance") & events.phase_end.eq("maintenance")
    events["alternative_eligible"] = events.lenient_eligible & phase
    reasons = []
    for row, known, maintenance in zip(events.itertuples(), phase_known, phase):
        reason = row.lenient_exclusion_reasons.split("|") if row.lenient_exclusion_reasons else []
        if not known:
            reason.append("operative_phase_ambiguous")
        elif not maintenance:
            reason.append("episode_not_entirely_in_operative_maintenance")
        reasons.append("|".join(reason))
    events["alternative_exclusion_reasons"] = reasons
    return events


def reclassify(decisions, events, inventory, quality, observation):
    all_cases = {case["caseid"]: case for case in
                 inventory[list(CASE_COLUMNS)].drop_duplicates("caseid").to_dict("records")}
    all_events = {case: group[["event_id", "start_s", "end_s", "alternative_eligible"]].to_dict("records")
                  for case, group in events.groupby("caseid")}
    all_unresolved = {case: [SimpleNamespace(start=r.start_s, end=r.end_s) for r in group.itertuples()]
                      for case, group in quality.loc[quality.reason.eq("unresolved_short_low_run")].groupby("caseid")}
    supports = {case: group[["start_s", "end_s"]].to_numpy() for case, group in
                observation.loc[observation.policy.eq("lenient")].groupby("caseid")}
    result = []
    for caseid, group in decisions.loc[decisions.policy.eq("lenient")].groupby("caseid"):
        case = all_cases[caseid]
        phase = phase_bounds(case, "maintenance")
        for row in group.itertuples():
            status, reason, target, event_id = classify(
                case, row.decision_s, row.horizon_end_s, phase, all_events.get(caseid, ()),
                "alternative_eligible", all_unresolved.get(caseid, ()), supports.get(caseid, np.empty((0, 2))))
            result.append({"caseid": caseid, "subjectid": row.subjectid, "decision_s": row.decision_s,
                           "horizon_end_s": row.horizon_end_s, "status": status, "reason": reason,
                           "target": target, "event_id": event_id})
    output = pd.DataFrame(result)
    output["target"] = output.target.astype("Int8")
    return output


def review_plot(root, output, event, constituents):
    case = {key: getattr(event, key) for key in CASE_COLUMNS}
    tracks, inventory = read_case(root, case)
    start, end = event.start_s, event.end_s
    left, right = max(case["casestart"], start - 900), min(case["caseend"], end + 600)
    relative = lambda seconds: (seconds - start) / 60
    figure, axes = plt.subplots(len(tracks), 1, sharex=True, figsize=(10.5, 9.4))
    unavailable = []
    for (signal, track), axis, metadata in zip(tracks.items(), axes, inventory):
        axis.axvspan(0, relative(end), color="#d26d44", alpha=.12)
        for row in constituents.itertuples():
            axis.axvspan(relative(row.start_s), relative(row.end_s), color="#d26d44", alpha=.23)
        for key, color in (("opstart", "#777777"), ("opend", "#777777"), ("aneend", "#702f69")):
            boundary = case[key]
            if np.isfinite(boundary) and left <= boundary <= right:
                axis.axvline(relative(boundary), linestyle=":", color=color, linewidth=.9)
                if signal == "spo2":
                    axis.text(relative(boundary), .98, key, transform=axis.get_xaxis_transform(),
                              fontsize=7, ha="right", va="top", color=color)
        keep = (track.time >= left) & (track.time <= right)
        t, v, valid = track.time[keep], track.values[keep], track.valid[keep]
        if not np.isfinite(v).any():
            unavailable.append(signal)
            axis.text(.02, .77, "No finite native observations in this window", transform=axis.transAxes, fontsize=8)
            axis.axvspan(relative(left), relative(right), color="#9aa4ac", alpha=.12, zorder=-1)
        else:
            gap = 6 if signal in ("spo2", "hr") else 21
            breaks = np.flatnonzero(np.diff(t) > gap) + 1
            for a,b in zip(np.r_[left,t[breaks-1],t[-1]],np.r_[t[0],t[breaks],right]):
                if b-a > gap:
                    axis.axvspan(relative(a), relative(b), color="#8a9ba8", alpha=.27, zorder=-1)
            x = relative(t)
            y = np.where(valid, v, np.nan)
            axis.plot(np.insert(x, breaks, np.nan), np.insert(y, breaks, np.nan),
                      color="#17465d", linewidth=.9, marker=".", markersize=1.7)
            bad = ~valid & np.isfinite(v)
            if bad.any():
                axis.scatter(x[bad], v[bad], marker="x", color="#b12728", s=12)
            nonfinite = ~np.isfinite(v)
            if nonfinite.any():
                axis.plot(x[nonfinite], np.full(nonfinite.sum(), .93), "|", color="#b12728", markersize=4,
                          transform=axis.get_xaxis_transform())
        if signal == "spo2":
            axis.axhline(90, color="#a73b26", linestyle="--", linewidth=.8)
        axis.axvline(0, color="#ac542c", linewidth=.75)
        axis.grid(axis="y", linewidth=.35, alpha=.42)
        axis.set_ylabel(f"{SIGNAL_TITLES[signal]}\n{VITAL_TRACKS[signal][2]}", fontsize=8)
    axes[-1].set_xlim(relative(left), relative(right))
    axes[-1].set_xlabel("Minutes relative to observed episode onset")
    figure.suptitle(f"{event.event_id} · subject {event.subjectid} · "
                    f"{event.elapsed_s:.1f} s span · operative maintenance", y=.98, fontsize=12)
    flags = str(event.quality_flags or "none").replace("|", ", ")
    figure.text(.08, .947, f"Ledger flags: {flags}", fontsize=8.5)
    figure.text(.08, .026, "Orange: episode and low constituents. Grey: native recording gaps. "
                "Red marks: flagged values or missing/conflicting observations.", fontsize=7.7)
    figure.subplots_adjust(top=.91, bottom=.078, left=.105, right=.98, hspace=.20)
    atomic_write(output, lambda staged: figure.savefig(staged, format="png", dpi=135))
    plt.close(figure)
    return "|".join(unavailable), left, right


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, required=True, help="Milestone 2 Model A data directory")
    parser.add_argument("--raw", type=Path, required=True, help="Native VitalDB directory")
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--plots", type=Path, required=True)
    args = parser.parse_args()
    lock = json.loads((args.source / "test_lock.json").read_text(encoding="utf-8"))
    patients = {int(x) for x in lock["development_patients"]}
    if patients & {int(x) for x in lock["test_patients"]}:
        raise ValueError("Model A development patients overlap the test lock")
    events = assign_alternative(dev_table(args.source, "event_ledger", patients))
    parent = dev_table(args.source, "decisions", patients)
    inventory = dev_table(args.source, "track_manifest", patients)
    observations = dev_table(args.source, "observation_intervals", patients)
    quality = dev_table(args.source, "quality_intervals", patients)
    decisions = reclassify(parent, events, inventory, quality, observations)
    write_table(args.output / "development_alternative_ledger.parquet", events)
    write_table(args.output / "development_alternative_decisions.parquet", decisions)
    chosen = events.loc[events.alternative_eligible]
    accepted_subjects = set(chosen.subjectid)
    has_candidate = set(events.subjectid)
    has_lenient = set(events.loc[events.lenient_eligible, "subjectid"])
    readable = set(inventory.loc[inventory.signal.eq("spo2") & inventory.status.eq("ok") &
                                 inventory["rows"].gt(0), "subjectid"])
    subject_reasons = {
        "no_readable_nonempty_spo2": patients - readable - has_candidate,
        "no_native_candidate_episode": (patients & readable) - has_candidate,
        "all_episodes_failed_original_lenient_rules": has_candidate - has_lenient,
        "no_lenient_episode_entirely_within_maintenance": has_lenient - accepted_subjects,
    }
    if sum(map(len, subject_reasons.values())) != len(patients - accepted_subjects):
        raise ValueError("Model A subject exclusion counts are incomplete or overlapping")
    review = {
        "scope": "development_only", "post_hoc": True, "plot_seed": SEED,
        "development_subjects": len(patients), "native_candidate_episodes": len(events),
        "original_strict": summarize(events, parent.loc[parent.policy.eq("strict")], "strict_eligible"),
        "original_lenient": summarize(events, parent.loc[parent.policy.eq("lenient")], "lenient_eligible"),
        "alternative": summarize(events, decisions, "alternative_eligible"),
        "alternative_window_reasons": decisions.reason.value_counts().to_dict(),
        "excluded_episodes": len(events) - len(chosen),
        "excluded_episode_reasons": dict(Counter(reason for codes in events.alternative_exclusion_reasons
                                                for reason in codes.split("|") if reason)),
        "excluded_subjects": len(patients - accepted_subjects),
        "excluded_subject_reasons": {reason: len(ids) for reason, ids in subject_reasons.items()},
        "inputs": {name: sha256_file(args.source / name) for name in
                   ("test_lock.json", "event_ledger.parquet", "decisions.parquet", "track_manifest.parquet",
                    "quality_intervals.parquet", "observation_intervals.parquet", "event_constituents.parquet")},
    }
    if len(chosen) < REVIEW_SIZE:
        raise ValueError("Fewer than 30 eligible events for random review")
    write_json(args.output / "cohort_summary.json", review)
    print(review["alternative"], flush=True)
    sampled = chosen.sort_values("event_id").sample(n=REVIEW_SIZE, random_state=SEED)
    constituents = dev_table(args.source, "event_constituents", patients)
    manifest = []
    for sequence, event in enumerate(sampled.itertuples(), 1):
        filename = f"{sequence:02d}_{event.event_id}.png"
        missing, left, right = review_plot(args.raw, args.plots / filename, event,
                                           constituents.loc[constituents.event_id.eq(event.event_id)])
        manifest.append({"review_order": sequence, "event_id": event.event_id, "caseid": event.caseid,
                         "subjectid": event.subjectid, "start_s": event.start_s, "end_s": event.end_s,
                         "window_start_s": left, "window_end_s": right, "minimum_spo2_pct": event.minimum_spo2_pct,
                         "quality_flags": event.quality_flags, "channels_without_finite_readings": missing,
                         "positive_windows_linked": int(decisions.event_id.eq(event.event_id).sum()),
                         "plot_filename": filename, "human_review": ""})
        atomic_write(args.plots / "review_manifest.csv",
                     lambda staged: pd.DataFrame(manifest).to_csv(staged, index=False))
    print(f"Saved {len(manifest)} development-only trace plots and the review manifest.", flush=True)


if __name__ == "__main__":
    main()
