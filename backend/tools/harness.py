"""Evaluation and replay harness: decide whether a model may make decisions.

Three commands (run from backend/):

  gate    Evaluate a model on the fixed test sets in harness/gates.json. Every gate must pass,
          or the command exits with code 1 (use it before switching MODEL_PATH, and in CI where
          the data is available). With --baseline, the candidate also may not be worse than the
          current model by more than the tolerance on any gate.
            .venv/Scripts/python tools/harness.py gate models/candidate.onnx --baseline models/pothole_y11s_v2_640.onnx

  replay  Re-run stored reports (their full original frames) through a model and list every
          detection decision that would change. With the live model this proves determinism;
          with a candidate it shows the impact before it ships.
            .venv/Scripts/python tools/harness.py replay --since-days 30
            .venv/Scripts/python tools/harness.py replay --model models/candidate.onnx --limit 200

  shadow  Summarise shadow mode: how often the candidate (SHADOW_MODEL_PATH) agreed with the
          live model on real reports, with the disagreements listed.
            .venv/Scripts/python tools/harness.py shadow

Results are also written as JSON to data/harness/ (git-ignored). Frames are never cropped,
tiled or masked: the detector always sees the complete original frame (AGENTS.md).
"""

from __future__ import annotations

import argparse
import hashlib
import json
import statistics
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

BACKEND = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND))

from app.config import get_settings  # noqa: E402
from app.pipeline.detect import Detector, decode_image  # noqa: E402
from app.pipeline.severity import score_severity  # noqa: E402
from tools.eval_models import THRESHOLDS, ap50, at_threshold, measure  # noqa: E402

DATA_ROOT = BACKEND.parent / "data" / "datasets"
OUT = BACKEND.parent / "data" / "harness"
GATES = BACKEND / "harness" / "gates.json"


def _write(kind: str, body: dict) -> Path:
    OUT.mkdir(parents=True, exist_ok=True)
    path = OUT / f"{kind}-{datetime.now(timezone.utc):%Y%m%dT%H%M%SZ}.json"
    path.write_text(json.dumps(body, indent=2, default=str), encoding="utf-8")
    return path


