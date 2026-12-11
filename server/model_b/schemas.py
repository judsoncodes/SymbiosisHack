"""Separate versioned contracts for the replay and future ESP32 observations."""

from datetime import datetime, timezone
import re
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, FiniteFloat, field_validator, model_validator


Identifier = Annotated[str, Field(strict=True, pattern=r"^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$")]
UTC_TIMESTAMP = r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$"


class Session(BaseModel):
    model_config = ConfigDict(extra="forbid")

    patient_id: Identifier
    session_id: Identifier


class TimedObservation(Session):
    timestamp: datetime = Field(
        description="Timestamp with an explicit UTC offset, normalized to UTC",
        json_schema_extra={"pattern": UTC_TIMESTAMP},
    )

    @field_validator("timestamp", mode="before")
    @classmethod
    def parse_timestamp(cls, value):
        if not isinstance(value, str) or not re.fullmatch(UTC_TIMESTAMP, value):
            raise ValueError("Use an ISO 8601 timestamp with an explicit UTC offset")
        try:
            result = datetime.fromisoformat(value)
        except ValueError:
            raise ValueError("Use a valid ISO 8601 timestamp with an explicit UTC offset") from None
        if result.tzinfo is None:
            raise ValueError("Timestamp must have an explicit UTC offset")
        return result.astimezone(timezone.utc)


class CompletedBin(TimedObservation):
    """A reference to exactly one completed, trusted historical source bin."""

    schema_version: Literal["ramic-replay.v1"]


class Signal(BaseModel):
    model_config = ConfigDict(extra="forbid")

    value: Annotated[FiniteFloat, Field(strict=True)] | None
    unit: Annotated[str, Field(strict=True, min_length=1, max_length=24)]
    quality: Literal["valid", "suspect", "invalid", "missing"]

    @model_validator(mode="after")
    def check_quality(self):
        if self.value is None and self.quality not in ("missing", "invalid"):
            raise ValueError("Null values require missing or invalid quality")
        if self.quality == "missing" and self.value is not None:
            raise ValueError("Missing signals must use null")
        return self

    @field_validator("value", mode="before")
    @classmethod
    def reject_boolean(cls, value):
        if isinstance(value, bool):
            raise ValueError("Use a number or null")
        return value


# Units describe transport measurements. Bounds only validate physical numeric types/ranges.
ESP32_SIGNALS = {
    "spo2": ("%", 0, 100),
    "pulse_rate": ("bpm", 0, None),
    "chest_accel_x": ("g", None, None),
    "chest_accel_y": ("g", None, None),
    "chest_accel_z": ("g", None, None),
    "airway_flow": ("L/min", None, None),
    "airway_pressure": ("cmH2O", None, None),
}


class SensorObservation(TimedObservation):
    schema_version: Literal["esp32-observation.v1"]
    source: Literal["esp32"]
    device_id: Identifier
    signals: Annotated[dict[str, Signal], Field(min_length=1, max_length=len(ESP32_SIGNALS))]

    @field_validator("signals")
    @classmethod
    def validate_channels(cls, signals):
        for name, signal in signals.items():
            if name not in ESP32_SIGNALS:
                raise ValueError("Unsupported sensor channel")
            unit, minimum, maximum = ESP32_SIGNALS[name]
            if signal.unit != unit:
                raise ValueError(f"{name} expects unit {unit}")
            if signal.value is not None and signal.quality in ("valid", "suspect"):
                below = minimum is not None and signal.value < minimum
                above = maximum is not None and signal.value > maximum
                if below or above:
                    raise ValueError(f"{name} value is outside its transport range")
        return signals
