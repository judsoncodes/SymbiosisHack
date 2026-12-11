"""Prespecified settings for the Milestone 2 data products."""

from dataclasses import asdict, dataclass

VERSION = "milestone2-v1"
SEED = 731
TEST_FRACTION = 0.20
FOLDS = 5
MIN_STRICT_EVENTS = 100
MIN_STRICT_PATIENTS = 50
LOW_SPO2 = 90
SPO2_BOUNDS = (50, 100)
MIN_EVENT_SECONDS = 60
MERGE_GAP_SECONDS = 900
POST_EVENT_SECONDS = 900
HORIZON_SECONDS = 3600
STEP_SECONDS = 300
WARMUP_SECONDS = 900
FLATLINE_SECONDS = 150
ABRUPT_POINTS = 15
MIN_HR_COVERAGE = 0.50
END_FOLLOWUP_SECONDS = 6
LOOKBACK_SECONDS = 1800
BLOCK_SECONDS = 300
SPO2_SLOPE_MIN_READINGS = 450
SPO2_SLOPE_MIN_SPAN = 1500
SPO2_CHANGE_MIN_READINGS = 75
RAMIC_BIN_SECONDS = 600
RAMIC_MIN_BREATH_RATIO = 0.80


@dataclass(frozen=True)
class Policy:
    name: str
    gap: float
    event_coverage: float


STRICT = Policy("strict", 3.5, 0.97)
LENIENT = Policy("lenient", 6, 0.90)
POLICIES = (STRICT, LENIENT)

# Logical name, source track, source unit, canonical unit, canonical bounds, factor.
VITAL_TRACKS = {
    "spo2": ("Solar8000/PLETH_SPO2", "%", "%", SPO2_BOUNDS, 1.0),
    "hr": ("Solar8000/HR", "bpm", "bpm", (25, 220), 1.0),
    "etco2": ("Primus/ETCO2", "mmHg", "mmHg", (10, 100), 1.0),
    "rr": ("Primus/RR_CO2", "breaths/min", "breaths/min", (4, 60), 1.0),
    "mv": ("Primus/MV", "L/min", "L/min", (0.5, 30), 1.0),
    "vt": ("Primus/TV", "mL", "mL", (50, 1500), 1.0),
    "pip": ("Primus/PIP_MBAR", "mbar", "cmH2O", (3, 80), 100 / 98.0665),
}
RAMIC_UNITS = {
    "DT": "events/10 min",
    "breaths": "breaths/10 min",
    "resp_rate": "breaths/min",
    "tidal_volume": "mL",
    "peak_press": "cmH2O",
}


def configuration():
    settings = {
        name.lower(): value
        for name, value in globals().items()
        if name.isupper() and isinstance(value, (str, int, float, dict, tuple)) and name != "POLICIES"
    }
    settings["policies"] = [asdict(policy) for policy in POLICIES]
    settings["datasets"] = {
        "vitaldb": "https://physionet.org/content/vitaldb/1.0.0/",
        "ramic": "RAMIC-I v3.0, https://doi.org/10.34810/DATA2509",
    }
    return settings
