import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware

from app.api import accounts, authority, issues, live, mrv, public_v1, reports, settings, stats, wards
from app.config import get_settings
from app.db import SessionLocal, db_status, init_schema
from app.integrity.screen_device import screen_detector_status
from app.pipeline.detect import detector_status
from app.switches import is_on

log = logging.getLogger("app")


@asynccontextmanager
def check_production(settings) -> None:
    """On Cloud Run (K_SERVICE is set) refuse to start with development defaults."""
    import os

    if not os.environ.get("K_SERVICE"):
        return
    problems = []
    if "change-me" in settings.secret_key or len(settings.secret_key) < 32:
        problems.append("SECRET_KEY is the development default")
    if settings.internal_token in ("", "change-me"):
        problems.append("INTERNAL_TOKEN is the development default")
    if not settings.cookie_secure:
        problems.append("COOKIE_SECURE must be true behind HTTPS")
    if settings.scheduler_enabled:
        problems.append("SCHEDULER_ENABLED must be false on Cloud Run (Cloud Scheduler calls /internal/escalate)")
    if problems:
        raise RuntimeError("Unsafe production settings: " + "; ".join(problems))
    if settings.demo_login:
        log.warning("DEMO_LOGIN is on in production: the one-click demo staff accounts are public.")


async def lifespan(app: FastAPI):
    settings = get_settings()
    check_production(settings)
    if not settings.storage_bucket:
        settings.resolve(settings.photo_dir).mkdir(parents=True, exist_ok=True)
    detector_status()  # load the models at startup, not on the first report
    from app.integrity.screen_device import screen_detector_status

    screen_detector_status()
    scheduler = None
    if db_status()["ok"]:
        init_schema()
        if settings.scheduler_enabled:
            scheduler = start_scheduler()
    else:
        log.warning("Database not reachable at startup; /health will show why.")
    yield
    if scheduler:
        scheduler.shutdown(wait=False)


def run_escalation() -> None:
    from app.lifecycle.escalation import escalate_overdue

    with SessionLocal() as db:
        result = escalate_overdue(db)
    if result["overdue"]:
        log.info("Escalation: %s", result)


def start_scheduler():
    from apscheduler.schedulers.background import BackgroundScheduler

    scheduler = BackgroundScheduler(timezone="UTC")
    scheduler.add_job(run_escalation, "interval", hours=1, id="escalate", max_instances=1, coalesce=True)
    scheduler.start()
    return scheduler


app = FastAPI(
    docs_url=None,
    redoc_url=None,
    openapi_url=None,  # the full schema (staff/admin routes) is not public; /docs uses /api/v1/openapi.json
    title="Pothole MRV API",
    version="1.0.0",
    lifespan=lifespan,
    description=(
        "Measure, Report, Verify: civic pothole accountability for Bengaluru.\n\n"
        "**Builders:** start with the *Open API v1* section. It is read-only, needs no key for up to "
        "60 requests a minute, and a free key from `/developers` gives 1,000 requests a day. Every "
        "decision has a sealed evidence record you can check yourself with `/api/v1/records/{sha256}/verify`.\n\n"
        "Never returned: photos, device ids, reporters' tracks or staff names."
    ),
    openapi_tags=[{"name": "Open API v1", "description": "Public data for builders: potholes, wards, fairness, evidence records."}],
)
app.add_exception_handler(public_v1.ApiError, public_v1.api_error_handler)


@app.get("/api/v1/openapi.json", include_in_schema=False)
def public_openapi() -> dict:
    """The OpenAPI schema of the public Open API only (what /docs shows to builders)."""
    full = app.openapi()
    paths = {p: v for p, v in full["paths"].items() if p.startswith("/api/v1") and not p.startswith("/api/v1/keys")}
    # Keep only the schemas the public paths actually reference (directly or through other schemas).
    schemas, wanted, todo = full.get("components", {}).get("schemas", {}), set(), [paths]
    while todo:
        node = todo.pop()
        if isinstance(node, dict):
            ref = node.get("$ref")
            if isinstance(ref, str) and ref.startswith("#/components/schemas/"):
                name = ref.rsplit("/", 1)[-1]
                if name not in wanted and name in schemas:
                    wanted.add(name)
                    todo.append(schemas[name])
            todo.extend(node.values())
        elif isinstance(node, list):
            todo.extend(node)
    return {**full, "paths": paths, "components": {"schemas": {k: schemas[k] for k in sorted(wanted)}},
            "tags": [t for t in full.get("tags", []) if t["name"] == "Open API v1"]}


@app.get("/docs", include_in_schema=False)
def docs():
    from fastapi.openapi.docs import get_swagger_ui_html

    return get_swagger_ui_html(openapi_url="/api/v1/openapi.json", title="Pothole MRV Open API v1")

app.add_exception_handler(RequestValidationError, public_v1.validation_error_handler)
app.add_middleware(
    CORSMiddleware,
    allow_origins=get_settings().cors_origins,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(public_v1.router)
app.include_router(reports.router)
app.include_router(reports.my_router)
app.include_router(mrv.router)
app.include_router(live.router)
app.include_router(settings.router)
app.include_router(issues.router)
app.include_router(wards.router)
app.include_router(authority.router)
app.include_router(stats.router)
app.include_router(accounts.router)


@app.get("/health", tags=["system"])
def health() -> dict:
    settings = get_settings()
    db = db_status()
    return {
        "status": "ok" if db["ok"] else "degraded",
        "database": db,
        "model": {**detector_status(), "mode": settings.detection_mode},
        "auth": {"firebase": bool(settings.firebase_project_id), "demo_login": settings.demo_login},
        "antispoof": {"enabled": is_on("antispoof"), "screen_model": screen_detector_status()},
    }


# ---- Built frontend (cloud): serve the single-page app from the same origin as the API ----
_static = get_settings().resolve(get_settings().static_dir)
if (_static / "index.html").exists():
    from fastapi.responses import FileResponse
    from fastapi.staticfiles import StaticFiles

    app.mount("/assets", StaticFiles(directory=_static / "assets"), name="assets")

    @app.get("/{path:path}", include_in_schema=False)
    def spa(path: str) -> FileResponse:
        """Static files when they exist, otherwise index.html so client-side routes work."""
        if path.startswith(("api/", "internal/", "health")):
            from fastapi import HTTPException

            raise HTTPException(404, "Not found")
        f = (_static / path).resolve()
        if path and f.is_file() and f.is_relative_to(_static):
            return FileResponse(f)
        return FileResponse(_static / "index.html", headers={"Cache-Control": "no-cache"})
