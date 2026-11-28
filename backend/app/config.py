from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parent.parent


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=BACKEND_DIR / ".env", extra="ignore")

    database_url: str = "postgresql+psycopg://postgres@localhost:5432/pothole_triage"
    photo_dir: Path = Path("../data/photos")
    # Set in the cloud: photos go to this private Cloud Storage bucket instead of photo_dir.
    storage_bucket: str = ""
    # Built frontend (npm run build) served by the backend in the cloud; empty = not served.
    static_dir: Path = Path("static")
    # YOLO11s trained on Kaggle (2x T4) on pothole_mix_v2 with lane-marking/manhole negatives.
    # Previous: models/pothole_y11n_640.onnx (5x more lane-marking false alarms).
    model_path: Path = Path("models/pothole_y11s_v2_640.onnx")
    # 0.15 draws a box on 13 of 14 held-out Wikimedia close-ups (small set); 0.25 misses more.
    detector_conf: float = 0.15
    # enforce: no pothole detected -> report state no_damage, no issue created or merged.
    # advisory: record detections only, never reject for "no pothole" (used by the tests).
    detection_mode: Literal["advisory", "enforce"] = "enforce"
    # A pothole counts as confirmed only at this confidence. YOLO11s v2 at this bar (held-out
    # tests): 71% of close-up potholes confirmed, 6 of 103 pothole-free close-ups and 1.8% of
    # lane-marking/manhole photos wrongly confirmed. Boxes between detector_conf and this are
    # "uncertain": the report is held for confirmation instead of accepted.
    accept_conf: float = 0.45
    device_daily_limit: int = 30
    ip_hourly_limit: int = 120
    scheduler_enabled: bool = True  # hourly escalation inside the backend process
    # Signs the login session cookie. MUST be a long random value outside local development.
    secret_key: str = "dev-only-insecure-secret-change-me"
    session_hours: int = 12
    cookie_secure: bool = False  # True behind HTTPS (cloud)
    # Legacy shared token for scripts/tests (X-Authority-Token). Empty = disabled (use logins).
    authority_token: str = ""
    # Cloud Scheduler / scripts call POST /internal/escalate with X-Internal-Token.
    internal_token: str = "change-me"
    cors_origins: list[str] = ["https://localhost:5173", "http://localhost:5173"]

    # Firebase Auth (project starry-agency-515919-e6). ID tokens are checked against Google's
    # public keys with the project id only: no service-account key file anywhere.
    firebase_project_id: str = ""
    # The Firebase *web* API key (public by design, ships in the website). Used only to create
    # staff sign-in accounts and send password-reset emails through Firebase's public REST API.
    firebase_api_key: str = ""
    # One-click "Demo admin" / "Demo officer" sign-in for demos. Never enable on a real deployment.
    demo_login: bool = False
    # Demo inbox for ward-office e-mails (each office gets a +plus address on it); empty = none.
    demo_office_inbox: str = ""
    # Shadow mode: a candidate model that runs beside the live one and only records whether it
    # agrees (in detections["shadow"]). It never decides anything. Empty = off.
    shadow_model_path: str = ""
    # Spoof check: COCO YOLO11n (phone / laptop / TV) exported to ONNX at 320 px.
    screen_model_path: Path = Path("models/screen_yolo11n_coco_320.onnx")
    # Deterministic inference: a fixed ONNX Runtime thread count (0 = runtime default).
    ort_threads: int = 4

    def resolve(self, p: Path) -> Path:
        return p if p.is_absolute() else (BACKEND_DIR / p).resolve()


@lru_cache
def get_settings() -> Settings:
    return Settings()
