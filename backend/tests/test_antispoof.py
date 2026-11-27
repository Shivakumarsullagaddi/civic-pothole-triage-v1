"""Anti-spoofing: a photo of a phone/laptop/TV screen is caught; admins can switch the check off."""

import pytest

from tests.conftest import burst

POTHOLE = [(0.3, 0.5, 0.6, 0.8, 0.9)]


class FakeScreenDetector:
    def __init__(self, kind="phone", score=0.9, area=0.4):
        self.hit = (kind, score, area)
        self.calls = 0

    def detect(self, image):
        from app.integrity.screen_device import ScreenHit

        self.calls += 1
        return ([ScreenHit(*self.hit)] if self.hit else []), 5.0


@pytest.fixture
def screen(db_client, monkeypatch):
    import app.integrity.screen_device as sd

    fake = FakeScreenDetector()
    monkeypatch.setattr(sd, "_det", fake)
    return fake


def post(client, device):
    files = [("frames", (f"f{i}.jpg", b, "image/jpeg")) for i, b in enumerate(burst(3))]
    return client.post("/api/reports", data={"lat": "12.9716", "lng": "77.5946", "device_id": device,
                                             "accuracy_m": "6"}, files=files).json()


def admin(client, monkeypatch):
    from app.config import get_settings

    monkeypatch.setattr(get_settings(), "demo_login", True)
    return client.post("/api/auth/demo", json={"role": "admin"})


def test_a_phone_held_up_to_the_camera_is_rejected(db_client, fake_detector, screen):
    fake_detector.boxes = POTHOLE  # the screen shows a real pothole picture
    r = post(db_client, "device-spoof-1")
    assert r["state"] == "rejected" and r["issue_id"] is None
    assert "phone screen" in r["reject_reason"]
    assert r["trust_signals"]["screen_device"]["hit"]["kind"] == "phone"
    assert screen.calls == 1  # one frame is enough: fast


def test_a_small_screen_in_the_scene_only_lowers_trust(db_client, fake_detector, screen):
    fake_detector.boxes = POTHOLE
    screen.hit = ("TV or monitor", 0.6, 0.06)
    r = post(db_client, "device-spoof-2")
    assert r["state"] == "needs_review"
    assert any(s["name"] == "screen_device" and not s["hard"] for s in r["trust_signals"]["signals"])


def test_admin_can_switch_antispoof_off_and_it_is_versioned(db_client, fake_detector, screen, monkeypatch):
    from app import mrv

    fake_detector.boxes = POTHOLE
    before = mrv.rules_version()
    assert db_client.put("/api/admin/settings/antispoof", json={"enabled": False, "reason": "testing"}).status_code == 401
    admin(db_client, monkeypatch)
    assert db_client.put("/api/admin/settings/antispoof", json={"enabled": False, "reason": "no"}).status_code == 422
    res = db_client.put("/api/admin/settings/antispoof", json={"enabled": False, "reason": "demo of the switch"}).json()
    assert res["enabled"] is False and res["rules_version"] != before

    r = post(db_client, "device-spoof-3")
    assert r["state"] == "accepted" and screen.calls == 0  # check skipped entirely when off
    assert r["trust_signals"]["antispoof"] is False

    public = db_client.get("/api/settings/antispoof").json()
    assert public["enabled"] is False and public["history"][0]["by"] == "admin"  # no names in public
    assert public["history"][0]["reason"] == "demo of the switch"


def test_officers_cannot_switch_it(db_client, monkeypatch):
    from app.config import get_settings

    monkeypatch.setattr(get_settings(), "demo_login", True)
    db_client.post("/api/auth/demo", json={"role": "officer"})
    assert db_client.put("/api/admin/settings/antispoof", json={"enabled": False, "reason": "try it"}).status_code == 403
