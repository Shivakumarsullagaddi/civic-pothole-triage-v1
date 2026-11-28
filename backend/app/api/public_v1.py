"""Open API v1: civic pothole data for builders (newsrooms, RWA bots, route apps, researchers).

Read-only and public by design: no photos, no device ids, no staff names, and pothole positions are
the merged pothole location, never a reporter's track. Works without a key (60 requests a minute per
network address); a free key from /developers raises that to a daily quota and shows usage.

Errors follow RFC 9457 (application/problem+json):
  {"type": "/developers#error-rate_limited", "title": "...", "status": 429, "detail": "...", "code": "rate_limited", "instance": "/api/v1/..."}
"""

from __future__ import annotations

import hashlib
import secrets
import time
from collections import defaultdict, deque
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, Header, Query, Request, Response
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session, joinedload

from app import mrv
from app.db import get_db
from app.lifecycle.transitions import ACTIVE
from app.models import ApiKey, ApiUsage, Issue, Report, TrainingLabel, Ward
from app.pipeline.detect import Detector, get_detector

router = APIRouter(prefix="/api/v1", tags=["Open API v1"])

ANON_PER_MIN = 60
KEY_PER_MIN = 300
FREE_DAILY = 1000
MAX_KEYS_PER_USER = 3
KEY_PREFIX = "mrv_live_"
DOCS = "/developers"

# Measured on held-out test images by the release gate (backend/harness/gates.json, gates-1).
MODEL_CARD = {
    "task": "pothole detection on the full camera frame (never cropped)",
    "architecture": "YOLO11s, exported to ONNX, CPU inference with fixed settings",
    "measured_at_confirm_level": 0.45,
    "closeup_potholes_confirmed": 0.707,
    "pothole_free_closeups_wrongly_confirmed": 0.058,
    "closeup_box_ap50": 0.683,
    "dashcam_potholes_confirmed_india": 0.393,
    "lane_markings_and_manholes_wrongly_flagged": 0.018,
    "known_limits": ["night, rain and glare", "road markings, patches and manhole covers",
                     "severity from box size, not measured depth"],
}


class ApiError(Exception):
    def __init__(self, status: int, code: str, message: str, headers: dict | None = None):
        self.status, self.code, self.message, self.headers = status, code, message, headers or {}


TITLES = {400: "Bad request", 401: "Not signed in or invalid key", 404: "Not found", 409: "Conflict",
          422: "Invalid parameter", 429: "Too many requests"}


async def validation_error_handler(request: Request, exc: Exception) -> JSONResponse:
    """Bad query parameters: RFC 9457 on the Open API, FastAPI's usual body elsewhere."""
    from fastapi.exception_handlers import request_validation_exception_handler

    if not request.url.path.startswith("/api/v1"):
        return await request_validation_exception_handler(request, exc)
    errs = getattr(exc, "errors", lambda: [])()
    detail = "; ".join(f"{'.'.join(str(p) for p in e.get('loc', [])[1:])}: {e.get('msg')}" for e in errs) or "Invalid request"
    return api_error_handler(request, ApiError(422, "invalid_parameter", detail))


def api_error_handler(request: Request, exc: ApiError) -> JSONResponse:
    """RFC 9457 problem details, with a stable machine-readable code."""
    body = {"type": f"{DOCS}#error-{exc.code}", "title": TITLES.get(exc.status, "Error"), "status": exc.status,
            "detail": exc.message, "code": exc.code, "instance": request.url.path}
    return JSONResponse(body, status_code=exc.status, headers=exc.headers, media_type="application/problem+json")


# ---------- keys and limits ----------

def hash_key(key: str) -> str:
    return hashlib.sha256(key.encode()).hexdigest()


_minute: dict[str, deque] = defaultdict(deque)


