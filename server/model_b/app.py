"""Loopback-only research service for historical Model B replay."""

from contextlib import asynccontextmanager
import logging
import os
from pathlib import Path
from threading import Lock

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.trustedhost import TrustedHostMiddleware
from fastapi.responses import JSONResponse

from .frozen import FrozenModel
from .replay import Replay, load_excerpts
from .schemas import CompletedBin, SensorObservation, Session


ROOT = Path(__file__).resolve().parents[2]
PIPELINE = ROOT / "data" / "data_pipeline"
log = logging.getLogger(__name__)


class SensorIntake:
    """Keep the last validated ESP32 observation per stream, separate from replay."""

    def __init__(self):
        self.latest = {}
        self.lock = Lock()

    def accept(self, item):
        key = (item.patient_id, item.session_id, item.device_id)
        with self.lock:
            previous = self.latest.get(key)
            if previous is not None and item.timestamp <= previous.timestamp:
                raise HTTPException(409, "Duplicate or out-of-order sensor timestamp for this stream")
            if key not in self.latest and len(self.latest) >= 512:
                raise HTTPException(429, "Sensor stream capacity reached")
            self.latest[key] = item
        return {
            "status": "accepted", "schema_version": item.schema_version, "source": item.source,
            "patient_id": item.patient_id, "session_id": item.session_id, "device_id": item.device_id,
            "timestamp": item.timestamp.isoformat(), "inference_status": "insufficient_data",
            "reason": "model_b_sensor_feature_pipeline_unavailable",
        }


def create_app(frozen_dir=None, prepared_dir=None, ramic_dir=None):
    frozen_dir = Path(frozen_dir or os.getenv("MODEL_B_FROZEN_DIR", PIPELINE / "milestone3" / "model_b"))
    prepared_dir = Path(prepared_dir or os.getenv("MODEL_B_PREPARED_DIR", PIPELINE / "milestone2" / "model_b"))
    ramic_dir = Path(ramic_dir or os.getenv("MODEL_B_RAMIC_DIR", ROOT / "data" / "ramic-i"))

    @asynccontextmanager
    async def lifespan(app):
        app.state.sensors = SensorIntake()
        app.state.replay = None
        try:
            model = FrozenModel(frozen_dir)
            app.state.replay = Replay(load_excerpts(prepared_dir, ramic_dir, model), model)
        except (OSError, ValueError, TypeError, KeyError, AttributeError):
            log.exception("Model B replay could not be initialized")
        yield

    app = FastAPI(title="Model B retrospective replay", version="1.0.0", lifespan=lifespan)
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=["localhost", "127.0.0.1", "testserver"])
    app.add_middleware(CORSMiddleware, allow_origins=[
        "http://localhost:5173", "http://127.0.0.1:5173",
    ], allow_methods=["GET", "POST"], allow_headers=["Content-Type"])

    @app.exception_handler(RequestValidationError)
    async def invalid_request(request: Request, error):
        detail = [
            {"loc": issue["loc"], "type": issue["type"], "message": issue["msg"].removeprefix("Value error, ")}
            for issue in error.errors()
        ]
        body = {"detail": detail}
        if request.url.path == "/v1/model-b/observations":
            body.update(status="insufficient_data", reason="invalid_replay_observation",
                        prediction_horizon={"seconds": 600})
        return JSONResponse(status_code=422, content=body)

    @app.exception_handler(HTTPException)
    async def rejected_request(request: Request, error):
        body = {"detail": error.detail}
        if request.url.path == "/v1/model-b/observations" and error.status_code == 409:
            body.update(status="insufficient_data", reason="invalid_replay_sequence",
                        prediction_horizon={"seconds": 600})
        return JSONResponse(status_code=error.status_code, content=body, headers=error.headers)

    def ready():
        if app.state.replay is None:
            raise HTTPException(503, "Frozen model or historical replay is unavailable")
        return app.state.replay

    @app.get("/health")
    def health():
        return {"status": "ok", "purpose": "retrospective_research"}

    @app.get("/ready")
    def readiness():
        ready()
        return {"status": "ready", "mode": "historical_replay"}

    @app.get("/v1/model-b/metadata")
    def metadata():
        return ready().model.metadata

    @app.get("/v1/model-b/replay")
    def catalog():
        return ready().catalog()

    @app.post("/v1/model-b/observations")
    def infer(item: CompletedBin):
        return ready().advance(item)

    @app.post("/v1/model-b/reset")
    def reset(item: Session):
        return ready().reset(item)

    @app.post("/v1/esp32/observations", status_code=202)
    def receive_sensor(item: SensorObservation):
        return app.state.sensors.accept(item)

    return app


app = create_app()
