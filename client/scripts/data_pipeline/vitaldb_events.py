"""Build a desaturation ledger using native timestamp support."""

from dataclasses import dataclass

import numpy as np

from .pipeline_config import (
    ABRUPT_POINTS, END_FOLLOWUP_SECONDS, FLATLINE_SECONDS, LENIENT, LOW_SPO2,
    MERGE_GAP_SECONDS, MIN_EVENT_SECONDS, MIN_HR_COVERAGE, STRICT,
)


def chains(mask, linked):
    """Inclusive indexes of consecutive observations connected by reliable intervals."""
    starts = mask & ~np.r_[False, linked]
    ends = mask & ~np.r_[linked, False]
    return list(zip(np.flatnonzero(starts), np.flatnonzero(ends)))


def intervals(track, gap):
    if not len(track.time):
        return np.empty((0, 2))
    adjacent = track.valid[:-1] & track.valid[1:] & (np.diff(track.time) <= gap)
    return np.asarray([(track.time[a], track.time[b]) for a, b in chains(track.valid, adjacent)]).reshape(-1, 2)


def coverage(support, start, end):
    if end <= start:
        return 0.0
    overlap = np.minimum(support[:, 1], end) - np.maximum(support[:, 0], start)
    return float(np.clip(overlap, 0, None).sum() / (end - start))


def phase_bounds(case, phase):
    keys = ("opstart", "opend") if phase == "maintenance" else ("anestart", "aneend")
    left, right = (case[k] for k in keys)
    if not np.isfinite([left, right]).all() or left >= right:
        return None
    if phase == "maintenance":
        anesthesia = phase_bounds(case, "anesthesia")
        if anesthesia is None or left < anesthesia[0] or right > anesthesia[1]:
            return None
    return left, right


def phase_at(case, time):
    anesthesia = phase_bounds(case, "anesthesia")
    maintenance = phase_bounds(case, "maintenance")
    if anesthesia is None:
        return "ambiguous"
    if not anesthesia[0] <= time < anesthesia[1]:
        return "outside_anaesthesia"
    if maintenance is None:
        return "ambiguous"
    if time < maintenance[0]:
        return "induction"
    if time < maintenance[1]:
        return "maintenance"
    return "emergence_proxy"


@dataclass(frozen=True)
class Run:
    first: int
    last: int
    start: float
    end: float


def low_runs(track, gap):
    if not len(track.time):
        return []
    low = track.valid & (track.values < LOW_SPO2)
    linked = low[:-1] & low[1:] & (np.diff(track.time) <= gap)
    return [Run(a, b, float(track.time[a]), float(track.time[b])) for a, b in chains(low, linked)]


def merge_runs(runs, gap=MERGE_GAP_SECONDS):
    groups = []
    for run in runs:
        if groups and run.start - groups[-1][-1].end < gap:
            groups[-1].append(run)
        else:
            groups.append([run])
    return groups


def observed_boundary(track, index, step, gap):
    neighbor = index + step
    return (0 <= neighbor < len(track.time) and track.valid[neighbor]
            and track.values[neighbor] >= LOW_SPO2
            and abs(track.time[neighbor] - track.time[index]) <= gap)


def boundary_uncertain(track, group, gap):
    return any(not (observed_boundary(track, run.first, -1, gap)
                   and observed_boundary(track, run.last, 1, gap)) for run in group)


