"""Evaluation harness: release gate, bulk replay determinism, shadow mode."""

import hashlib
import json
from types import SimpleNamespace

from tests.conftest import burst

POTHOLE = [(0.3, 0.5, 0.6, 0.8, 0.9)]


def test_gate_passes_a_good_model_and_fails_a_regression(tmp_path, monkeypatch):
    import tools.harness as h

    model = tmp_path / "candidate.onnx"
    model.write_bytes(b"fake model")
    monkeypatch.setattr(h, "OUT", tmp_path / "out")
    spec = json.loads(h.GATES.read_text(encoding="utf-8"))
    good = {g["name"]: (g["min"] + 0.01 if "min" in g else g["max"] - 0.005) for g in spec["gates"]}
    monkeypatch.setattr(h, "evaluate_gates", lambda m, s: dict(good))
    assert h.cmd_gate(SimpleNamespace(model=model, baseline=None)) == 0

    bad = dict(good)
    bad["Lane markings and manholes wrongly flagged"] = 0.088  # the old model's false-alarm rate
    monkeypatch.setattr(h, "evaluate_gates", lambda m, s: dict(bad))
    assert h.cmd_gate(SimpleNamespace(model=model, baseline=None)) == 1


def test_gate_blocks_a_candidate_worse_than_the_live_model(tmp_path, monkeypatch):
    import tools.harness as h

    model = tmp_path / "candidate.onnx"
    model.write_bytes(b"fake")
    monkeypatch.setattr(h, "OUT", tmp_path / "out")
    spec = json.loads(h.GATES.read_text(encoding="utf-8"))
    live = {g["name"]: (g["min"] + 0.10 if "min" in g else g["max"] - 0.02) for g in spec["gates"]}
    worse = dict(live)
    worse["Close-up potholes confirmed"] -= 0.05  # still above the gate, but clearly worse than today
    monkeypatch.setattr(h, "evaluate_gates", lambda m, s: dict(worse) if m == model else dict(live))
    assert h.cmd_gate(SimpleNamespace(model=model, baseline=tmp_path / "live.onnx")) == 1


def test_replay_proves_determinism_for_reports_decided_by_this_model(db_client, fake_detector, tmp_path, monkeypatch):
    import tools.harness as h
    from app.config import get_settings

    model = tmp_path / "live.onnx"
    model.write_bytes(b"the live model")
    fake_detector.sha256 = hashlib.sha256(model.read_bytes()).hexdigest()  # recorded in the evidence
    fake_detector.boxes = POTHOLE
    files = [("frames", (f"f{i}.jpg", b, "image/jpeg")) for i, b in enumerate(burst(3))]
    db_client.post("/api/reports", data={"lat": "12.9716", "lng": "77.5946", "device_id": "device-replay-1"}, files=files)

    monkeypatch.setattr(get_settings(), "model_path", model)
    monkeypatch.setattr(h, "Detector", lambda *a, **k: fake_detector)
    monkeypatch.setattr(h, "OUT", tmp_path / "out")
    args = SimpleNamespace(model=None, since_days=1, limit=10, strict=True)
    assert h.cmd_replay(args) == 0  # same model, same frames: identical
    fake_detector.boxes = [(0.1, 0.1, 0.2, 0.2, 0.6)]  # the "model" now behaves differently
    assert h.cmd_replay(args) == 1  # determinism broken: --strict fails


def test_shadow_mode_records_agreement_but_never_decides(db_client, fake_detector, monkeypatch):
    import app.pipeline.run as run
    from tests.conftest import FakeDetector

    shadow = FakeDetector()
    shadow.sha256 = "shadow"
    shadow.boxes = []  # the candidate sees no pothole
    monkeypatch.setattr(run, "get_shadow_detector", lambda: shadow)
    fake_detector.boxes = POTHOLE
    files = [("frames", (f"f{i}.jpg", b, "image/jpeg")) for i, b in enumerate(burst(3))]
    r = db_client.post("/api/reports", data={"lat": "12.9716", "lng": "77.5946", "device_id": "device-shadow-1"},
                       files=files).json()
    assert r["state"] == "accepted" and r["issue_id"]  # the live model decided
    s = r["detections"]["shadow"]
    assert s["model"] == "fake.onnx" and s["found"] is False and s["agrees"] is False
