"""MRV: Measure -> Report -> Verify evidence records.

Every report gets an evidence record when it is processed:
- Measure: SHA-256 of every input frame, the exact model (file + SHA-256 + thread count),
  detections, severity and the trust checks.
- Report: the decision, the rules version that produced it, routing (ward data version).
- Verify: the repair check, when the photo was taken at a pothole marked fixed.

The record is canonical JSON with its own SHA-256 (`record_sha256`). Later changes (a citizen
appeal decided by staff, corroboration by a second device) are appended as amendments, each
chained to the previous hash, so the history can be checked but not silently rewritten.

Same inputs + same versions = same outputs: `replay()` re-runs the stored frames through the
model and says whether the result is identical.
"""

from __future__ import annotations

import hashlib
import inspect
import json
import statistics
from datetime import datetime, timezone

from app.config import get_settings

SCHEMA = "pothole-mrv-evidence/1"
# Ward polygons and the authority chain: GBA 369-ward boundaries, December 2025 (app/seed.py).
WARD_DATA_VERSION = "gba-369-wards-2025-12"


def canonical(obj) -> bytes:
    return json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=False, default=str).encode()


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def rules() -> dict:
    """Every threshold that turns model output into a decision, as data."""
    from app.lifecycle.transitions import SLA_DAYS
    from app.pipeline import severity
    from app.pipeline.cluster import MAX_RADIUS_M, MIN_RADIUS_M
    from app.pipeline.trust import (ACCEPT_AT, MANUAL_LOCATION_PENALTY, PHOTO_LOCATION_PENALTY, REVIEW_AT, WEAK_EVIDENCE_CAP,
                                    SCREEN_DEVICE_MILD_AREA, SCREEN_DEVICE_STRONG, SCREEN_MILD, SCREEN_STRONG)
    from app.switches import is_on

    s = get_settings()
    return {
        "detection_mode": s.detection_mode,
        "detector_conf": s.detector_conf,
        "accept_conf": s.accept_conf,
        "burst_rule": "median of the per-frame best scores must reach accept_conf",
        "trust_accept_at": ACCEPT_AT,
        "trust_review_at": REVIEW_AT,
        "sla_days": {str(k or "unscored"): v for k, v in SLA_DAYS.items()},
        "merge_radius_m": [MIN_RADIUS_M, MAX_RADIUS_M],
        "severity_rules_sha256": sha256(inspect.getsource(severity).encode())[:16],
        "antispoof": is_on("antispoof"),
        "screen_device_strong": list(SCREEN_DEVICE_STRONG),
        "screen_device_mild_area": SCREEN_DEVICE_MILD_AREA,
        "screen_moire": [SCREEN_MILD, SCREEN_STRONG],
        "location_penalty": {"manual": MANUAL_LOCATION_PENALTY, "photo": PHOTO_LOCATION_PENALTY},
        "weak_evidence_cap": WEAK_EVIDENCE_CAP,
        "repair_check_needs": "live GPS",
    }


def rules_version() -> str:
    return "rules-" + sha256(canonical(rules()))[:12]


def model_info(detector) -> dict | None:
    if detector is None:
        return None
    return {"file": detector.path.name, "sha256": getattr(detector, "sha256", None),
            "threads": getattr(detector, "threads", None), "input_px": getattr(detector, "size", None),
            "detector_conf": getattr(detector, "conf", None)}


def versions(detector) -> dict:
    """What is deciding right now (public: shown on the ledger and the model card)."""
    m = model_info(detector)
    return {"schema": SCHEMA, "model": m, "rules_version": rules_version(), "rules": rules(),
            "ward_data_version": WARD_DATA_VERSION}


def _seal(body: dict) -> dict:
    body = {k: v for k, v in body.items() if k != "record_sha256"}
    return {**body, "record_sha256": sha256(canonical(body))}