def event_rows(case, spo2, hr, source, supports):
    candidates = low_runs(spo2, LENIENT.gap)
    qualified = [r for r in candidates if r.end - r.start >= MIN_EVENT_SECONDS]
    unresolved = [
        r for r in candidates if r.end - r.start < MIN_EVENT_SECONDS
        and boundary_uncertain(spo2, [r], LENIENT.gap)
    ]
    hr_support = intervals(hr, LENIENT.gap)
    rows, constituents = [], []
    for ordinal, group in enumerate(merge_runs(qualified), 1):
        first, last = group[0], group[-1]
        start, end = first.start, last.end
        values = np.concatenate([spo2.values[r.first:r.last + 1] for r in group])
        strict_coverage = coverage(supports["strict"], start, end)
        lenient_coverage = coverage(supports["lenient"], start, end)
        hr_coverage = coverage(hr_support, start, end)
        support = [float(np.max(np.diff(spo2.time[r.first:r.last + 1]))) for r in group]
        maximum_unobserved = max((b[0] - a[1] for a, b in zip(
            supports["strict"], supports["strict"][1:]) if a[1] < end and b[0] > start), default=0.0)
        strict_boundary = boundary_uncertain(spo2, group, STRICT.gap)
        lenient_boundary = boundary_uncertain(spo2, group, LENIENT.gap)
        strict_continuity = all(gap <= STRICT.gap for gap in support)
        preceding = first.first - 1
        abrupt = (preceding >= 0 and spo2.valid[preceding]
                  and start - spo2.time[preceding] <= LENIENT.gap
                  and spo2.values[preceding] - spo2.values[first.first] >= ABRUPT_POINTS)
        flat = any(r.end - r.start >= FLATLINE_SECONDS and
                   np.ptp(spo2.values[r.first:r.last + 1]) == 0 for r in group)
        disconnected = bool(abrupt and hr_coverage < MIN_HR_COVERAGE)
        artifact = bool(flat and (abrupt or hr_coverage < MIN_HR_COVERAGE))
        case_tail = case["caseend"] - end < END_FOLLOWUP_SECONDS
        truncated = not observed_boundary(spo2, last.last, 1, LENIENT.gap) and (
            last.last == len(spo2.time) - 1 or case_tail)
        insufficient_followup = spo2.time[-1] - end < END_FOLLOWUP_SECONDS
        maintenance = phase_bounds(case, "maintenance")
        anesthesia = phase_bounds(case, "anesthesia")
        start_phase, end_phase = phase_at(case, start), phase_at(case, end)
        phase_ambiguity = maintenance is None
        strict_phase = maintenance is not None and maintenance[0] <= start and end < maintenance[1]
        lenient_phase = anesthesia is not None and anesthesia[0] <= start and end < anesthesia[1]

        flags = {
            "insufficient_spo2_coverage": strict_coverage < STRICT.event_coverage,
            "missing_signal_interval": maximum_unobserved > STRICT.gap,
            "flatline": flat, "abrupt_onset": abrupt, "suspected_disconnection": disconnected,
            "uncertain_boundary": strict_boundary, "case_phase_ambiguity": phase_ambiguity,
            "recording_truncation": truncated, "insufficient_followup": insufficient_followup,
            "excluded_strict_phase": not strict_phase,
        }
        shared = ["suspected_clear_artifact"] if artifact else []
        strict_reasons = shared + [
            reason for reason, failed in (
                ("strict_spo2_coverage", strict_coverage < STRICT.event_coverage),
                ("strict_missing_interval", maximum_unobserved > LENIENT.gap),
                ("strict_continuity", not strict_continuity),
                ("uncertain_boundary", strict_boundary),
                ("insufficient_followup", insufficient_followup),
                ("suspected_disconnection", disconnected),
                ("case_phase_ambiguity", phase_ambiguity),
                ("outside_operative_maintenance", maintenance is not None and not strict_phase),
            ) if failed
        ]
        lenient_reasons = shared + [
            reason for reason, failed in (
                ("lenient_spo2_coverage", lenient_coverage < LENIENT.event_coverage),
                ("anaesthesia_phase_unavailable", anesthesia is None),
                ("outside_documented_anaesthesia", anesthesia is not None and not lenient_phase),
            ) if failed
        ]
        event_id = f"vdb-{case['caseid']}-{ordinal:03}"
        rows.append({
            **case, "event_id": event_id, "source_file": source, "start_s": start, "end_s": end,
            "elapsed_s": end - start, "low_observed_span_s": sum(r.end - r.start for r in group),
            "minimum_spo2_pct": float(values.min()), "constituents": len(group),
            "strict_spo2_coverage": strict_coverage, "lenient_spo2_coverage": lenient_coverage,
            "hr_coverage": hr_coverage, "max_strict_unsupported_gap_s": float(maximum_unobserved),
            "strict_boundary_known": not strict_boundary, "lenient_boundary_known": not lenient_boundary,
            "phase_start": start_phase, "phase_end": end_phase, "case_tail": bool(case_tail),
            "quality_flags": "|".join(k for k, v in flags.items() if v),
            "strict_eligible": not strict_reasons, "strict_exclusion_reasons": "|".join(strict_reasons),
            "lenient_eligible": not lenient_reasons, "lenient_exclusion_reasons": "|".join(lenient_reasons),
        })
        constituents.extend({
            "caseid": case["caseid"], "subjectid": case["subjectid"], "event_id": event_id,
            "start_s": r.start, "end_s": r.end, "native_readings": r.last - r.first + 1,
            "source_file": source,
        } for r in group)
    return rows, constituents, unresolved


def quality_intervals(case, track, source, support, unresolved):
    """Retain review intervals separately from features and labels."""
    def row(reason, start, end):
        return {"caseid": case["caseid"], "subjectid": case["subjectid"], "source_file": source,
                "reason": reason, "start_s": float(start), "end_s": float(end)}

    rows = []
    cursor = case["casestart"]
    for start, end in support:
        if start > cursor:
            rows.append(row("missing_or_invalid_spo2_interval", cursor, start))
        cursor = end
    if cursor < case["caseend"]:
        rows.append(row("missing_or_invalid_spo2_interval", cursor, case["caseend"]))
    if len(track.time):
        for reason, mask in (
            ("implausible_spo2_value", np.isfinite(track.values) & ~track.valid),
            ("nonfinite_or_conflicting_spo2_value", ~np.isfinite(track.values)),
        ):
            linked = mask[:-1] & mask[1:] & (np.diff(track.time) <= LENIENT.gap)
            rows.extend(row(reason, track.time[a], track.time[b]) for a, b in chains(mask, linked))
        cadence = np.diff(track.time) <= LENIENT.gap
        flat_link = track.valid[:-1] & track.valid[1:] & cadence & (np.diff(track.values) == 0)
        rows.extend(row("flatline_spo2", track.time[a], track.time[b])
                    for a, b in chains(track.valid, flat_link)
                    if track.time[b] - track.time[a] >= FLATLINE_SECONDS)
        abrupt = track.valid[:-1] & track.valid[1:] & cadence & (np.abs(np.diff(track.values)) >= ABRUPT_POINTS)
        rows.extend(row("abrupt_spo2_change", track.time[i - 1], track.time[i])
                    for i in np.flatnonzero(abrupt) + 1)
    rows.extend(row("unresolved_short_low_run", r.start, r.end) for r in unresolved)
    if phase_bounds(case, "maintenance") is None:
        rows.append(row("case_phase_ambiguity", case["casestart"], case["caseend"]))
    if coverage(support, case["casestart"], case["caseend"]) < LENIENT.event_coverage:
        rows.append(row("insufficient_case_spo2_coverage", case["casestart"], case["caseend"]))
    return rows