def _per_minute(bucket: str, limit: int) -> int:
    """Sliding one-minute window in this process; returns requests left (raises when none)."""
    now, window = time.monotonic(), _minute[bucket]
    while window and now - window[0] > 60:
        window.popleft()
    if len(window) >= limit:
        raise ApiError(429, "rate_limited", f"More than {limit} requests a minute. Slow down, or use a key.",
                       {"Retry-After": "60", "X-RateLimit-Limit": str(limit), "X-RateLimit-Remaining": "0"})
    window.append(now)
    return limit - len(window)


def reset_limits() -> None:
    _minute.clear()


def client(request: Request, response: Response, db: Session = Depends(get_db),
           x_api_key: str | None = Header(default=None, description="Optional key from /developers")) -> ApiKey | None:
    """Every Open API call: anonymous per-minute limit, or a key with a daily quota."""
    if not x_api_key:
        from app.netutil import client_ip

        ip = client_ip(request) or "unknown"
        left = _per_minute(f"ip:{ip}", ANON_PER_MIN)
        response.headers["X-RateLimit-Limit"] = f"{ANON_PER_MIN}/minute"
        response.headers["X-RateLimit-Remaining"] = str(left)
        return None
    key = db.scalar(select(ApiKey).where(ApiKey.key_hash == hash_key(x_api_key.strip())))
    if key is None or key.revoked_at is not None:
        raise ApiError(401, "invalid_key", "This API key is not valid or was revoked. Create one at /developers.")
    _per_minute(f"key:{key.id}", KEY_PER_MIN)
    day = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    stmt = insert(ApiUsage).values(key_id=key.id, day=day, count=1)
    stmt = stmt.on_conflict_do_update(index_elements=["key_id", "day"], set_={"count": ApiUsage.count + 1})
    db.execute(stmt)
    used = db.scalar(select(ApiUsage.count).where(ApiUsage.key_id == key.id, ApiUsage.day == day)) or 0
    key.last_used_at = datetime.now(timezone.utc)
    db.commit()
    if used > key.daily_limit:
        raise ApiError(429, "quota_exceeded", f"Daily quota of {key.daily_limit} requests reached; it resets at 00:00 UTC.",
                       {"X-RateLimit-Limit": f"{key.daily_limit}/day", "X-RateLimit-Remaining": "0"})
    response.headers["X-RateLimit-Limit"] = f"{key.daily_limit}/day"
    response.headers["X-RateLimit-Remaining"] = str(key.daily_limit - used)
    return key


def developer(authorization: str = Header(default="")) -> dict:
    """A developer signed in with Google (Firebase ID token); needed only to manage keys."""
    from app.firebase import verify_id_token

    claims = verify_id_token(authorization[7:].strip()) if authorization.lower().startswith("bearer ") else None
    if not claims:
        raise ApiError(401, "sign_in_required", "Sign in with Google on /developers to manage API keys.")
    return claims


# ---------- data ----------

def _overdue(issue: Issue, now: datetime) -> bool:
    return bool(issue.due_at and issue.status in ACTIVE and issue.due_at < now)


def _pothole(issue: Issue, now: datetime) -> dict:
    w = issue.ward
    return {
        "id": issue.id, "status": issue.status, "severity": issue.severity, "reports": issue.report_count,
        "escalation_level": issue.escalation_level, "opened_at": issue.opened_at.isoformat(),
        "due_at": issue.due_at.isoformat() if issue.due_at else None, "overdue": _overdue(issue, now),
        "ward_no": w.ward_no if w else None, "ward": w.name if w else None, "ward_kn": w.name_kn if w else None,
        "corporation": w.corporation if w else None,
        "office": issue.authority.name if issue.authority else None,
        "record_url": f"/issue/{issue.id}",
    }


