"""MRV evidence records, replay, appeals, demo + Firebase sign-in, My reports, live cursor."""

import pytest

from tests.conftest import burst

BENGALURU = {"lat": "12.9716", "lng": "77.5946"}
POTHOLE = [(0.3, 0.5, 0.6, 0.8, 0.9)]


def post_report(client, device="device-mrv-1", headers=None, **fields):
    data = {**BENGALURU, "device_id": device, "accuracy_m": "6.5", **fields}
    files = [("frames", (f"f{i}.jpg", b, "image/jpeg")) for i, b in enumerate(burst(3))]
    return client.post("/api/reports", data=data, files=files, headers=headers or {})


@pytest.fixture
def enforce(monkeypatch):
    from app.config import get_settings

    monkeypatch.setattr(get_settings(), "detection_mode", "enforce")


def test_every_report_gets_a_sealed_evidence_record(db_client, fake_detector):
    from app import mrv
    from app.db import SessionLocal
    from app.models import Report

    fake_detector.boxes = POTHOLE
    r = post_report(db_client).json()
    assert r["record_sha256"] and len(r["record_sha256"]) == 64
    with SessionLocal() as db:
        ev = db.get(Report, r["id"]).evidence
    assert mrv.verify_record(ev)
    assert len(ev["measure"]["inputs"]) == 3 and all(len(i["sha256"]) == 64 for i in ev["measure"]["inputs"])
    assert ev["decision"]["rules_version"] == mrv.rules_version()
    assert ev["decision"]["state"] == "accepted"
    assert ev["report"]["issue_id"] == r["issue_id"]
    # Tampering with any field breaks the seal.
    ev["decision"]["state"] = "rejected"
    assert not mrv.verify_record(ev)


def test_rules_version_is_deterministic_and_tracks_thresholds(monkeypatch):
    from app import mrv
    from app.config import get_settings

    v1 = mrv.rules_version()
    assert mrv.rules_version() == v1
    monkeypatch.setattr(get_settings(), "accept_conf", 0.5)
    assert mrv.rules_version() != v1


def test_public_chain_and_ledger_hide_personal_data(db_client, fake_detector):
    fake_detector.boxes = POTHOLE
    r = post_report(db_client, device="secret-device-77").json()
    chain = db_client.get(f"/api/issues/{r['issue_id']}/mrv").json()
    assert chain["measure"][0]["record_sha256"] == r["record_sha256"]
    assert chain["measure"][0]["record_intact"] is True
    assert chain["report"]["ward_data_version"].startswith("gba-")
    ledger = db_client.get("/api/ledger").json()
    assert ledger["totals"]["records"] == 1
    text = str(chain) + str(ledger)
    assert "secret-device-77" not in text


def test_replay_reproduces_the_stored_result(db_client, fake_detector):
    from app.db import SessionLocal
    from app.models import User

    fake_detector.boxes = POTHOLE
    r = post_report(db_client).json()
    with SessionLocal() as db:
        db.add(User(email="o@test.org", name="O", password_hash="x", role="officer"))
        db.commit()
    db_client.headers["X-Authority-Token"] = "test-authority"
    rep = db_client.post(f"/api/authority/reports/{r['id']}/replay").json()
    assert rep["identical"] and rep["inputs_intact"] and rep["record_intact"]
    fake_detector.boxes = [(0.1, 0.1, 0.2, 0.2, 0.5)]  # a different "model"
    assert db_client.post(f"/api/authority/reports/{r['id']}/replay").json()["identical"] is False


def test_appeal_overturned_by_staff_opens_an_issue(db_client, fake_detector, enforce):
    fake_detector.boxes = []  # the model sees no pothole
    r = post_report(db_client, device="device-appeal-1").json()
    assert r["state"] == "no_damage" and r["issue_id"] is None

    wrong = db_client.post(f"/api/reports/{r['id']}/appeal", json={"device_id": "someone-else", "note": "it is there"})
    assert wrong.status_code == 404
    ok = db_client.post(f"/api/reports/{r['id']}/appeal", json={"device_id": "device-appeal-1", "note": "Deep pothole, bad light"})
    assert ok.status_code == 200 and ok.json()["appeal"]["status"] == "pending"
    assert db_client.post(f"/api/reports/{r['id']}/appeal",
                          json={"device_id": "device-appeal-1", "note": "again"}).status_code == 409

    db_client.headers["X-Authority-Token"] = "test-authority"
    [row] = db_client.get("/api/authority/appeals").json()
    assert row["id"] == r["id"]
    assert db_client.post(f"/api/authority/reports/{r['id']}/appeal",
                          json={"decision": "overturn", "reason": "no"}).status_code == 422  # reason too short
    d = db_client.post(f"/api/authority/reports/{r['id']}/appeal",
                       json={"decision": "overturn", "reason": "Pothole clearly visible in frame 2"}).json()
    assert d["state"] == "accepted" and d["appeal"]["status"] == "overturned"
    assert d["ai_state"] == "no_damage"  # staff see what the AI decided, not the new state
    after = db_client.get(f"/api/reports/{r['id']}").json()
    assert after["issue_id"] and after["issue_status"] == "open"

    from app import mrv
    from app.db import SessionLocal
    from app.models import Report

    with SessionLocal() as db:
        ev = db.get(Report, r["id"]).evidence
    assert [a["kind"] for a in ev["amendments"]] == ["appeal_filed", "appeal_overturned"]
    assert ev["amendments"][1]["prev_sha256"] != ev["record_sha256"] and mrv.verify_record(ev)


