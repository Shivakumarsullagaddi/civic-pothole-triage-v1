"""Open API v1: public data without personal fields, verifiable records, keys, quotas and limits."""

import pytest

from tests.conftest import burst
from tests.test_cluster_route import TEST_WARDS

POTHOLE = [(0.3, 0.5, 0.6, 0.8, 0.9)]
DEV = {"sub": "dev-uid-1", "email": "builder@example.org"}


@pytest.fixture
def api(db_client, fake_detector, monkeypatch):
    """A client with GBA test wards, one accepted pothole, fresh rate limits and a signed-in developer."""
    import app.api.public_v1 as v1
    import app.firebase as fb
    from app.db import SessionLocal
    from app.seed import seed_gba

    with SessionLocal() as db:
        seed_gba(db, TEST_WARDS)
    v1.reset_limits()
    monkeypatch.setattr(fb, "verify_id_token", lambda token: DEV if token == "good-token" else None)
    fake_detector.boxes = POTHOLE
    files = [("frames", (f"f{i}.jpg", b, "image/jpeg")) for i, b in enumerate(burst(3))]
    r = db_client.post("/api/reports", data={"lat": "12.975", "lng": "77.595", "device_id": "device-api-1"}, files=files)
    assert r.json()["state"] == "accepted"
    yield db_client
    v1.reset_limits()


AUTH = {"Authorization": "Bearer good-token"}


def test_potholes_are_geojson_without_personal_data(api):
    r = api.get("/api/v1/potholes?status=open")
    assert r.status_code == 200 and r.headers["X-RateLimit-Limit"] == "60/minute"
    body = r.json()
    assert body["type"] == "FeatureCollection" and body["count"] == 1
    f = body["features"][0]
    assert f["geometry"]["type"] == "Point" and f["properties"]["ward"] == "Alpha"
    text = r.text
    for private in ("device", "photo", "uri", "citizen_uid", "actor"):
        assert private not in text
    # Filters: ward number + corporation, and overdue (none yet).
    assert api.get("/api/v1/potholes?ward=1&corporation=central").json()["count"] == 1
    assert api.get("/api/v1/potholes?ward=2").json()["count"] == 0
    assert api.get("/api/v1/potholes?overdue=true").json()["count"] == 0


def test_a_record_can_be_verified_by_anyone_and_tampering_shows(api):
    pothole = api.get("/api/v1/potholes").json()["features"][0]["id"]
    rec = api.get(f"/api/v1/potholes/{pothole}").json()["evidence_records"][0]
    sha = rec["record_sha256"]
    v = api.get(f"/api/v1/records/{sha[:16]}/verify").json()
    assert v["intact"] is True and v["recomputed_sha256"] == sha
    assert api.get(f"/api/v1/records/{sha}").json()["pothole_id"] == pothole

    from sqlalchemy import select

    from app.db import SessionLocal
    from app.models import Report

    with SessionLocal() as db:  # someone edits the stored record behind the system's back
        r = db.scalars(select(Report)).first()
        ev = dict(r.evidence)
        ev["decision"] = {**ev["decision"], "state": "rejected"}
        r.evidence = ev
        db.commit()
    assert api.get(f"/api/v1/records/{sha}/verify").json()["intact"] is False


def test_errors_have_one_format(api):
    r = api.get("/api/v1/records/zz")
    assert r.status_code == 422 and r.json()["code"] == "bad_hash" and r.json()["status"] == 422 and r.headers["content-type"].startswith("application/problem+json")
    r = api.get("/api/v1/wards/lookup?lat=13.5&lng=78.5")
    assert r.status_code == 404 and r.json()["code"] == "outside_gba"
    assert api.get("/api/v1/wards/lookup?lat=12.975&lng=77.595").json()["office"].startswith("Ward 1 Alpha")