@router.get("", summary="Index: what this API offers, limits and links")
def index(_: ApiKey | None = Depends(client)) -> dict:
    return {
        "name": "Pothole MRV Open API", "version": "v1",
        "about": "Open potholes, ward fairness and tamper-evident evidence records for Bengaluru (GBA, 369 wards).",
        "docs": DOCS, "openapi": "/openapi.json", "reference": "/docs",
        "limits": {"without_key": f"{ANON_PER_MIN} requests/minute per address",
                   "free_key": f"{FREE_DAILY} requests/day, {KEY_PER_MIN}/minute"},
        "endpoints": ["/api/v1/potholes", "/api/v1/potholes/{id}", "/api/v1/records/{sha256}",
                      "/api/v1/records/{sha256}/verify", "/api/v1/wards/lookup", "/api/v1/stats",
                      "/api/v1/stats/fairness", "/api/v1/model", "/api/live (Server-Sent Events)"],
        "privacy": "No photos, device ids, exact reporter tracks or staff names are ever returned.",
    }


@router.get("/potholes", summary="Potholes as GeoJSON, with filters")
def potholes(
    status: str | None = Query(None, description="Comma-separated, e.g. open,escalated. Default: all"),
    ward: int | None = Query(None, ge=1, description="Ward number (combine with corporation; numbers restart per corporation)"),
    corporation: str | None = Query(None, description="e.g. West, East, Central, North, South"),
    overdue: bool | None = Query(None, description="Only potholes past their deadline"),
    bbox: str | None = Query(None, description="minLng,minLat,maxLng,maxLat"),
    limit: int = Query(500, ge=1, le=2000),
    _: ApiKey | None = Depends(client), db: Session = Depends(get_db),
) -> dict:
    from app.api.issues import parse_bbox

    q = (select(Issue, func.ST_X(Issue.location), func.ST_Y(Issue.location))
         .options(joinedload(Issue.ward), joinedload(Issue.authority)))
    if status:
        q = q.where(Issue.status.in_([s.strip() for s in status.split(",") if s.strip()]))
    if ward is not None or corporation:
        q = q.join(Ward, Issue.ward_id == Ward.id)
        if ward is not None:
            q = q.where(Ward.ward_no == ward)
        if corporation:
            q = q.where(func.lower(Ward.corporation) == corporation.strip().lower())
    try:
        box = parse_bbox(bbox)
    except Exception as exc:  # noqa: BLE001 - shown in the API's own error format
        raise ApiError(422, "bad_bbox", "bbox must be minLng,minLat,maxLng,maxLat with min < max") from exc
    if box:
        q = q.where(func.ST_Intersects(Issue.location, func.ST_MakeEnvelope(*box, 4326)))
    now = datetime.now(timezone.utc)
    if overdue:
        q = q.where(Issue.status.in_(list(ACTIVE)), Issue.due_at < now)
    rows = db.execute(q.order_by(Issue.due_at.asc().nulls_last()).limit(limit)).unique().all()
    feats = []
    for issue, lng, lat in rows:
        feats.append({"type": "Feature", "id": issue.id, "geometry": {"type": "Point", "coordinates": [round(lng, 6), round(lat, 6)]},
                      "properties": _pothole(issue, now)})
    return {"type": "FeatureCollection", "generated_at": now.isoformat(), "count": len(feats), "features": feats}


@router.get("/potholes/{pothole_id}", summary="One pothole: status, deadline, timeline and its evidence records")
def pothole(pothole_id: str, _: ApiKey | None = Depends(client), db: Session = Depends(get_db)) -> dict:
    from app.api.issues import public_actor

    issue = db.get(Issue, pothole_id)
    if issue is None:
        raise ApiError(404, "not_found", "No pothole with this id.")
    now = datetime.now(timezone.utc)
    reports = db.scalars(select(Report).where(Report.issue_id == issue.id).order_by(Report.received_at)).all()
    return {**_pothole(issue, now),
            "timeline": [{"type": e.type, "to_status": e.to_status, "by": public_actor(e.actor), "note": e.note,
                          "at": e.at.isoformat()} for e in issue.events],
            "evidence_records": [{"record_sha256": (r.evidence or {}).get("record_sha256"), "state": r.state,
                                  "received_at": r.received_at.isoformat(),
                                  "verify_url": f"/api/v1/records/{(r.evidence or {}).get('record_sha256')}/verify"}
                                 for r in reports if (r.evidence or {}).get("record_sha256")]}