def test_accepted_reports_cannot_be_appealed(db_client, fake_detector):
    fake_detector.boxes = POTHOLE
    r = post_report(db_client, device="device-appeal-2").json()
    res = db_client.post(f"/api/reports/{r['id']}/appeal", json={"device_id": "device-appeal-2", "note": "why"})
    assert res.status_code == 409


def test_my_reports_by_device_and_by_google_account(db_client, fake_detector, monkeypatch):
    from app import firebase

    fake_detector.boxes = POTHOLE
    monkeypatch.setattr(firebase, "verify_id_token",
                        lambda t: {"sub": "uid-citizen-1", "email": "c@example.com"} if t == "good" else None)
    a = post_report(db_client, device="device-phone-a1", headers={"Authorization": "Bearer good"}).json()
    post_report(db_client, device="device-other-b2")
    assert [x["id"] for x in db_client.get("/api/my/reports?device_id=device-phone-a1").json()] == [a["id"]]
    # Same Google account on another device finds it too; a bad token finds nothing.
    assert [x["id"] for x in db_client.get("/api/my/reports?device_id=device-new-c3",
                                           headers={"Authorization": "Bearer good"}).json()] == [a["id"]]
    assert db_client.get("/api/my/reports", headers={"Authorization": "Bearer bad"}).json() == []


def test_demo_login_only_when_enabled(db_client, monkeypatch):
    from app.config import get_settings

    monkeypatch.setattr(get_settings(), "demo_login", False)
    assert db_client.post("/api/auth/demo", json={"role": "admin"}).status_code == 404
    monkeypatch.setattr(get_settings(), "demo_login", True)
    me = db_client.post("/api/auth/demo", json={"role": "officer"}).json()
    assert me["name"] == "Demo Officer" and me["is_demo"] and me["role"] == "officer"
    assert db_client.get("/api/auth/me").json()["is_demo"] is True
    assert db_client.get("/api/admin/users").status_code == 403  # an officer is not an admin


def test_firebase_login_links_only_known_verified_staff(db_client, monkeypatch):
    from app import firebase
    from app.db import SessionLocal
    from app.models import User

    with SessionLocal() as db:
        db.add_all([User(email="linked@test.org", name="L", password_hash="x", firebase_uid="uid-linked"),
                    User(email="new@test.org", name="N", password_hash="x")])
        db.commit()
    tokens = {
        "linked": {"sub": "uid-linked", "email": "linked@test.org"},
        "unverified": {"sub": "uid-x", "email": "new@test.org", "email_verified": False},
        "verified": {"sub": "uid-new", "email": "new@test.org", "email_verified": True},
        "stranger": {"sub": "uid-s", "email": "stranger@test.org", "email_verified": True},
        "hijack": {"sub": "uid-other", "email": "linked@test.org", "email_verified": True},
    }
    monkeypatch.setattr(firebase, "verify_id_token", lambda t: tokens.get(t))
    post = lambda t: db_client.post("/api/auth/firebase", json={"id_token": t})  # noqa: E731
    assert post("linked").status_code == 200
    assert post("unverified").status_code == 403
    assert post("stranger").status_code == 403
    assert post("hijack").status_code == 403  # email matches, but a different Firebase account
    assert post("nonsense").status_code == 401
    assert post("verified").status_code == 200
    with SessionLocal() as db:
        assert db.query(User).filter_by(email="new@test.org").one().firebase_uid == "uid-new"


def test_public_issue_page_never_shows_staff_email(db_client, fake_detector):
    fake_detector.boxes = POTHOLE
    r = post_report(db_client).json()
    db_client.headers["X-Authority-Token"] = "test-authority"
    db_client.post(f"/api/issues/{r['issue_id']}/status", json={"action": "acknowledge", "note": "crew sent"})
    del db_client.headers["X-Authority-Token"]
    events = db_client.get(f"/api/issues/{r['issue_id']}").json()["events"]
    assert all(e["actor"] in ("system", "citizen", "responsible office") for e in events)


def test_live_cursor_changes_when_data_changes(db_client, fake_detector):
    from app.api.live import _read_cursor

    before = _read_cursor()
    fake_detector.boxes = POTHOLE
    post_report(db_client)
    assert _read_cursor() != before


def test_live_cursor_changes_when_an_appeal_is_decided(db_client, fake_detector, enforce):
    from app.api.live import _read_cursor

    fake_detector.boxes = []
    r = post_report(db_client, device="device-live-ap1").json()
    db_client.post(f"/api/reports/{r['id']}/appeal", json={"device_id": "device-live-ap1", "note": "please check"})
    before = _read_cursor()
    db_client.headers["X-Authority-Token"] = "test-authority"
    db_client.post(f"/api/authority/reports/{r['id']}/appeal", json={"decision": "uphold", "reason": "no pothole visible"})
    assert _read_cursor() != before  # citizens' "My reports" refreshes on its own
