"""Privacy blur for staff viewing, training labels from outcomes, and the label export."""

import hashlib
import json
import sys

import cv2
import numpy as np

from tests.conftest import burst

POTHOLE = [(0.3, 0.5, 0.6, 0.8, 0.9)]
AUTH = {"X-Authority-Token": "test-authority"}


def post_report(client, device="device-priv-1", lat="12.9716", lng="77.5946"):
    files = [("frames", (f"f{i}.jpg", b, "image/jpeg")) for i, b in enumerate(burst(3))]
    return client.post("/api/reports", data={"lat": lat, "lng": lng, "device_id": device, "accuracy_m": "6"},
                       files=files).json()


def test_blur_keeps_the_full_frame_and_only_changes_the_regions():
    from app.privacy import blur_regions

    rng = np.random.default_rng(1)
    img = rng.integers(0, 255, (480, 640, 3), dtype=np.uint8)
    out = blur_regions(img, [(100, 100, 80, 80, "face")])
    assert out.shape == img.shape  # same full frame, never cropped
    assert not np.array_equal(out[110:170, 110:170], img[110:170, 110:170])  # region changed
    assert np.array_equal(out[300:, 300:], img[300:, 300:])  # elsewhere untouched
    assert np.array_equal(img, np.random.default_rng(1).integers(0, 255, (480, 640, 3), dtype=np.uint8))  # input untouched


def test_regions_inside_a_pothole_box_stay_sharp(monkeypatch):
    from app import privacy

    monkeypatch.setattr(privacy, "find_sensitive", lambda img: [(100, 100, 50, 50, "face"), (400, 50, 60, 60, "face")])
    data = cv2.imencode(".jpg", np.full((480, 640, 3), 128, np.uint8))[1].tobytes()
    _, n = privacy.blurred_copy("k-test", data, [{"x1": 80, "y1": 80, "x2": 200, "y2": 200, "score": 0.9}])
    assert n == 1  # the "face" inside the pothole box is road texture and is not blurred


def test_staff_get_blurred_copies_and_only_admins_get_logged_originals(db_client, fake_detector, monkeypatch):
    from app import privacy
    from app.db import SessionLocal
    from app.models import Report, User
    from app.storage import get_storage

    monkeypatch.setattr(privacy, "find_sensitive", lambda img: [(10, 10, 60, 60, "face")])
    privacy._cache.clear()
    fake_detector.boxes = POTHOLE
    r = post_report(db_client)
    with SessionLocal() as db:
        key = db.get(Report, r["id"]).photo_uris[0]
    stored = get_storage().load(key)

    view = db_client.get(f"/api/authority/reports/{r['id']}/frames/0", headers=AUTH)
    assert view.status_code == 200 and view.headers["x-blurred-regions"] == "1"
    assert view.content != stored and get_storage().load(key) == stored  # original untouched
    assert db_client.get(f"/api/authority/reports/{r['id']}/frames/0?original=true", headers=AUTH).status_code == 403

    from app.config import get_settings
    monkeypatch.setattr(get_settings(), "demo_login", True)
    db_client.post("/api/auth/demo", json={"role": "admin"})
    orig = db_client.get(f"/api/authority/reports/{r['id']}/frames/0?original=true")
    assert orig.status_code == 200 and orig.content == stored
    db_client.get(f"/api/authority/reports/{r['id']}/frames/1?original=true")
    with SessionLocal() as db:
        kinds = [a["kind"] for a in db.get(Report, r["id"]).evidence["amendments"]]
        assert db.query(User).filter_by(is_demo=True).count() == 1
    assert kinds.count("original_viewed") == 1  # logged once per admin per report per day


def test_office_actions_and_appeals_become_training_labels(db_client, fake_detector):
    fake_detector.boxes = POTHOLE
    a = post_report(db_client, device="device-lab-a1")
    db_client.post(f"/api/issues/{a['issue_id']}/status", json={"action": "acknowledge", "note": "crew sent"}, headers=AUTH)
    db_client.post(f"/api/issues/{a['issue_id']}/status", json={"action": "acknowledge"}, headers=AUTH)  # 409, no dup
    b = post_report(db_client, device="device-lab-b2", lat="12.9800", lng="77.6000")
    db_client.post(f"/api/issues/{b['issue_id']}/status", json={"action": "dismiss", "note": "painted marking"}, headers=AUTH)

    s = db_client.get("/api/authority/labels", headers=AUTH).json()
    rows = {(x["label"], x["source"]): x["count"] for x in s["rows"]}
    assert rows == {("pothole", "office_acknowledge"): 1, ("no_pothole", "office_dismiss"): 1}
    assert s["total"] == 2


def test_crowd_corroboration_is_a_crowd_label(db_client, fake_detector):
    fake_detector.boxes = POTHOLE
    post_report(db_client, device="device-crowd-1")
    post_report(db_client, device="device-crowd-2")  # same spot, another device
    rows = db_client.get("/api/authority/labels", headers=AUTH).json()["rows"]
    assert [(r["label"], r["strength"], r["source"], r["count"]) for r in rows] == [
        ("pothole", "crowd", "crowd_corroborated", 2)]


def test_export_points_at_full_original_frames(db_client, fake_detector, tmp_path, monkeypatch):
    fake_detector.boxes = POTHOLE
    a = post_report(db_client, device="device-exp-1")
    db_client.post(f"/api/issues/{a['issue_id']}/status", json={"action": "claim_fixed", "note": "patched"}, headers=AUTH)

    import tools.export_training_labels as exp

    monkeypatch.setattr(exp, "OUT_ROOT", tmp_path)
    monkeypatch.setattr(sys, "argv", ["export", "--copy-frames"])
    exp.main()
    [out] = list(tmp_path.iterdir())
    [line] = [json.loads(x) for x in (out / "manifest.jsonl").read_text().splitlines()]
    assert line["label"] == "pothole" and line["needs_box_review"] and len(line["frames"]) == 3
    for f in line["frames"]:
        copied = (out / "frames" / f["key"]).read_bytes()
        assert hashlib.sha256(copied).hexdigest() == f["sha256"] and f["matches_evidence"]  # byte-identical
        assert "crop" not in json.dumps(f)


def test_parallel_blurring_gives_the_same_result_as_one_at_a_time():
    """Regression: a shared OpenCV cascade gave corrupted detections under parallel requests."""
    from concurrent.futures import ThreadPoolExecutor

    from app import privacy
    from tests.conftest import scene

    imgs = [scene(s, 1280, 720) for s in range(6)]
    alone = [privacy.find_sensitive(i) for i in imgs]
    with ThreadPoolExecutor(6) as pool:
        together = list(pool.map(privacy.find_sensitive, imgs * 3))
    assert together == alone * 3