def _report_by_record(db: Session, sha: str) -> Report:
    sha = sha.strip().lower()
    if len(sha) < 12 or any(c not in "0123456789abcdef" for c in sha):
        raise ApiError(422, "bad_hash", "Give the record's SHA-256 (at least the first 12 hex characters).")
    found = db.scalars(select(Report).where(Report.evidence["record_sha256"].as_string().like(f"{sha}%")).limit(2)).all()
    if not found:
        raise ApiError(404, "not_found", "No evidence record with this hash.")
    if len(found) > 1:
        raise ApiError(409, "ambiguous_hash", "More than one record starts with this; give more characters.")
    return found[0]


@router.get("/records/{sha256}", summary="A public evidence record, found by its seal (SHA-256)")
def record(sha256: str, _: ApiKey | None = Depends(client), db: Session = Depends(get_db)) -> dict:
    r = _report_by_record(db, sha256)
    out = mrv.public_record(r)
    out["received_at"] = out["received_at"].isoformat() if out.get("received_at") else None
    out["pothole_id"] = r.issue_id
    return out


@router.get("/records/{sha256}/verify", summary="Recompute a record's seal: proof it was not changed")
def verify(sha256: str, _: ApiKey | None = Depends(client), db: Session = Depends(get_db)) -> dict:
    r = _report_by_record(db, sha256)
    ev = r.evidence or {}
    body = {k: v for k, v in ev.items() if k != "record_sha256"}
    recomputed = mrv.sha256(mrv.canonical(body))
    return {"record_sha256": ev.get("record_sha256"), "recomputed_sha256": recomputed,
            "intact": recomputed == ev.get("record_sha256"), "amendments": len(ev.get("amendments", [])),
            "method": "SHA-256 of the canonical JSON (sorted keys, no spaces, UTF-8) of the record without its own hash",
            "rules_version": (ev.get("decision") or {}).get("rules_version"),
            "model_sha256": ((ev.get("measure") or {}).get("model") or {}).get("sha256")}


@router.get("/wards/lookup", summary="Which GBA ward and office are responsible for a point")
def ward_lookup(lat: float = Query(..., ge=-90, le=90), lng: float = Query(..., ge=-180, le=180),
                _: ApiKey | None = Depends(client), db: Session = Depends(get_db)) -> dict:
    from app.api.wards import chain
    from app.pipeline.route import route

    r = route(db, lat, lng)
    if r.ward is None:
        raise ApiError(404, "outside_gba", "This point is outside the 369 GBA wards.")
    return {"ward_no": r.ward.ward_no, "ward": r.ward.name, "ward_kn": r.ward.name_kn, "corporation": r.ward.corporation,
            "zone": r.ward.zone_name, "office": r.authority.name if r.authority else None,
            "escalation_chain": chain(db, r.authority), "ward_data_version": mrv.WARD_DATA_VERSION}


@router.get("/stats", summary="City-wide numbers, live")
def city_stats(_: ApiKey | None = Depends(client), db: Session = Depends(get_db)) -> dict:
    from app.api.stats import stats

    s = stats(db)
    labels = db.scalar(select(func.count(func.distinct(TrainingLabel.report_id)))) or 0
    sealed = db.scalar(select(func.count()).select_from(Report).where(Report.evidence.is_not(None))) or 0
    appeals = [a for (a,) in db.execute(select(Report.appeal).where(Report.appeal.is_not(None)))]
    return {"generated_at": s.generated_at.isoformat(), "reports": s.reports_total, "potholes": s.issues_total,
            "open": s.open_issues, "overdue": s.overdue_issues, "escalated": s.escalated_issues,
            "verified_fixed": s.verified_fixed, "falsely_closed": s.falsely_closed,
            "fakes_blocked": s.fakes_blocked, "held_for_confirmation": s.held_for_confirmation,
            "median_days_to_verified_fix": s.median_days_to_verified_fix, "training_labels": labels,
            "sealed_records": sealed, "appeals_overturned": sum(1 for a in appeals if a.get("status") == "overturned"),
            "appeals_upheld": sum(1 for a in appeals if a.get("status") == "upheld"),
            "by_corporation": [{"corporation": c.corporation, "open": c.open, "overdue": c.overdue} for c in s.by_corporation]}