def test_key_lifecycle_usage_and_revoke(api):
    assert api.get("/api/v1/keys").json()["code"] == "sign_in_required"
    created = api.post("/api/v1/keys", json={"name": "RWA bot"}, headers=AUTH)
    assert created.status_code == 201
    key = created.json()["key"]
    assert key.startswith("mrv_live_") and created.json()["prefix"] == key[:13]

    r = api.get("/api/v1/stats", headers={"X-API-Key": key})
    assert r.status_code == 200 and r.headers["X-RateLimit-Limit"] == "1000/day" and r.headers["X-RateLimit-Remaining"] == "999"
    assert r.json()["open"] == 1

    mine = api.get("/api/v1/keys", headers=AUTH).json()
    assert mine[0]["today"] == 1 and len(mine[0]["last_7_days"]) == 7 and "key" not in mine[0]

    from app.db import SessionLocal
    from app.models import ApiKey

    with SessionLocal() as db:  # only the hash is stored
        stored = db.get(ApiKey, mine[0]["id"])
        assert stored.key_hash != key and len(stored.key_hash) == 64

    assert api.delete(f"/api/v1/keys/{mine[0]['id']}", headers=AUTH).json()["revoked"] is True
    r = api.get("/api/v1/stats", headers={"X-API-Key": key})
    assert r.status_code == 401 and r.json()["code"] == "invalid_key"


def test_daily_quota_and_anonymous_rate_limit(api, monkeypatch):
    import app.api.public_v1 as v1
    from app.db import SessionLocal
    from app.models import ApiKey

    key = api.post("/api/v1/keys", json={"name": "quota test"}, headers=AUTH).json()["key"]
    with SessionLocal() as db:
        k = db.query(ApiKey).one()
        k.daily_limit = 2
        db.commit()
    for _ in range(2):
        assert api.get("/api/v1/model", headers={"X-API-Key": key}).status_code == 200
    r = api.get("/api/v1/model", headers={"X-API-Key": key})
    assert r.status_code == 429 and r.json()["code"] == "quota_exceeded"

    monkeypatch.setattr(v1, "ANON_PER_MIN", 3)
    v1.reset_limits()
    codes = [api.get("/api/v1").status_code for _ in range(4)]
    assert codes == [200, 200, 200, 429]


def test_a_developer_has_at_most_three_active_keys(api):
    for i in range(3):
        assert api.post("/api/v1/keys", json={"name": f"key {i}"}, headers=AUTH).status_code == 201
    r = api.post("/api/v1/keys", json={"name": "one too many"}, headers=AUTH)
    assert r.status_code == 409 and r.json()["code"] == "too_many_keys"


def test_cloud_run_refuses_development_defaults(monkeypatch):
    from types import SimpleNamespace

    from app.main import check_production

    monkeypatch.setenv("K_SERVICE", "pothole-mrv")
    unsafe = SimpleNamespace(secret_key="dev-only-insecure-secret-change-me", internal_token="change-me",
                             cookie_secure=False, scheduler_enabled=True, demo_login=False)
    with pytest.raises(RuntimeError, match="SECRET_KEY"):
        check_production(unsafe)
    safe = SimpleNamespace(secret_key="x" * 48, internal_token="y" * 32, cookie_secure=True,
                           scheduler_enabled=False, demo_login=False)
    check_production(safe)  # no error
    monkeypatch.delenv("K_SERVICE")
    check_production(unsafe)  # local development: defaults are fine


def test_bad_parameters_use_problem_details(api):
    r = api.get("/api/v1/wards/lookup?lat=abc&lng=77.5")
    assert r.status_code == 422 and r.headers["content-type"].startswith("application/problem+json")
    assert r.json()["code"] == "invalid_parameter" and "lat" in r.json()["detail"]