def _sha(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def evaluate_gates(model: Path, spec: dict) -> dict[str, float]:
    """Metric value per gate name, evaluating each (data, split) once."""
    det = Detector(model, conf=min(THRESHOLDS), threads=get_settings().ort_threads)
    cache: dict[tuple[str, str], dict] = {}
    values = {}
    for g in spec["gates"]:
        key = (g["data"], g["split"])
        if key not in cache:
            folder = DATA_ROOT / g["data"]
            if not (folder / "images" / g["split"]).is_dir():
                raise SystemExit(f"missing test set {folder / 'images' / g['split']}")
            print(f"  evaluating {model.name} on {g['data']}/{g['split']} ...", flush=True)
            cache[key] = measure(det, folder, g["split"])
        raw = cache[key]
        if g["metric"] == "box_ap50":
            values[g["name"]] = ap50(raw["scored"], raw["n_truth"])
        else:
            values[g["name"]] = at_threshold(raw, spec["accept_conf"])[g["metric"]]
    return values


def cmd_gate(args) -> int:
    spec = json.loads(GATES.read_text(encoding="utf-8"))
    cand = evaluate_gates(args.model, spec)
    base = evaluate_gates(args.baseline, spec) if args.baseline else None
    tol = spec.get("baseline_tolerance", 0.02)
    rows, ok = [], True
    print(f"\nGates {spec['version']} for {args.model.name} (confirm level {spec['accept_conf']:.0%})")
    for g in spec["gates"]:
        v = cand[g["name"]]
        passed = (v >= g["min"]) if "min" in g else (v <= g["max"])
        limit = f">= {g['min']:.3f}" if "min" in g else f"<= {g['max']:.3f}"
        note = ""
        if base is not None:
            b = base[g["name"]]
            worse = (b - v) if "min" in g else (v - b)
            note = f"baseline {b:.3f}"
            if worse > tol:
                passed, note = False, note + f", worse by {worse:.3f} (> {tol})"
        ok = ok and passed
        rows.append({"gate": g["name"], "value": round(v, 4), "limit": limit, "passed": passed, "note": note})
        print(f"  {'PASS' if passed else 'FAIL'}  {g['name']:<46} {v:7.3f}  ({limit}) {note}")
    report = {"command": "gate", "gates_version": spec["version"], "model": args.model.name,
              "model_sha256": _sha(args.model), "baseline": args.baseline.name if args.baseline else None,
              "passed": ok, "rows": rows}
    print(f"\n{'PASSED: this model may decide.' if ok else 'FAILED: this model must not decide.'}  "
          f"Report: {_write('gate', report)}")
    return 0 if ok else 1


def cmd_replay(args) -> int:
    from sqlalchemy import select

    from app.db import SessionLocal
    from app.models import Report
    from app.storage import get_storage

    settings = get_settings()
    model = args.model or settings.resolve(settings.model_path)
    det = Detector(model, conf=settings.detector_conf, threads=settings.ort_threads)
    storage = get_storage()
    since = datetime.now(timezone.utc) - timedelta(days=args.since_days)
    model_sha = _sha(model)
    totals = {"replayed": 0, "identical_boxes": 0, "decision_changed": 0, "severity_changed": 0, "skipped": 0,
              "decided_by_this_model": 0, "identical_when_same_model": 0}
    changes = []
    with SessionLocal() as db:
        q = (select(Report).where(Report.received_at >= since).order_by(Report.received_at.desc()).limit(args.limit))
        for r in db.scalars(q):
            stored = (r.detections or {}).get("frames") or []
            if not stored or not r.photo_uris:
                totals["skipped"] += 1  # rejected before detection, or photos deleted
                continue
            try:
                results = [det.detect(decode_image(storage.load(k))) for k in r.photo_uris]
            except FileNotFoundError:
                totals["skipped"] += 1
                continue
            totals["replayed"] += 1
            recorded_sha = (((r.evidence or {}).get("measure") or {}).get("model") or {}).get("sha256")
            same_decider = recorded_sha == model_sha
            same_boxes = len(results) == len(stored) and all(
                [b.as_dict() for b in res.boxes] == st["boxes"] for res, st in zip(results, stored))
            totals["identical_boxes"] += same_boxes
            totals["decided_by_this_model"] += same_decider
            totals["identical_when_same_model"] += same_decider and same_boxes
            best = max(range(len(results)), key=lambda i: (len(results[i].boxes) > 0, results[i].best_score))
            burst = statistics.median(x.best_score for x in results)
            found, confident = bool(results[best].boxes), burst >= settings.accept_conf
            was_found = any(f["boxes"] for f in stored)
            was_confident = bool((r.detections or {}).get("confident", was_found))
            severity = score_severity(results[best]).level
            decision_changed = (found, confident) != (was_found, was_confident)
            severity_changed = severity != r.severity
            totals["decision_changed"] += decision_changed
            totals["severity_changed"] += severity_changed
            if decision_changed or severity_changed or not same_boxes:
                changes.append({"report": r.id, "received_at": r.received_at, "state": r.state,
                                "decided_by_this_model": same_decider,
                                "stored": {"found": was_found, "confident": was_confident, "burst": (r.detections or {}).get("burst_score"), "severity": r.severity},
                                "replay": {"found": found, "confident": confident, "burst": round(burst, 4), "severity": severity},
                                "identical_boxes": same_boxes})
    same_model = model_sha == _sha(settings.resolve(settings.model_path))
    print(f"\nReplay with {model.name} ({'the live model' if same_model else 'a CANDIDATE model'}) over the last {args.since_days} days")
    for k, v in totals.items():
        print(f"  {k:<18} {v}")
    print(f"  determinism: {totals['identical_when_same_model']} of {totals['decided_by_this_model']} reports decided by "
          f"this exact model replay identically")
    for c in changes[:20]:
        who = "same model" if c["decided_by_this_model"] else "older model"
        print(f"  changed ({who}): {c['report'][:8]}  stored {c['stored']}  ->  replay {c['replay']}")
    path = _write("replay", {"command": "replay", "model": model.name, "model_sha256": model_sha,
                             "same_as_live": same_model, "since_days": args.since_days, "totals": totals, "changes": changes})
    print(f"Report: {path}")
    # Determinism: every report decided by this exact model must replay identically.
    # Reports decided by an older model (or a candidate being tested) may differ: that is the point.
    broken = totals["identical_when_same_model"] != totals["decided_by_this_model"]
    return 1 if (args.strict and broken) else 0


def cmd_shadow(args) -> int:
    from sqlalchemy import select

    from app.db import SessionLocal
    from app.models import Report

    rows = []
    with SessionLocal() as db:
        for r in db.scalars(select(Report).order_by(Report.received_at.desc()).limit(args.limit)):
            s = (r.detections or {}).get("shadow")
            if s:
                rows.append((r, s))
    if not rows:
        print("No shadow results yet. Set SHADOW_MODEL_PATH to a candidate .onnx and restart the backend.")
        return 0
    agree = sum(1 for _, s in rows if s["agrees"])
    print(f"\nShadow mode: {len(rows)} reports, candidate agreed on {agree} ({agree / len(rows):.0%})")
    by_model: dict[str, int] = {}
    for _, s in rows:
        by_model[s["model"]] = by_model.get(s["model"], 0) + 1
    print(f"  candidates: {by_model}")
    dis = [{"report": r.id, "state": r.state, "live_confident": (r.detections or {}).get("confident"),
            "shadow": s} for r, s in rows if not s["agrees"]]
    for d in dis[:20]:
        print(f"  disagree: {d['report'][:8]}  live confident={d['live_confident']}  shadow={d['shadow']['confident']} ({d['shadow']['burst_score']})")
    print(f"Report: {_write('shadow', {'command': 'shadow', 'reports': len(rows), 'agreed': agree, 'disagreements': dis})}")
    return 0


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    g = sub.add_parser("gate", help="pass/fail a model against the fixed test sets")
    g.add_argument("model", type=Path)
    g.add_argument("--baseline", type=Path, help="current model: the candidate may not be worse than it")
    r = sub.add_parser("replay", help="re-run stored reports through a model")
    r.add_argument("--model", type=Path, help="candidate model (default: the live MODEL_PATH)")
    r.add_argument("--since-days", type=int, default=30)
    r.add_argument("--limit", type=int, default=500)
    r.add_argument("--strict", action="store_true", help="exit 1 unless every report decided by this model replays identically")
    s = sub.add_parser("shadow", help="summarise shadow-mode agreement")
    s.add_argument("--limit", type=int, default=1000)
    args = ap.parse_args()
    sys.exit({"gate": cmd_gate, "replay": cmd_replay, "shadow": cmd_shadow}[args.cmd](args))


if __name__ == "__main__":
    main()
