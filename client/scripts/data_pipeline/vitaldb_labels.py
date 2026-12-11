"""Label five-minute decisions with separate positive, negative and censor status."""

import numpy as np

from .pipeline_config import HORIZON_SECONDS, POLICIES, POST_EVENT_SECONDS, STEP_SECONDS, WARMUP_SECONDS
from .vitaldb_events import phase_at, phase_bounds


def decision_times(case, tracks):
    last = max((track.time[-1] for track in tracks.values() if len(track.time)), default=None)
    if last is None:
        return np.array([])
    stop = min(case["caseend"], last)
    return np.arange(case["casestart"] + WARMUP_SECONDS, stop, STEP_SECONDS, dtype=float)


def continuously_observed(support, start, end):
    i = np.searchsorted(support[:, 0], start, side="right") - 1
    return i >= 0 and support[i, 1] >= end


def prediction_rows(case, times, events, unresolved, supports):
    rows = []
    for policy in POLICIES:
        phase_key = "maintenance" if policy.name == "strict" else "anesthesia"
        phase = phase_bounds(case, phase_key)
        eligible_key = policy.name + "_eligible"
        for t in times:
            end = t + HORIZON_SECONDS
            status, reason, target, event_id = classify(case, t, end, phase, events, eligible_key,
                                                        unresolved, supports[policy.name])
            rows.append({
                "caseid": case["caseid"], "subjectid": case["subjectid"], "decision_s": float(t),
                "horizon_end_s": float(end), "policy": policy.name, "phase": phase_at(case, t),
                "status": status, "reason": reason, "target": target, "event_id": event_id,
            })
    return rows


def classify(case, t, end, phase, events, eligible_key, unresolved, support):
    if any(e["start_s"] <= t <= e["end_s"] for e in events):
        return "ineligible", "during_event", None, None
    if any(e["end_s"] < t < e["end_s"] + POST_EVENT_SECONDS for e in events):
        return "ineligible", "post_event_15min", None, None
    if phase is None or not phase[0] <= t < phase[1]:
        return "ineligible", "decision_outside_policy_phase", None, None
    relevant = [e for e in events if t < e["start_s"] <= end]
    if any(not e[eligible_key] for e in relevant):
        return "censored", "excluded_event_in_horizon", None, None
    # An unresolved interval makes a negative unsafe. For a positive, only an
    # earlier unresolved interval affects attribution of the first onset.
    candidate = relevant[0] if relevant else None
    endpoint = candidate["start_s"] if candidate else end
    if any(r.start <= endpoint and r.end >= t for r in unresolved):
        return "censored", "unresolved_low_observation", None, None
    if candidate:
        if continuously_observed(support, t, endpoint):
            return "positive", None, 1, candidate["event_id"]
        return "censored", "gap_before_observed_onset", None, None
    if end > case["caseend"]:
        return "censored", "recording_ends_within_horizon", None, None
    if end >= phase[1]:
        return "censored", "policy_phase_ends_within_horizon", None, None
    if not continuously_observed(support, t, end):
        return "censored", "insufficient_horizon_observation", None, None
    return "negative", None, 0, None