def build_evidence(report, frames: list[bytes], detector) -> dict:
    """The evidence record of a freshly processed report (see the module docstring)."""
    det = report.detections or {}
    frames_det = det.get("frames") or []
    issue = report.issue
    body = {
        "schema": SCHEMA,
        "report_id": report.id,
        "received_at": report.received_at.isoformat() if report.received_at else None,
        "measure": {
            "inputs": [{"frame": i, "sha256": sha256(b), "bytes": len(b)} for i, b in enumerate(frames)],
            "capture_source": report.capture_source,
            "captured_at": report.captured_at.isoformat() if report.captured_at else None,
            "gps_accuracy_m": report.gps_accuracy_m,
            "location_source": report.location_source,
            "model": model_info(detector) if det.get("available") else None,
            "detections": {
                "boxes_per_frame": [len(f.get("boxes", [])) for f in frames_det],
                "best_score_per_frame": [max((b["score"] for b in f.get("boxes", [])), default=0.0)
                                         for f in frames_det],
                "burst_score": det.get("burst_score"),
                "confident": det.get("confident"),
                "best_frame": det.get("best_frame"),
            } if frames_det else None,
            "severity": report.severity,
            "severity_reasons": det.get("severity_reasons", []),
            "trust_score": report.trust_score,
            "trust_signals": [s["name"] for s in (report.trust_signals or {}).get("signals", [])],
        },
        "decision": {
            "state": report.state,
            "reject_reason": report.reject_reason,
            "rules_version": rules_version(),
            "rules": rules(),
        },
        "report": {
            "issue_id": report.issue_id,
            "issue_status": issue.status if issue else None,
            "ward": f"{issue.ward.corporation} ward {issue.ward.ward_no}" if issue and issue.ward else None,
            "authority": issue.authority.name if issue and issue.authority else None,
            "due_at": issue.due_at.isoformat() if issue and issue.due_at else None,
            "ward_data_version": WARD_DATA_VERSION,
        },
        "verify": det.get("repair_check"),
        "amendments": [],
    }
    return _seal(body)


def amend(report, kind: str, data: dict, actor: str = "system") -> None:
    """Append a change to the report's evidence record, chained to the previous record hash."""
    ev = dict(report.evidence or {})
    if not ev:
        return
    entry = {"kind": kind, "at": datetime.now(timezone.utc).isoformat(), "actor": actor,
             "data": data, "prev_sha256": ev.get("record_sha256")}
    ev["amendments"] = [*ev.get("amendments", []), entry]
    report.evidence = _seal(ev)


def verify_record(evidence: dict | None) -> bool:
    """True when the stored record still matches its own hash."""
    if not evidence or "record_sha256" not in evidence:
        return False
    body = {k: v for k, v in evidence.items() if k != "record_sha256"}
    return sha256(canonical(body)) == evidence["record_sha256"]


def replay(report, storage, detector) -> dict:
    """Re-run detection on the stored original frames and compare with the stored result."""
    from app.pipeline.detect import decode_image

    ev = report.evidence or {}
    stored_inputs = [i["sha256"] for i in ev.get("measure", {}).get("inputs", [])]
    data = [storage.load(k) for k in report.photo_uris or []]
    hashes = [sha256(b) for b in data]
    stored = (report.detections or {}).get("frames") or []
    out = {"model": model_info(detector), "inputs_intact": bool(stored_inputs) and hashes == stored_inputs,
           "record_intact": verify_record(ev),
           "model_matches": bool(ev.get("measure", {}).get("model"))
           and ev["measure"]["model"].get("sha256") == getattr(detector, "sha256", None),
           "frames": [], "identical": False}
    if detector is None or not stored:
        if detector is None:
            out["note"] = "Model not loaded"
        else:
            out["not_scored"] = True
            out["note"] = ("Not scored: the photo checks rejected this report before the model ran, so there is no "
                           "detection to replay. The input photos and the record seal are verified above.")
        return out
    results = [detector.detect(decode_image(b)) for b in data]
    same_all = len(results) == len(stored)
    for i, r in enumerate(results):
        now = [b.as_dict() for b in r.boxes]
        before = stored[i]["boxes"] if i < len(stored) else None
        same = before == now
        same_all = same_all and same
        out["frames"].append({"frame": i, "stored_boxes": len(before or []), "replay_boxes": len(now), "same": same,
                              "ms": round(r.ms)})
    out["stored_burst_score"] = (report.detections or {}).get("burst_score")
    out["replay_burst_score"] = round(statistics.median(r.best_score for r in results), 4) if results else None
    out["identical"] = same_all
    return out


def public_record(report) -> dict:
    """A report's evidence without anything personal (no device id, no exact GPS, no photos)."""
    ev = report.evidence or {}
    m = ev.get("measure", {})
    return {
        "report_ref": report.id[:8],
        "received_at": report.received_at,
        "state": report.state,
        "severity": report.severity,
        "capture_source": report.capture_source,
        "frames": len(m.get("inputs", [])),
        "input_sha256": [i["sha256"][:16] for i in m.get("inputs", [])],
        "model_file": (m.get("model") or {}).get("file"),
        "model_sha256": ((m.get("model") or {}).get("sha256") or "")[:16] or None,
        "burst_score": (m.get("detections") or {}).get("burst_score"),
        "trust_score": report.trust_score,
        "rules_version": ev.get("decision", {}).get("rules_version"),
        "ward_data_version": ev.get("report", {}).get("ward_data_version"),
        "repair_check": (ev.get("verify") or {}).get("outcome"),
        "amendments": [{"kind": a["kind"], "at": a["at"]} for a in ev.get("amendments", [])],
        "record_sha256": ev.get("record_sha256"),
        "record_intact": verify_record(ev) if ev else None,
        "backfilled": bool(ev.get("backfilled")),
    }
