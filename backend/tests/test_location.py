"""Location only from live GPS, a hand-placed pin, or the photo's own GPS; honest trust for each."""

import io

from PIL import Image

from tests.conftest import burst

POTHOLE = [(0.3, 0.5, 0.6, 0.8, 0.9)]
AUTH = {"X-Authority-Token": "test-authority"}


def photo_with_gps(lat_dms=(12.0, 58.0, 17.76), lng_dms=(77.0, 35.0, 40.56)) -> bytes:
    """A camera-like JPEG whose EXIF carries GPS (12.9716 N, 77.5946 E)."""
    im = Image.open(io.BytesIO(burst(1)[0]))
    exif = Image.Exif()
    exif[0x8825] = {1: "N", 2: lat_dms, 3: "E", 4: lng_dms}
    buf = io.BytesIO()
    im.save(buf, "JPEG", exif=exif.tobytes())
    return buf.getvalue()


def post(client, files, **data):
    base = {"device_id": "device-loc-01", "capture_source": "camera"}
    return client.post("/api/reports", data={**base, **data},
                       files=[("frames", (f"f{i}.jpg", b, "image/jpeg")) for i, b in enumerate(files)])


def test_a_hand_placed_pin_is_held_and_says_so(db_client, fake_detector):
    from app.db import SessionLocal
    from app.models import Report

    fake_detector.boxes = POTHOLE
    r = post(db_client, burst(3), lat="12.9716", lng="77.5946", accuracy_m="5", location_source="manual").json()
    assert r["state"] == "needs_review" and r["location_source"] == "manual"
    assert r["gps_accuracy_m"] is None  # a pin has no GPS accuracy
    assert any(s["name"] == "manual_location" for s in r["trust_signals"]["signals"])
    with SessionLocal() as db:
        assert db.get(Report, r["id"]).evidence["measure"]["location_source"] == "manual"


def test_no_location_and_no_photo_gps_is_refused(db_client, fake_detector):
    res = post(db_client, burst(1), capture_source="upload")
    assert res.status_code == 422 and res.json()["detail"].startswith("No location")


def test_a_gallery_photo_can_bring_its_own_gps(db_client, fake_detector):
    fake_detector.boxes = POTHOLE
    r = post(db_client, [photo_with_gps()], capture_source="upload", device_id="device-loc-02").json()
    assert r["location_source"] == "photo"
    assert abs(r["lat"] - 12.9716) < 1e-3 and abs(r["lng"] - 77.5946) < 1e-3
    assert any(s["name"] == "photo_location" for s in r["trust_signals"]["signals"])


def test_only_live_gps_can_verify_a_repair(db_client, fake_detector, monkeypatch):
    from app.config import get_settings

    monkeypatch.setattr(get_settings(), "detection_mode", "enforce")
    fake_detector.boxes = POTHOLE
    first = post(db_client, burst(3), lat="12.9716", lng="77.5946", accuracy_m="5").json()
    db_client.post(f"/api/issues/{first['issue_id']}/status", json={"action": "claim_fixed", "note": "patched"}, headers=AUTH)

    fake_detector.boxes = []  # the road looks fixed...
    pinned = post(db_client, burst(3), lat="12.9716", lng="77.5946", location_source="manual",
                  device_id="device-loc-03").json()
    assert pinned["repair_check"] is None  # ...but a pin from anywhere cannot close the pothole
    assert db_client.get(f"/api/issues/{first['issue_id']}").json()["status"] == "claimed_fixed"


def test_weak_evidence_alone_holds_but_never_rejects(db_client, fake_detector):
    fake_detector.boxes = POTHOLE
    r = post(db_client, burst(1), capture_source="upload", lat="12.9716", lng="77.5946",
             location_source="manual", device_id="device-loc-04").json()
    assert {"gallery_upload", "no_exif", "manual_location"} <= {s["name"] for s in r["trust_signals"]["signals"]}
    assert r["state"] == "needs_review" and r["trust_score"] == 0.45  # 0.25 + 0.10 + 0.35 capped at 0.55