def test_map_pins_are_not_impossible_travel(api, fake_detector):
    """Two hand-placed pins far apart, seconds apart, are not a teleporting phone."""
    files = lambda: [("frames", (f"f{i}.jpg", b, "image/jpeg")) for i, b in enumerate(burst(3, seed=21))]
    base = {"device_id": "device-pins-1", "location_source": "manual"}
    api.post("/api/reports", data={**base, "lat": "12.975", "lng": "77.595"}, files=files())
    r = api.post("/api/reports", data={**base, "lat": "12.975", "lng": "77.615"}, files=[("frames", (f"g{i}.jpg", b, "image/jpeg")) for i, b in enumerate(burst(3, seed=22))]).json()
    names = [s["name"] for s in (r.get("trust_signals") or {}).get("signals", [])]
    assert "impossible_travel" not in names


def test_docs_show_only_the_public_api(api):
    paths = api.get("/api/v1/openapi.json").json()["paths"]
    assert paths and all(p.startswith("/api/v1") for p in paths)
    assert not any("admin" in p or "keys" in p for p in paths)
    assert api.get("/docs").status_code == 200


def test_rate_limit_ip_cannot_be_forged_on_cloud_run(monkeypatch):
    from types import SimpleNamespace

    from app.netutil import client_ip

    req = SimpleNamespace(headers={"x-forwarded-for": "6.6.6.6, 203.0.113.7"}, client=SimpleNamespace(host="169.254.1.1"))
    monkeypatch.setenv("K_SERVICE", "pothole-mrv")
    assert client_ip(req) == "203.0.113.7"  # the address Google's front end appended
    monkeypatch.delenv("K_SERVICE")
    assert client_ip(req) == "169.254.1.1"


def test_shared_demo_admin_cannot_break_the_demo(api, monkeypatch):
    from app.config import get_settings

    monkeypatch.setattr(get_settings(), "demo_login", True)
    api.post("/api/auth/demo", json={"role": "officer"})
    api.post("/api/auth/demo", json={"role": "admin"})
    users = api.get("/api/admin/users").json()
    officer = next(u for u in users if u["is_demo"] and u["role"] == "officer")
    r = api.patch(f"/api/admin/users/{officer['id']}", json={"active": False})
    assert r.status_code == 403
    report = api.get("/api/authority/reports").json()[0]["id"]
    assert api.delete(f"/api/admin/reports/{report}?reason=testing%20delete").status_code == 403


def test_officers_act_only_on_their_own_ward(api, monkeypatch):
    """A ward officer may act on their ward's potholes; another ward's pothole is view only."""
    from sqlalchemy import select

    from app.config import get_settings
    from app.db import SessionLocal
    from app.models import Authority, User

    monkeypatch.setattr(get_settings(), "demo_login", True)
    pothole = api.get("/api/v1/potholes").json()["features"][0]["id"]
    api.post("/api/auth/demo", json={"role": "officer"})
    with SessionLocal() as db:  # put the demo officer in a different ward office
        other = db.scalar(select(Authority).where(Authority.key.like("ward:%"), Authority.name.like("%Beta%")))
        officer = db.scalar(select(User).where(User.email == "demo-officer@demo.invalid"))
        officer.authority_id = other.id
        db.commit()
    assert api.get(f"/api/authority/issues/{pothole}").json()["can_act"] is False
    r = api.post(f"/api/issues/{pothole}/status", json={"action": "acknowledge"})
    assert r.status_code == 403 and "belongs to" in r.json()["detail"]
    api.post("/api/auth/demo", json={"role": "admin"})  # admins act anywhere
    assert api.post(f"/api/issues/{pothole}/status", json={"action": "acknowledge"}).status_code == 200


def test_office_email_is_a_labelled_demo_plus_address(api, monkeypatch):
    from app.config import get_settings

    pothole = api.get("/api/v1/potholes").json()["features"][0]["id"]
    assert api.get(f"/api/issues/{pothole}/office").json()["email"] is None  # nothing configured
    monkeypatch.setattr(get_settings(), "demo_office_inbox", "potholemrv.demo@gmail.com")
    o = api.get(f"/api/issues/{pothole}/office").json()
    assert o["email_is_demo"] is True and o["email"].startswith("potholemrv.demo+ward-") and o["email"].endswith("@gmail.com")