@router.get("/stats/fairness", summary="Open, overdue and verified-fixed potholes per city corporation")
def fairness(_: ApiKey | None = Depends(client), db: Session = Depends(get_db)) -> list[dict]:
    from app.api.mrv import ledger

    return [f.model_dump() for f in ledger(limit=1, db=db, detector=None).fairness]


@router.get("/model", summary="The model and rules deciding right now, with measured accuracy")
def model(_: ApiKey | None = Depends(client), detector: Detector | None = Depends(get_detector)) -> dict:
    v = mrv.versions(detector)
    return {"model": v.get("model"), "rules_version": v.get("rules_version"),
            "ward_data_version": v.get("ward_data_version"), "evidence_schema": v.get("schema"), "card": MODEL_CARD}


# ---------- developer keys (Google sign-in) ----------

class KeyIn(BaseModel):
    name: str = Field(min_length=2, max_length=80, description="What it is for, e.g. 'RWA WhatsApp bot'")


def _usage(db: Session, key_id: int) -> list[dict]:
    today = datetime.now(timezone.utc).date()
    days = [(today - timedelta(days=i)).strftime("%Y-%m-%d") for i in range(6, -1, -1)]
    got = dict(db.execute(select(ApiUsage.day, ApiUsage.count).where(ApiUsage.key_id == key_id, ApiUsage.day.in_(days))).all())
    return [{"day": d, "requests": got.get(d, 0)} for d in days]


def _key_out(db: Session, k: ApiKey) -> dict:
    usage = _usage(db, k.id)
    return {"id": k.id, "name": k.name, "prefix": k.prefix, "daily_limit": k.daily_limit,
            "created_at": k.created_at.isoformat(), "last_used_at": k.last_used_at.isoformat() if k.last_used_at else None,
            "revoked": k.revoked_at is not None, "today": usage[-1]["requests"], "last_7_days": usage}


@router.post("/keys", status_code=201, summary="Create an API key (shown once)")
def create_key(body: KeyIn, who: dict = Depends(developer), db: Session = Depends(get_db)) -> dict:
    active = db.scalar(select(func.count()).select_from(ApiKey).where(ApiKey.owner_uid == who["sub"], ApiKey.revoked_at.is_(None)))
    if active >= MAX_KEYS_PER_USER:
        raise ApiError(409, "too_many_keys", f"You already have {MAX_KEYS_PER_USER} active keys; revoke one first.")
    raw = KEY_PREFIX + secrets.token_urlsafe(24)
    k = ApiKey(prefix=raw[:13], key_hash=hash_key(raw), name=body.name.strip(), owner_uid=who["sub"],
               owner_email=who.get("email"), daily_limit=FREE_DAILY)
    db.add(k)
    db.commit()
    return {**_key_out(db, k), "key": raw, "note": "Copy it now: it is shown only once. We store only its SHA-256."}


@router.get("/keys", summary="Your API keys and their usage")
def my_keys(who: dict = Depends(developer), db: Session = Depends(get_db)) -> list[dict]:
    keys = db.scalars(select(ApiKey).where(ApiKey.owner_uid == who["sub"]).order_by(ApiKey.created_at.desc())).all()
    return [_key_out(db, k) for k in keys]


@router.delete("/keys/{key_id}", summary="Revoke one of your keys")
def revoke_key(key_id: int, who: dict = Depends(developer), db: Session = Depends(get_db)) -> dict:
    k = db.get(ApiKey, key_id)
    if k is None or k.owner_uid != who["sub"]:
        raise ApiError(404, "not_found", "No such key.")
    if k.revoked_at is None:
        k.revoked_at = datetime.now(timezone.utc)
        db.commit()
    return _key_out(db, k)
