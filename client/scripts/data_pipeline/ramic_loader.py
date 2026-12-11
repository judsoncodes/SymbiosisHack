"""Load and synchronize RAMIC-I v3 release bins without filling gaps."""

from pathlib import Path

import pandas as pd

from .pipeline_config import RAMIC_BIN_SECONDS, RAMIC_MIN_BREATH_RATIO


FILES = ("ramic_respiratorydata.tab", "ramic_asynchronydata.tab")
RESPIRATORY_COLUMNS = ("resp_rate", "tidal_volume", "peak_press", "breaths")
ANNOTATION_COLUMNS = ("DT", "breaths")


def read_source(path, origin, fields):
    raw = pd.read_csv(path, sep="\t", dtype=str, usecols=["patient_id", "time", *fields])
    raw = raw.rename(columns={"time": f"{origin}_time_original", "breaths": f"{origin}_breaths"})
    time = raw[f"{origin}_time_original"]
    if origin == "respiratory":
        raw["time"] = pd.to_datetime(time, format="ISO8601", utc=True, errors="raise")
    else:
        raw["time"] = pd.to_datetime(time, format="%d/%m/%Y %H:%M", utc=True, errors="raise")
    if raw[["patient_id", "time"]].isna().any().any() or raw.duplicated(["patient_id", "time"]).any():
        raise ValueError(f"Missing or duplicate patient/time keys in {path.name}")
    for field in fields:
        name = f"{origin}_breaths" if field == "breaths" else field
        raw[name] = pd.to_numeric(raw[name].str.replace(",", ".", regex=False), errors="coerce")
    return raw


def synchronize(respiratory, annotations):
    data = respiratory.merge(annotations, on=["patient_id", "time"], how="outer",
                             validate="one_to_one", indicator=True)
    data = data.sort_values(["patient_id", "time"]).reset_index(drop=True)
    matched = data["_merge"].eq("both")
    consecutive = data.groupby("patient_id")["time"].diff().dt.total_seconds().eq(RAMIC_BIN_SECONDS)
    connected = consecutive & matched & matched.shift(fill_value=False)
    data["segment_number"] = (~connected).groupby(data.patient_id).cumsum()
    data["segment_id"] = data.patient_id + "-" + data["segment_number"].astype(str)
    data["preceded_by_contiguous_match"] = connected
    data["followed_by_contiguous_match"] = connected.shift(-1, fill_value=False)
    dt, annotation_breaths, respiratory_breaths = data["DT"], data.annotation_breaths, data.respiratory_breaths
    same_counts = annotation_breaths.eq(respiratory_breaths) & annotation_breaths.gt(0)
    integer_counts = annotation_breaths.mod(1).eq(0) & dt.mod(1).eq(0)
    data["valid_annotation"] = matched & same_counts & integer_counts & dt.ge(0) & dt.le(annotation_breaths)
    rate = data.resp_rate.where(data.resp_rate.between(1, 60))
    data["observed_breath_ratio"] = respiratory_breaths.div(rate * (RAMIC_BIN_SECONDS / 60))
    data["adequate_breath_proxy"] = data.observed_breath_ratio.ge(RAMIC_MIN_BREATH_RATIO)
    return data


def load_ramic(root: Path):
    respiration = read_source(root / FILES[0], "respiratory", RESPIRATORY_COLUMNS)
    annotations = read_source(root / FILES[1], "annotation", ANNOTATION_COLUMNS)
    return synchronize(respiration, annotations)
